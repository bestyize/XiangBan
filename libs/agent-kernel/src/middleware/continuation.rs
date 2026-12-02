use super::{Middleware, Nudge, Stop, StopDecision};
use crate::types::{FinishReason, Message, Role};
use serde_json::Value;

const LENGTH: &str = "Your previous reply was cut off by the output length limit. Continue exactly where it stopped. \
                      Do not repeat or summarize what you already wrote.";
const EMPTY: &str = "Your previous reply was empty. If the task is not finished, continue it now with tool calls; \
                     if it is finished, reply to the user with the result.";
const ANNOUNCED: &str = "You said what you would do next but did not call any tool, so nothing was done. \
                         Do it now: put the tool call in this reply. If you meant to stop and hand back to the user, \
                         say so in one sentence.";

/// Phrases that, at the end of a reply, announce work the model is about to do itself.
const ANNOUNCING: &[&str] = &[
    "让我", "我先", "我现在就", "我这就", "接下来我", "我马上", "现在开始", "下面开始", "马上开始",
    "let me", "i'll now", "now i'll", "i'm going to", "i am going to", "next, i'll", "next i'll",
];
/// Common sign-offs that contain an announcing phrase but hand the turn back to the user.
const HANDING_BACK: &[&str] = &["让我知道", "告诉我", "let me know"];

/// Successful new tool calls restore the idle budget; `max_turns` still bounds the entire run.
pub struct ContinueGuard {
    max_per_run: usize,
    max_without_progress: usize,
    todo_tool: String,
}

impl ContinueGuard {
    pub fn new() -> Self {
        Self { max_per_run: usize::MAX, max_without_progress: 3, todo_tool: "todo".to_string() }
    }

    /// Most nudges in one run. Zero turns the guard off.
    pub fn max_per_run(mut self, nudges: usize) -> Self {
        self.max_per_run = nudges;
        self
    }

    pub fn max_without_progress(mut self, nudges: usize) -> Self {
        self.max_without_progress = nudges;
        self
    }

    /// The name of the task-list tool whose open items count as unfinished work.
    pub fn todo_tool(mut self, name: impl Into<String>) -> Self {
        self.todo_tool = name.into();
        self
    }
}

/// Only an acknowledged todo update can replace the current plan.
pub(super) fn latest_todos(run: &[Message], name: &str) -> Vec<crate::builtin::TodoItem> {
    for (index, result) in run.iter().enumerate().rev() {
        if result.role != Role::Tool || result.is_error || !result.text().starts_with("Todo list updated:") { continue; }
        let Some(id) = result.tool_call_id.as_deref() else { continue };
        let Some(call) = run[..index].iter().rev().flat_map(|m| &m.tool_calls).find(|c| c.id == id) else { continue };
        if call.name != name { continue; }
        let args = serde_json::from_str::<Value>(&call.arguments).unwrap_or_default();
        return serde_json::from_value(args["todos"].clone()).unwrap_or_default();
    }
    Vec::new()
}

impl Default for ContinueGuard {
    fn default() -> Self {
        Self::new()
    }
}

/// The text after the last sentence break, ignoring trailing whitespace and markdown emphasis.
fn last_sentence(text: &str) -> &str {
    let text = text.trim_end_matches(|c: char| c.is_whitespace() || c == '*' || c == '`');
    // The final character may itself be a full stop; look for a break before it.
    let body_end = text.char_indices().last().map_or(0, |(at, _)| at);
    let start = text[..body_end]
        .char_indices()
        .rev()
        .find(|&(_, c)| matches!(c, '\n' | '。' | '！' | '!' | '？' | '?' | '.'))
        .map_or(0, |(at, c)| at + c.len_utf8());
    text[start..].trim()
}

fn asks_user(sentence: &str) -> bool {
    sentence.ends_with('?') || sentence.ends_with('？') || sentence.ends_with("吗") || sentence.ends_with("呢")
}

fn signoff_question(sentence: &str) -> bool {
    let lower = sentence.to_lowercase();
    ["还有其他问题", "还有其它问题", "还有什么问题", "还有其他需要", "还有其它需要", "还有什么需要",
        "还需要其他帮助", "还需要其它帮助", "还需要更多帮助", "还需要我帮"].iter().any(|s| lower.contains(s))
        || ["is there anything else", "anything else", "do you need anything else", "can i help you with anything else",
            "do you have any other questions", "any other questions", "any further questions"].iter().any(|s| lower.trim_start().starts_with(s))
}

/// Deliberately narrower than "contains a blocker word": a generic sign-off,
/// quoted instructions, or a promise of more work must not hide an unfinished plan.
fn explicit_handoff(sentence: &str) -> bool {
    let lower = sentence.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '-')).to_lowercase();
    if lower.starts_with(['>', '"', '\'', '“', '「', '`']) { return false; }
    let user = ["请先", "请你", "请您", "需要你", "需要您", "等你", "等您", "等待你", "等待您", "等待用户"].iter().any(|s| lower.contains(s));
    let action = ["登录", "授权", "提供", "上传", "确认", "选择", "回复", "补充", "告诉我", "告知"].iter().any(|s| lower.contains(s));
    let waiting = ["再继续", "后继续", "后我", "才能继续", "等待", "等你", "等您", "通知我", "告诉我", "需要你先", "需要您先"].iter().any(|s| lower.contains(s));
    (user && action && waiting) || [
        "please log in", "please sign in", "please authorize", "please provide", "please upload", "please confirm",
        "i need you to", "i'm waiting for you", "i am waiting for you", "waiting for your",
        "i cannot continue until you", "i can't continue until you",
    ].iter().any(|prefix| lower.starts_with(prefix))
}

// A new decision still belongs to the user. Only challenge a request to start/continue
// work the current user has already authorized. Structured handoffs always take precedence.
fn repeats_confirmation(run: &[Message], sentence: &str, todo_tool: &str) -> bool {
    let text = sentence.to_lowercase();
    let proceed = ["是否继续", "要我继续", "要不要继续", "要继续", "要我现在开始", "需要我现在开始", "需要我开始", "需要我继续", "是否开始", "要我开始", "可以开始",
        "should i proceed", "shall i proceed", "should i go ahead", "shall i go ahead",
        "should i continue", "shall i continue", "would you like me to proceed"].iter()
        .any(|phrase| text.contains(phrase));
    if !proceed || !asks_user(sentence) || ["还是", "哪个", "哪份", "授权", "覆盖", "删除", " or ", "which "]
        .iter().any(|word| text.contains(word)) { return false; }
    let Some(user) = run.iter().rev().find(|m| m.role == Role::User && !m.synthetic) else { return false };
    let input = user.text().to_lowercase();
    if ["先不要", "不要继续", "不要直接", "先别", "不用执行", "暂停", "等我确认", "do not proceed", "do not go ahead",
        "don't go ahead", "don't proceed", "wait for my"].iter().any(|p| input.contains(p)) { return false; }
    latest_todos(run, todo_tool).iter().any(|item| item.status != crate::builtin::TodoStatus::Completed) ||
    ["直接生成", "直接执行", "直接做", "直接开始", "继续执行", "无需再确认", "不用再问",
        "不必再确认", "go ahead", "without asking", "no need to confirm"].iter().any(|p| input.contains(p))
}

pub(super) fn waiting_for_user(stop: &Stop<'_>, todo_tool: &str) -> bool {
    if stop.finish != FinishReason::Stop { return false; }
    let Some(reply) = stop.history.last().filter(|m| m.role == Role::Assistant) else { return false };
    let text = reply.text();
    if text.trim().is_empty() { return false; }
    let sentence = last_sentence(&text);
    let run = stop.history.get(stop.run_start..).unwrap_or_default();
    if (asks_user(sentence) && !signoff_question(sentence) && !repeats_confirmation(run, sentence, todo_tool))
        || explicit_handoff(sentence) { return true; }
    // Only the last completed tool may declare a wait. Later work or real user
    // input invalidates it, so an old handoff cannot silently end a resumed task.
    let Some(at) = run.iter().rposition(|m| m.role == Role::Tool) else { return false };
    let result = &run[at];
    if result.is_error || run[at + 1..].iter().any(|m| !m.tool_calls.is_empty() || (m.role == Role::User && !m.synthetic)) { return false; }
    let Some(id) = result.tool_call_id.as_deref() else { return false };
    if !run[..at].iter().any(|m| m.role == Role::Assistant && m.tool_calls.iter().any(|c| c.id == id && c.name == todo_tool)) { return false; }
    result.structured_content.as_ref().and_then(|v| v.get("todo_handoff")).is_some_and(|handoff|
        handoff.get("waiting_for_user").and_then(Value::as_bool) == Some(true)
        && handoff.get("handoff").and_then(Value::as_str).is_some_and(|reason| !reason.trim().is_empty()))
}

/// The reply ends by introducing something that should follow ("…as follows:") or by saying what the
/// model will do now, with nothing after it.
fn announces_action(text: &str) -> bool {
    let sentence = last_sentence(text);
    if sentence.is_empty() || asks_user(sentence) {
        return false;
    }
    if sentence.ends_with(':') || sentence.ends_with('：') {
        return true;
    }
    let lower = sentence.to_lowercase();
    !HANDING_BACK.iter().any(|phrase| lower.contains(phrase)) && ANNOUNCING.iter().any(|phrase| lower.contains(phrase))
}

/// Track only processes started in this run, using tool metadata rather than model text.
pub(super) fn running_process(run: &[Message]) -> Option<(String, u64)> {
    let mut calls = std::collections::HashMap::new();
    let mut pending = std::collections::BTreeMap::new();
    for message in run {
        for call in &message.tool_calls {
            if matches!(call.name.as_str(), "process_start" | "process_read" | "process_stop") {
                calls.insert(call.id.as_str(), call.name.as_str());
            }
        }
        let Some(tool) = message.tool_call_id.as_deref().and_then(|id| calls.remove(id)) else { continue };
        let Some(meta) = &message.structured_content else { continue };
        let Some(id) = meta["id"].as_str() else { continue };
        if meta["scope"] != "run" || (tool != "process_start" && !pending.contains_key(id)) { continue; }
        if meta["state"] == "running" {
            pending.insert(id, meta["next_cursor"].as_u64().unwrap_or(0));
        } else if meta["state"].is_string() {
            pending.remove(id);
        }
    }
    pending.into_iter().next().map(|(id, cursor)| (id.to_owned(), cursor))
}

impl Middleware for ContinueGuard {
    fn before_stop(&self, stop: &Stop<'_>) -> StopDecision {
        if self.max_per_run == 0 {
            return StopDecision::Finish;
        }
        let Some(reply) = stop.history.last() else { return StopDecision::Finish };
        let text = reply.text();
        let run = stop.history.get(stop.run_start..).unwrap_or_default();
        if run.iter().any(|m| m.role == Role::Tool && m.is_error
            && m.structured_content.as_ref().is_some_and(|v| v["harness_status"] == "permission_denied")) {
            // Do not pressure the model to work around a refusal. Leave any host
            // policy that pauses denied tasks in charge of the final run state.
            return StopDecision::Finish;
        }
        let nudge = if stop.finish == FinishReason::Length {
            Nudge { reason: "length".into(), message: LENGTH.into() }
        } else if stop.finish != FinishReason::Stop || waiting_for_user(stop, &self.todo_tool) {
            return StopDecision::Finish;
        } else if let Some((id, cursor)) = stop.pending_process() {
            Nudge { reason: "process_pending".into(), message: format!(
                "Run-scoped process {id} still needs a terminal result. Use process_read with that id, cursor {cursor} and wait_ms=60000. Do not start it again. Check the exit status and promised outputs before reporting completion.") }
        } else if repeats_confirmation(run, last_sentence(&text), &self.todo_tool) {
            Nudge { reason: "already_authorized".into(), message:
                "Check the current request and continue steps that the user has already authorized. If a new decision or permission is actually required, use ask_user or record the specific blocker in the todo handoff. Never infer additional permission.".into() }
        } else if text.trim().is_empty() {
            Nudge { reason: "empty".into(), message: EMPTY.into() }
        } else {
            let open: Vec<_> = latest_todos(run, &self.todo_tool).into_iter()
                .filter(|item| item.status != crate::builtin::TodoStatus::Completed).map(|item| item.content).collect();
            if open.is_empty() {
                if announces_action(&text) {
                    return self.decide(stop, Nudge { reason: "announced_action".into(), message: ANNOUNCED.into() });
                }
                return StopDecision::Finish;
            }
            let list: String = open.iter().map(|item| format!("\n- {item}")).collect();
            Nudge {
                reason: "unfinished_todos".into(),
                message: format!(
                    "You stopped, but your todo list still has unfinished items:{list}\n\
                     If you can keep going, continue now with tool calls. If you must wait for the user or missing input, \
                     record waiting_for_user=true and the concrete blocker/next user action in the todo handoff, keep unfinished items open, \
                     then explain the handoff briefly and end your turn. Never treat this as task completion or new permission. \
                     If the plan changed, update the todo list first."
                ),
            }
        };
        self.decide(stop, nudge)
    }
}

impl ContinueGuard {
    fn decide(&self, stop: &Stop<'_>, nudge: Nudge) -> StopDecision {
        if stop.continuations >= self.max_per_run {
            StopDecision::Pause("continuation_limit".into())
        } else if stop.continuations_without_progress >= self.max_without_progress {
            StopDecision::Pause("no_progress".into())
        } else {
            StopDecision::Continue(nudge)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_sentence_is_what_follows_the_last_full_stop() {
        assert_eq!(last_sentence("设计定稿。\n\n先写世界数据和数学基础："), "先写世界数据和数学基础：");
        assert_eq!(last_sentence("Done. Let me check the file."), "Let me check the file.");
        assert_eq!(last_sentence("**全部完成**"), "**全部完成");
        assert_eq!(last_sentence("单句"), "单句");
    }

    #[test]
    fn announcements_are_told_apart_from_answers_and_questions() {
        assert!(announces_action("现在开始写核心引擎。先写世界数据和数学基础："));
        assert!(announces_action("Got it. Let me write the renderer next."));
        assert!(announces_action("好的，我先看一下目录结构"));
        assert!(!announces_action("游戏已经写好了，可以在游戏空间里打开。"));
        assert!(!announces_action("要我先读一下代码吗？"));
        assert!(!announces_action("Should I go ahead?"));
        assert!(!announces_action("以下是攻略：\n1. 第一天去香山。"));
        assert!(!announces_action("Let me know if you want changes."));
        assert!(!announces_action("有问题随时让我知道。"));
    }
}
