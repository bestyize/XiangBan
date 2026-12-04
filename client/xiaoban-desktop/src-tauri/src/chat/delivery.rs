//! Check local file deliveries while the agent can still finish the task.
use agent_kernel::{FinishReason, HarnessError, Message, Middleware, Nudge, Role, Stop, StopDecision, Turn};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

/// Only paths within the saved workspace are inferred from model output. Other locations require a picker.
pub(super) fn output_path(workspace: &Path, raw: &str) -> Option<PathBuf> {
    let text = raw.trim().trim_matches(['<', '>']);
    if text.is_empty() || text.chars().any(char::is_control) { return None; }
    let raw = if text.starts_with("file://") { url::Url::parse(text).ok()?.to_file_path().ok()? } else {
        if text.contains("://") || text.starts_with("data:") || text.starts_with("mailto:") || text.starts_with("sandbox:") { return None; }
        PathBuf::from(text)
    };
    if raw.components().any(|c| matches!(c, Component::ParentDir)) { return None; }
    let path = if raw.is_absolute() { raw } else { workspace.join(raw) };
    if !path.starts_with(workspace) || path == workspace { return None; }
    // Check the nearest existing ancestor too, so missing files through an escaping symlink are refused.
    if let Ok(root) = workspace.canonicalize() {
        let ancestor = path.ancestors().find(|p| p.exists())?.canonicalize().ok()?;
        if !ancestor.starts_with(root) { return None; }
    }
    Some(path)
}

/// Use the same local targets as the conversation asset list, including angle-quoted names.
pub(super) fn local_links(text: &str) -> impl Iterator<Item = (&str, &str)> {
    text.match_indices("](").filter_map(move |(at, _)| {
        let rest = &text[at + 2..];
        let end = if rest.starts_with('<') { rest.find('>')? + 1 } else { rest.find(')')? };
        let label = text[..at].rsplit_once('[')?.1;
        Some((label, &rest[..end]))
    })
}

fn output_verb(text: &str) -> bool {
    let text = text.to_lowercase();
    ["生成", "导出", "创建", "写入", "写出", "写 ", "输出", "产出", "制作", "generate", "export", "create", "write", "build"]
        .iter().any(|v| text.contains(v))
}

// Only take a filename immediately following a delivery verb. Other names in the
// request may be required inputs or references to an existing document.
pub(super) fn named_outputs(text: &str) -> impl Iterator<Item = &str> {
    const VERBS: &[&str] = &["生成", "导出", "创建", "写入", "写出", "写 ", "输出", "交付",
        "generate ", "export ", "create ", "write ", "deliver ", "generated ", "exported ", "created "];
    let lower = text.to_ascii_lowercase();
    let mut files = Vec::new();
    for verb in VERBS {
        for (index, _) in lower.match_indices(verb) {
            let tail = text[index + verb.len()..].trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '：'));
            let file = match tail.chars().next() {
                Some(open @ ('`' | '"' | '“' | '《')) => {
                    let close = match open { '“' => '”', '《' => '》', c => c };
                    let Some((quoted, _)) = tail[open.len_utf8()..].split_once(close) else { continue };
                    quoted
                }
                _ => tail.split(|c: char| c.is_whitespace() || "，。；,;!?！？()（）".contains(c)).next().unwrap_or("").trim_end_matches('.'),
            };
            if !file.starts_with('[') && Path::new(file).extension().is_some_and(|e| !e.is_empty()) {
                files.push(file);
                if files.len() == 64 { return files.into_iter(); }
            }
        }
    }
    files.into_iter()
}

#[derive(PartialEq, Eq)]
struct FileStamp { bytes: u64, modified: SystemTime }

fn stamp(path: &Path) -> Option<FileStamp> {
    let info = path.metadata().ok()?;
    info.is_file().then_some(FileStamp { bytes: info.len(), modified: info.modified().ok()? })
}

#[derive(Default)]
struct Evidence {
    before: BTreeMap<PathBuf, Option<FileStamp>>,
    verified: Vec<PathBuf>,
    recovery_ready: bool,
}

pub(super) struct FileDelivery {
    workspace: PathBuf,
    started: SystemTime,
    evidence: Mutex<Evidence>,
}

impl FileDelivery {
    pub(super) fn new(workspace: &Path) -> Self {
        Self { workspace: workspace.to_path_buf(), started: SystemTime::now(), evidence: Mutex::default() }
    }

    pub(super) fn verified(&self) -> Vec<PathBuf> {
        let evidence = self.evidence.lock().unwrap_or_else(|e| e.into_inner());
        if evidence.recovery_ready { evidence.verified.clone() } else { Vec::new() }
    }

    fn successful_writes(&self, run: &[Message]) -> BTreeSet<PathBuf> {
        let mut calls = BTreeMap::new();
        let mut paths = BTreeSet::new();
        for message in run {
            for call in &message.tool_calls {
                if matches!(call.name.as_str(), "write_file" | "edit_file") {
                    if let Ok(args) = serde_json::from_str::<serde_json::Value>(&call.arguments) {
                        if let Some(path) = args["path"].as_str().and_then(|p| output_path(&self.workspace, p)) {
                            calls.insert(&call.id, path);
                        }
                    }
                }
            }
            if let Some(path) = message.tool_call_id.as_ref().and_then(|id| calls.remove(id)) {
                if !message.is_error && !message.structured_content.as_ref().is_some_and(|m| m.get("harness_status").is_some()) {
                    paths.insert(path);
                }
            }
        }
        paths
    }
}

impl Middleware for FileDelivery {
    fn before_model(&self, turn: &mut Turn) -> Result<(), HarnessError> {
        if turn.index == 0 {
            if let Some(user) = turn.messages.iter().rev().find(|m| m.role == Role::User && !m.synthetic) {
                let mut evidence = self.evidence.lock().unwrap_or_else(|e| e.into_inner());
                for file in named_outputs(&user.text()).take(64) {
                    if let Some(path) = output_path(&self.workspace, file) {
                        let before = stamp(&path);
                        evidence.before.insert(path, before);
                    }
                }
            }
        }
        Ok(())
    }

    fn before_stop(&self, stop: &Stop<'_>) -> StopDecision {
        let run = stop.history.get(stop.run_start..).unwrap_or_default();
        let mut evidence = self.evidence.lock().unwrap_or_else(|e| e.into_inner());
        evidence.verified.clear();
        evidence.recovery_ready = false;
        if stop.finish != FinishReason::Stop || stop.waiting_for_user() || stop.pending_process().is_some() || run.iter().any(|m|
            m.is_error && m.structured_content.as_ref().is_some_and(|v| v["harness_status"] == "permission_denied")) {
            return StopDecision::Finish;
        }
        let Some(reply) = run.last() else { return StopDecision::Finish };
        let text = reply.text();
        let request = run.iter().filter(|m| m.role == Role::User && !m.synthetic)
            .map(Message::text).collect::<Vec<_>>().join("\n");
        let creating = output_verb(&request);
        let writes = self.successful_writes(run);
        let mut promised = BTreeMap::new();
        let named: BTreeSet<_> = evidence.before.keys().cloned().chain(
            named_outputs(&request).filter_map(|p| output_path(&self.workspace, p))).collect();
        let plan = stop.current_todos();
        let has_completed_plan = !plan.is_empty() && plan.iter().all(|item| item.status == agent_kernel::builtin::TodoStatus::Completed);
        // A final answer can name a file in prose without linking it.
        let claims_creation = |line: &str| {
            let line = line.to_lowercase();
            ["已生成", "已导出", "已创建", "已写入", "已完成", "生成完毕", "完成了", "搞定", "做好了", "generated", "exported", "created", "all done", "all set"]
                .iter().any(|v| line.contains(v)) &&
            !["未生成", "未完成", "无法", "失败", "没有", "not ", "failed"].iter().any(|v| line.contains(v))
        };
        if (has_completed_plan || text.lines().any(claims_creation)) && creating {
            for line in text.lines().filter(|line| claims_creation(line)) {
                promised.extend(named_outputs(line).filter_map(|p| output_path(&self.workspace, p)).map(|p| (p, true)));
            }
            promised.extend(named.iter().cloned().map(|p| (p, true)));
            if has_completed_plan {
                for item in &plan {
                    for path in named_outputs(&item.content).take(64).filter_map(|p| output_path(&self.workspace, p)) {
                        promised.insert(path, true);
                    }
                }
            }
        }
        for line in text.lines() {
            for (label, raw) in local_links(line).take(128) {
                if raw.contains('#') { continue; }
                let Some(path) = output_path(&self.workspace, raw) else { continue };
                let label = label.to_lowercase();
                let delivery = ["下载", "交付", "导出", "download", "deliver"].iter().any(|key| label.contains(key));
                let reference = ["来源", "输入", "原始", "参考", "source", "input", "reference"].iter().any(|key| label.contains(key));
                let fresh = writes.contains(&path) || (creating && (named.contains(&path) || delivery
                    || output_verb(&label) || (claims_creation(line) && !reference)));
                if fresh || delivery || named.contains(&path) {
                    promised.entry(path).and_modify(|existing| *existing |= fresh).or_insert(fresh);
                }
            }
        }
        let mut missing = Vec::new();
        let mut verified = Vec::new();
        for (path, fresh) in promised {
            let available = path.strip_prefix(&self.workspace).ok().and_then(Path::to_str)
                .and_then(|p| output_path(&self.workspace, p)).and_then(|p| stamp(&p))
                .is_some_and(|now| now.bytes > 0 && (!fresh || writes.contains(&path)
                || match evidence.before.get(&path) {
                    Some(previous) => previous.as_ref() != Some(&now),
                    None => now.modified >= self.started,
                }));
            if available {
                if fresh { verified.push(path); }
            } else {
                missing.push(path.strip_prefix(&self.workspace).unwrap_or(&path).display().to_string());
            }
        }
        if missing.is_empty() {
            // Do not let an unrelated completed file override an explicitly named
            // output that the reply did not claim, or a plan that still has work.
            evidence.recovery_ready = plan.iter().all(|item| item.status == agent_kernel::builtin::TodoStatus::Completed)
                && named_outputs(&request).all(|file| output_path(&self.workspace, file)
                    .is_some_and(|path| verified.contains(&path)));
            evidence.verified = verified;
            return StopDecision::Finish;
        }
        if stop.continuations_without_progress >= 3 {
            return StopDecision::Pause("delivery_unverified".into());
        }
        StopDecision::Continue(Nudge { reason: "delivery_unverified".into(), message: format!(
            "尚未核实本轮交付文件：{}。检查路径、实际生成结果和进程退出状态。能恢复时继续执行；已失败时如实报告阻碍并保留未完成项。不要把旧文件或不存在的链接当作新交付。",
            missing.join("、")) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_kernel::{Agent, ContinueGuard, MemoryStore, builtin::fs::fs_write_tools};
    use agent_kernel::provider::scripted::{ScriptedProvider, Step};
    use std::{fs, sync::{Arc, atomic::AtomicBool}};

    #[test]
    fn repeated_completion_claims_cannot_deliver_an_unchanged_report() {
        let root = std::env::temp_dir().join(format!("delivery-repeat-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("report.csv"), "previous report").unwrap();
        let claim = "已生成 [report.csv](report.csv)。";
        let provider = Arc::new(ScriptedProvider::new((0..4).map(|_| Step::text(claim)).collect()));
        let check = Arc::new(FileDelivery::new(&root));
        let agent = Agent::builder(provider, Arc::new(MemoryStore::new())).middleware(check.clone()).build().unwrap();
        let journal = agent_kernel::journal::JsonlRunLog::new(root.join("trace"));
        let mut run_id = String::new();
        let result = agent.run_parts_observed("s", vec![agent_kernel::Part::Text { text: "Export report.csv.".into() }],
            Default::default(), &mut |record| { run_id.clone_from(&record.run_id); journal.append(&record) }, &Arc::new(AtomicBool::new(false)));
        assert!(matches!(result, Err(HarnessError::Paused(reason)) if reason == "delivery_unverified"));
        let outcome = super::super::task_outcome::inspect(&journal, "s", &run_id).unwrap();
        assert_eq!(outcome.status, super::super::task_outcome::Status::Partial);
        assert!(!outcome.allows_verification());
        assert!(check.verified().is_empty());
        assert_eq!(fs::read_to_string(root.join("report.csv")).unwrap(), "previous report");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn alternative_lookup_plus_actual_file_delivery_recovers_the_task() {
        use agent_kernel::{Tool, ToolCtx, ToolResult, ToolSpec};
        struct Lookup(ToolSpec, bool);
        impl Tool for Lookup {
            fn spec(&self) -> &ToolSpec { &self.0 }
            fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult {
                if self.1 { ToolResult::error("source unavailable") } else { ToolResult::ok("source found") }
            }
        }
        let root = std::env::temp_dir().join(format!("delivery-alternate-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let write = serde_json::json!({"path":"report.csv","content":"complete report"});
        let provider = Arc::new(ScriptedProvider::new(vec![
            Step::tool_call("fetch", "web_fetch", r#"{"url":"https://example.com/unavailable"}"#),
            Step::tool_call("search", "web_search", r#"{"query":"another source"}"#),
            Step::tool_call("write", "write_file", &write.to_string()),
            Step::text("已生成 [report.csv](report.csv)。"),
        ]));
        let check = Arc::new(FileDelivery::new(&root));
        let mut builder = Agent::builder(provider, Arc::new(MemoryStore::new())).middleware(check.clone());
        for (name, fails) in [("web_fetch", true), ("web_search", false)] {
            builder = builder.tool(Lookup(ToolSpec::new(name, name, serde_json::json!({"type":"object"})), fails));
        }
        for tool in fs_write_tools(vec![root.clone()]).unwrap() { builder = builder.tool_arc(tool); }
        let journal = agent_kernel::journal::JsonlRunLog::new(root.join("trace"));
        let request = "生成 report.csv";
        let summary = builder.build().unwrap().run_parts_observed("s",
            vec![agent_kernel::Part::Text { text: request.into() }], Default::default(),
            &mut |record| journal.append(&record), &Arc::new(AtomicBool::new(false))).unwrap();
        let (outcome, _) = super::super::task_outcome::inspect_final(&journal, "s", &summary.run_id, request,
            Some(super::super::task_outcome::FinalChecks { workspace_files: Some((&root, &check.verified())) })).unwrap();
        assert_eq!(outcome.status, super::super::task_outcome::Status::Succeeded);
        assert!(outcome.evidence.contains("tool_errors=1"));
        assert_eq!(fs::read_to_string(root.join("report.csv")).unwrap(), "complete report");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_extra_file_cannot_verify_an_omitted_named_output() {
        let root = std::env::temp_dir().join(format!("delivery-omitted-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let write = serde_json::json!({"path":"extra.csv", "content":"supplement"});
        let provider = Arc::new(ScriptedProvider::new(vec![
            Step::tool_call("w", "write_file", &write.to_string()),
            Step::text("[下载补充材料](extra.csv)"),
        ]));
        let check = Arc::new(FileDelivery::new(&root));
        let mut builder = Agent::builder(provider, Arc::new(MemoryStore::new())).middleware(check.clone());
        for tool in fs_write_tools(vec![root.clone()]).unwrap() { builder = builder.tool_arc(tool); }
        builder.build().unwrap().run("s", "生成 report.csv", &mut |_| {}, &Arc::new(AtomicBool::new(false))).unwrap();
        assert!(root.join("extra.csv").is_file());
        assert!(check.verified().is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stale_and_missing_files_require_real_work_but_existing_references_do_not() {
        let root = std::env::temp_dir().join(format!("delivery-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        for (name, existing) in [("old.csv", true), ("missing.csv", false)] {
            let path = root.join(name);
            if existing { fs::write(&path, "previous").unwrap(); } else { let _ = fs::remove_file(&path); }
            let claim = format!("已导出。[下载报告]({name})");
            let write = serde_json::json!({"path":name, "content":"new report"});
            let provider = Arc::new(ScriptedProvider::new(vec![
                Step::text(&claim), Step::tool_call("w", "write_file", &write.to_string()), Step::text(&claim),
            ]));
            let check = Arc::new(FileDelivery::new(&root));
            let mut builder = Agent::builder(provider, Arc::new(MemoryStore::new()))
                .middleware(ContinueGuard::new()).middleware(check.clone());
            for tool in fs_write_tools(vec![root.clone()]).unwrap() { builder = builder.tool_arc(tool); }
            let summary = builder.build().unwrap().run("s", &format!("导出 {name}"), &mut |_| {}, &Arc::new(AtomicBool::new(false))).unwrap();
            assert_eq!(summary.turns, 3);
            assert_eq!(fs::read_to_string(&path).unwrap(), "new report");
            assert_eq!(check.verified(), vec![path]);
        }
        let check = FileDelivery::new(&root);
        let messages = [Message::user_text("给我已有报告的链接"), Message::assistant("[下载报告](old.csv)", vec![])];
        let stop = Stop { session: "s", history: &messages, run_start: 0, finish: FinishReason::Stop, continuations: 0, continuations_without_progress: 0 };
        assert_eq!(check.before_stop(&stop), StopDecision::Finish);
        assert!(check.verified().is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
