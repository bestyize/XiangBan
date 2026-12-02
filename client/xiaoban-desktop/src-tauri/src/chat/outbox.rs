//! Durable, session-scoped user input. Payloads never enter history before delivery.
use agent_kernel::{Message, Part};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};

static IDS: AtomicU64 = AtomicU64::new(0);
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Delivery {
    Queue,
    Independent,
    Steer,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Completion { Finished, Incomplete, Stopped }

impl Completion {
    pub(super) fn after_run(
        result: &Result<agent_kernel::RunSummary, agent_kernel::HarnessError>,
        prerequisite_met: bool,
        cancelled: bool,
    ) -> Self {
        if cancelled { return Self::Stopped; }
        match result {
            Ok(run) if prerequisite_met && run.finish == agent_kernel::FinishReason::Stop && !run.waiting_for_user => Self::Finished,
            Ok(_) => Self::Incomplete,
            Err(agent_kernel::HarnessError::Paused(reason)) if reason == "delivery_unverified" => Self::Incomplete,
            Err(_) => Self::Stopped,
        }
    }
}

const MISSING_PREREQUISITE: &str = "上一项尚未交付，请核对后继续发送";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub message: Message,
    pub mode: Delivery,
    pub binding: Value,
    pub mentions: Value,
    #[serde(default)]
    pub dispatching: bool,
    #[serde(default)]
    pub held: bool,
}
impl Entry {
    /// Carry message-specific selections across an active run's mailbox, including older saved entries.
    pub fn into_message(mut self) -> Message {
        let metadata = self.message.structured_content.get_or_insert_with(|| json!({}));
        metadata["mentions"] = self.mentions;
        self.message
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub revision: u64,
    pub paused: bool,
    pub reason: String,
    pub items: Vec<Value>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    revision: u64,
    paused: bool,
    reason: String,
    entries: Vec<Entry>,
    #[serde(default)]
    send_next: Option<String>,
    #[serde(default)]
    delivered: Vec<String>,
}
#[derive(Debug)]
pub struct Outbox {
    root: PathBuf,
    seen: HashSet<String>,
    accepting: HashSet<String>,
}
impl Outbox {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            seen: HashSet::new(),
            accepting: HashSet::new(),
        }
    }
    fn change<T>(
        &mut self,
        session: &str,
        edit: impl FnOnce(&mut State) -> Result<T, String>,
    ) -> Result<T, String> {
        if session.is_empty()
            || session.len() > 180
            || !session
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("对话编号不对".into());
        }
        let _lease =
            agent_kernel::supervisor::SessionLease::acquire(self.root.join("locks"), session)?;
        let path = self.root.join(format!("{session}.json"));
        let mut state: State = match fs::read(&path) {
            Ok(bytes) => {
                serde_json::from_slice(&bytes).map_err(|e| format!("无法读取待发送队列：{e}"))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => State::default(),
            Err(e) => return Err(format!("无法读取待发送队列：{e}")),
        };
        let original = serde_json::to_vec(&state).map_err(|e| e.to_string())?;
        if !self.seen.contains(session) && !state.entries.is_empty() {
            state.send_next = None;
            state.paused = true;
            state.reason = "上次队列尚未完成，请检查进度后继续发送".into();
            for entry in &mut state.entries {
                entry.dispatching = false;
            }
        }
        let result = edit(&mut state)?;
        if original == serde_json::to_vec(&state).map_err(|e| e.to_string())? {
            self.seen.insert(session.into());
            return Ok(result);
        }
        state.revision = state.revision.saturating_add(1);
        fs::create_dir_all(&self.root).map_err(|e| e.to_string())?;
        let temp = path.with_extension("tmp");
        let mut file = fs::File::create(&temp).map_err(|e| e.to_string())?;
        file.write_all(&serde_json::to_vec(&state).map_err(|e| e.to_string())?)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        fs::rename(&temp, &path).map_err(|e| format!("无法保存待发送队列：{e}"))?;
        self.seen.insert(session.into());
        Ok(result)
    }
    pub fn snapshot(&mut self, session: &str) -> Result<Snapshot, String> {
        self.change(session, |_| Ok(()))?;
        self.change(session, |s| {
            let all_held = !s.entries.is_empty() && s.entries.iter().all(|e| e.held);
            Ok(Snapshot { revision: s.revision, paused: s.paused || all_held,
                reason: if !s.paused && all_held { MISSING_PREREQUISITE.into() } else { s.reason.clone() },
                items: s.entries.iter().map(|e| json!({
            "id": e.id, "text": e.message.text(), "mode": e.mode, "dispatching": e.dispatching, "held": e.held,
            "images": e.message.parts.iter().filter(|p| matches!(p, Part::Image{..})).count(),
            "files": e.message.structured_content.as_ref().and_then(|v| v.get("attachments")).cloned().unwrap_or(json!([])),
        })).collect() }) })
    }
    pub fn open(&mut self, session: &str) {
        self.accepting.insert(session.into());
    }
    pub fn enqueue(
        &mut self,
        session: &str,
        mut message: Message,
        mut mode: Delivery,
        binding: Value,
        mentions: Value,
        request_id: Option<String>,
    ) -> Result<String, String> {
        if mode == Delivery::Steer && !self.accepting.contains(session) {
            mode = Delivery::Queue;
        }
        let id = request_id.unwrap_or_else(|| {
            format!(
                "q-{:x}-{:x}-{:x}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
                std::process::id(),
                IDS.fetch_add(1, Ordering::Relaxed)
            )
        });
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("消息编号不正确".into());
        }
        let metadata = message.structured_content.get_or_insert_with(|| json!({}));
        metadata["outboxId"] = json!(id);
        metadata["delivery"] = json!(mode);
        self.change(session, |s| {
            if s.delivered.contains(&id) || s.entries.iter().any(|e| e.id == id) {
                return Ok(id.clone());
            }
            if s.entries.len() >= 20 {
                return Err("最多排队 20 条消息，请先处理或删除部分消息".into());
            }
            let size = |m: &Message| {
                serde_json::to_vec(m)
                    .map_or(usize::MAX, |b| b.len())
                    .saturating_add(
                        m.structured_content
                            .as_ref()
                            .and_then(|v| v["attachments"].as_array())
                            .map_or(0, |a| {
                                a.iter()
                                    .map(|v| v["size"].as_u64().unwrap_or(0) as usize)
                                    .sum::<usize>()
                            }),
                    )
            };
            if s.entries
                .iter()
                .map(|e| size(&e.message))
                .sum::<usize>()
                .saturating_add(size(&message))
                > 100 * 1024 * 1024
            {
                return Err("待发送附件合计不能超过 100MB，请先处理部分消息".into());
            }
            let held = mode == Delivery::Queue && s.entries.last().is_some_and(|entry| entry.held);
            s.entries.push(Entry {
                held,
                id: id.clone(),
                message,
                mode,
                binding,
                mentions,
                dispatching: false,
            });
            Ok(id)
        })
    }
    pub fn pause(&mut self, session: &str, reason: &str) -> Result<(), String> {
        self.accepting.remove(session);
        self.change(session, |s| {
            s.paused = true;
            s.reason = reason.into();
            s.send_next = None;
            Ok(())
        })
    }
    pub fn release(&mut self, session: &str, id: &str, reason: &str) -> Result<(), String> {
        self.accepting.remove(session);
        self.change(session, |s| {
            if let Some(e) = s.entries.iter_mut().find(|e| e.id == id) {
                e.dispatching = false;
            }
            s.paused = true;
            s.reason = reason.into();
            Ok(())
        })
    }
    pub(super) fn finish(&mut self, session: &str, completion: Completion) -> Result<(), String> {
        self.accepting.remove(session);
        self.change(session, |s| {
            if completion == Completion::Incomplete {
                for entry in s.entries.iter_mut().filter(|e| !e.held) {
                    if entry.mode == Delivery::Independent { break; }
                    entry.held = true;
                }
            } else if completion == Completion::Stopped {
                s.paused = true;
                s.reason = "任务已停止或失败，队列已暂停".into();
            }
            Ok(())
        })
    }
    pub fn resume(&mut self, session: &str, binding: Value) -> Result<(), String> {
        self.change(session, |s| {
            for e in &s.entries {
                check_retry_owner(&e.binding, &binding)?;
            }
            s.paused = false;
            s.reason.clear();
            for e in &mut s.entries {
                e.held = false;
                e.binding = binding.clone();
            }
            Ok(())
        })
    }
    pub fn claim(
        &mut self,
        session: &str,
        steer: bool,
        closing: bool,
    ) -> Result<Option<Entry>, String> {
        if steer && !self.accepting.contains(session) {
            return Ok(None);
        }
        let result = self.change(session, |s| {
            if (s.paused && (steer || s.send_next.is_none()))
                || s.entries.iter().any(|e| e.dispatching)
            {
                return Ok(None);
            }
            let next = if steer {
                s.entries.iter_mut().find(|e| !e.held && e.mode == Delivery::Steer)
            } else if let Some(id) = s.send_next.take() {
                s.entries.iter_mut().find(|e| e.id == id)
            } else {
                s.entries.iter_mut().find(|entry| !entry.held)
            };
            if let Some(e) = next {
                e.dispatching = true;
                return Ok(Some(e.clone()));
            }
            Ok(None)
        })?;
        if closing && result.is_none() {
            self.accepting.remove(session);
        }
        Ok(result)
    }
    pub fn accepted(&mut self, session: &str, ids: &[String]) -> Result<(), String> {
        self.change(session, |s| {
            s.entries.retain(|e| !ids.contains(&e.id));
            for id in ids {
                if !s.delivered.contains(id) {
                    s.delivered.push(id.clone());
                }
            }
            if s.delivered.len() > 256 {
                s.delivered.drain(..s.delivered.len() - 256);
            }
            Ok(())
        })
    }
    /// Reconcile append-before-ack crashes; never replay a question already saved in history.
    pub fn reconcile(&mut self, session: &str, history: &[Message]) -> Result<(), String> {
        let ids: Vec<_> = history
            .iter()
            .filter_map(|m| {
                m.structured_content
                    .as_ref()?
                    .get("outboxId")?
                    .as_str()
                    .map(str::to_string)
            })
            .collect();
        self.accepted(session, &ids)?;
        self.change(session, |s| {
            for e in &mut s.entries {
                e.dispatching = false;
            }
            Ok(())
        })
    }
    pub fn edit(
        &mut self,
        session: &str,
        id: &str,
        text: &str,
        remove_images: &[usize],
        remove_files: &[String],
    ) -> Result<(), String> {
        if text.chars().count() > 30_000 {
            return Err("消息不能超过 30000 字".into());
        }
        self.change(session, |s| {
            let e = s
                .entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or("这条消息已被接收，请刷新队列")?;
            if e.dispatching {
                return Err("这条消息正在发送，暂时无法编辑".into());
            }
            let mut image = 0;
            e.message.parts.retain(|p| {
                if matches!(p, Part::Image { .. }) {
                    let keep = !remove_images.contains(&image);
                    image += 1;
                    keep
                } else {
                    false
                }
            });
            if !text.trim().is_empty() {
                e.message.parts.insert(
                    0,
                    Part::Text {
                        text: text.trim().into(),
                    },
                );
            }
            if let Some(files) = e
                .message
                .structured_content
                .as_mut()
                .and_then(|v| v["attachments"].as_array_mut())
            {
                let mut image = 0;
                files.retain(|v| {
                    let keep = if v["mime"]
                        .as_str()
                        .is_some_and(|mime| mime.starts_with("image/"))
                    {
                        let keep = !remove_images.contains(&image);
                        image += 1;
                        keep
                    } else {
                        true
                    };
                    keep && !remove_files.iter().any(|id| v["id"] == *id)
                });
            }
            if e.message.parts.is_empty()
                && e.message
                    .structured_content
                    .as_ref()
                    .and_then(|v| v["attachments"].as_array())
                    .is_none_or(Vec::is_empty)
            {
                return Err("消息内容不能为空".into());
            }
            Ok(())
        })
    }
    pub fn remove(&mut self, session: &str, id: &str) -> Result<(), String> {
        self.change(session, |s| {
            if s.entries.iter().any(|e| e.id == id && e.dispatching) {
                return Err("这条消息正在发送，暂时无法删除".into());
            }
            s.entries.retain(|e| e.id != id);
            Ok(())
        })
    }
    pub fn reorder(&mut self, session: &str, ids: &[String]) -> Result<(), String> {
        self.change(session, |s| {
            if s.entries.iter().any(|e| e.dispatching) {
                return Err("有消息正在发送，请稍后排序".into());
            }
            let unique: HashSet<_> = ids.iter().collect();
            if ids.len() != s.entries.len()
                || unique.len() != ids.len()
                || s.entries.iter().any(|e| !unique.contains(&e.id))
            {
                return Err("队列已变化，请刷新后重新排序".into());
            }
            s.entries
                .sort_by_key(|e| ids.iter().position(|id| id == &e.id).unwrap());
            Ok(())
        })
    }
    pub fn known(&mut self, session: &str, id: &str) -> Result<bool, String> {
        self.change(session, |s| {
            Ok(s.delivered.iter().any(|i| i == id) || s.entries.iter().any(|e| e.id == id))
        })
    }
    pub fn get(&mut self, session: &str, id: &str) -> Result<Entry, String> {
        self.change(session, |s| {
            s.entries
                .iter()
                .find(|e| e.id == id)
                .cloned()
                .ok_or("这条消息已被接收".into())
        })
    }
    pub fn send_now(&mut self, session: &str, id: &str) -> Result<(), String> {
        self.send_one(session, id, None)
    }
    /// An explicit retry uses the corrected model/settings for this message
    /// only; later queued messages stay paused and retain their own bindings.
    pub fn retry(&mut self, session: &str, id: &str, binding: Value) -> Result<(), String> {
        self.send_one(session, id, Some(binding))
    }
    fn send_one(&mut self, session: &str, id: &str, binding: Option<Value>) -> Result<(), String> {
        self.change(session, |s| {
            let entry = s.entries.iter_mut().find(|e| e.id == id && !e.dispatching)
                .ok_or("这条消息已被接收")?;
            if let Some(binding) = binding {
                check_retry_owner(&entry.binding, &binding)?;
                entry.binding = binding;
            }
            s.send_next = Some(id.into());
            s.paused = true;
            s.reason = "其余排队消息已暂停".into();
            Ok(())
        })
    }
    pub fn delete(&mut self, session: &str) -> Result<(), String> {
        self.change(session, |s| {
            s.entries.clear();
            s.paused = true;
            Ok(())
        })
    }
}

fn check_retry_owner(previous: &Value, next: &Value) -> Result<(), String> {
    if let Some(uid) = previous.pointer("/officialAccount/uid").and_then(Value::as_str) {
        if next.pointer("/officialAccount/uid").and_then(Value::as_str) != Some(uid) {
            return Err("这条消息属于另一小伴账号，请切回原账号后重试".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unverified_work_holds_dependents_and_cancellation_pauses_everything() {
        let mut summary = agent_kernel::RunSummary { run_id: "r".into(), text: "done".into(), turns: 1,
            usage: Default::default(), finish: agent_kernel::FinishReason::Stop, waiting_for_user: false };
        assert_eq!(Completion::after_run(&Ok(summary.clone()), false, false), Completion::Incomplete);
        assert_eq!(Completion::after_run(&Ok(summary.clone()), true, false), Completion::Finished);
        summary.waiting_for_user = true;
        assert_eq!(Completion::after_run(&Ok(summary), true, false), Completion::Incomplete);
        let unverified = Err(agent_kernel::HarnessError::Paused("delivery_unverified".into()));
        assert_eq!(Completion::after_run(&unverified, false, false), Completion::Incomplete);
        assert_eq!(Completion::after_run(&unverified, false, true), Completion::Stopped);
    }

    #[test]
    fn official_outbox_retry_and_resume_keep_the_original_account() {
        let root = temp();
        let mut queue = Outbox::new(root.clone());
        let original = json!({"officialAccount":{"uid":"a","generation":1}});
        let other = json!({"officialAccount":{"uid":"b","generation":2}});
        let relogin = json!({"officialAccount":{"uid":"a","generation":3}});
        let id = queue.enqueue("s1", Message::user_text("请继续"), Delivery::Queue,
            original.clone(), json!([]), None).unwrap();
        assert!(queue.retry("s1", &id, other.clone()).is_err());
        assert!(queue.resume("s1", other).is_err());
        assert_eq!(queue.get("s1", &id).unwrap().binding, original);
        queue.retry("s1", &id, relogin.clone()).unwrap();
        assert_eq!(queue.get("s1", &id).unwrap().binding, relogin);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn delivery_adds_selections_to_legacy_entries_without_losing_message_metadata() {
        let entry: Entry = serde_json::from_value(json!({
            "id":"q1", "mode":"steer", "binding":{},
            "message": {"role":"user","parts":[{"type":"text","text":"change"}],
                "structured_content":{"outboxId":"q1","attachments":[{"id":"file"}]}},
            "mentions":[{"kind":"connector","id":"service"}]
        })).unwrap();
        let message = entry.into_message();
        let metadata = message.structured_content.unwrap();
        assert_eq!(metadata["outboxId"], "q1");
        assert_eq!(metadata["attachments"][0]["id"], "file");
        assert_eq!(metadata["mentions"][0]["id"], "service");
    }

    #[test]
    fn first_message_preparation_failure_survives_restart_and_retries_once_with_attachments() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        let mut message = Message::user_text("分析附件");
        message.structured_content = Some(json!({"attachments":[{"id":"file-1","name":"report.csv","path":"/saved/report.csv"}]}));
        let id = q.enqueue("s1", message, Delivery::Queue, json!({"model":"broken"}), json!([]), Some("first-send".into())).unwrap();
        assert_eq!(q.claim("s1", false, false).unwrap().unwrap().id, id);
        // Preparation stopped before the kernel appended the initial user message.
        q.reconcile("s1", &[]).unwrap();
        q.finish("s1", Completion::Stopped).unwrap();
        drop(q);
        let mut q = Outbox::new(root.clone());
        assert!(q.snapshot("s1").unwrap().paused);
        assert_eq!(q.get("s1", &id).unwrap().message.structured_content.as_ref().unwrap()["attachments"][0]["id"], "file-1");
        let later = q.enqueue("s1", Message::user_text("稍后再做"), Delivery::Queue, json!({"model":"old"}), json!([]), Some("later".into())).unwrap();
        q.retry("s1", &id, json!({"model":"working"})).unwrap();
        let retried = q.claim("s1", false, false).unwrap().unwrap();
        assert_eq!(retried.id, id);
        assert_eq!(retried.binding["model"], "working");
        assert_eq!(retried.message.text(), "分析附件");
        assert_eq!(retried.message.structured_content.as_ref().unwrap()["attachments"][0]["name"], "report.csv");
        q.reconcile("s1", &[retried.into_message()]).unwrap();
        q.finish("s1", Completion::Finished).unwrap();
        assert!(q.claim("s1", false, false).unwrap().is_none(), "retry does not release later queued work");
        assert_eq!(q.get("s1", &later).unwrap().binding["model"], "old");
        assert!(q.get("s1", &id).is_err(), "accepted input cannot be delivered twice");
        std::fs::remove_dir_all(root).unwrap();
    }
    fn temp() -> PathBuf {
        std::env::temp_dir().join(format!(
            "outbox-test-{}-{}",
            std::process::id(),
            IDS.fetch_add(1, Ordering::Relaxed)
        ))
    }
    #[test]
    fn an_incomplete_predecessor_holds_its_chain_while_independent_jobs_run() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        for (id, mode) in [("report", Delivery::Queue), ("publish", Delivery::Queue),
            ("weather", Delivery::Independent), ("weather_followup", Delivery::Queue)] {
            q.enqueue("s", Message::user_text(id), mode, json!({}), json!([]), Some(id.into())).unwrap();
        }
        q.finish("s", Completion::Incomplete).unwrap();
        for expected in ["weather", "weather_followup"] {
            let entry = q.claim("s", false, false).unwrap().unwrap();
            assert_eq!(entry.id, expected);
            q.accepted("s", &[entry.id]).unwrap();
            q.finish("s", Completion::Finished).unwrap();
        }
        assert!(q.claim("s", false, false).unwrap().is_none());
        let waiting = q.snapshot("s").unwrap();
        assert!(waiting.paused);
        assert!(waiting.items.iter().all(|item| item["held"] == true));
        let mut restored = Outbox::new(root.clone());
        assert!(restored.claim("s", false, false).unwrap().is_none());
        restored.resume("s", json!({})).unwrap();
        assert_eq!(restored.claim("s", false, false).unwrap().unwrap().id, "report");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn fifo_reorder_isolation_and_restart_pause() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        let a = q
            .enqueue(
                "s1",
                Message::user_text("a"),
                Delivery::Queue,
                json!({}),
                json!([]),
                None,
            )
            .unwrap();
        let b = q
            .enqueue(
                "s1",
                Message::user_text("b"),
                Delivery::Queue,
                json!({}),
                json!([]),
                None,
            )
            .unwrap();
        q.enqueue(
            "s2",
            Message::user_text("other"),
            Delivery::Queue,
            json!({}),
            json!([]),
            None,
        )
        .unwrap();
        q.reorder("s1", &[b.clone(), a]).unwrap();
        assert_eq!(q.claim("s1", false, false).unwrap().unwrap().id, b);
        assert!(q.claim("s1", false, false).unwrap().is_none());
        let mut restarted = Outbox::new(root.clone());
        assert!(restarted.snapshot("s1").unwrap().paused);
        restarted
            .reconcile(
                "s1",
                &[Message {
                    structured_content: Some(json!({"outboxId":b})),
                    ..Message::user_text("b")
                }],
            )
            .unwrap();
        restarted.resume("s1", json!({})).unwrap();
        assert_eq!(
            restarted
                .claim("s1", false, false)
                .unwrap()
                .unwrap()
                .message
                .text(),
            "a"
        );
        assert_eq!(q.snapshot("s2").unwrap().items.len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn stop_send_is_explicit_and_a_later_stop_cancels_it() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        let id = q
            .enqueue(
                "s",
                Message::user_text("next"),
                Delivery::Queue,
                json!({}),
                json!([]),
                Some("q-once".into()),
            )
            .unwrap();
        q.send_now("s", &id).unwrap();
        q.finish("s", Completion::Stopped).unwrap();
        assert!(q.claim("s", false, false).unwrap().is_some());
        q.accepted("s", &[id.clone()]).unwrap();
        q.enqueue(
            "s",
            Message::user_text("next"),
            Delivery::Queue,
            json!({}),
            json!([]),
            Some(id),
        )
        .unwrap();
        assert!(q.snapshot("s").unwrap().items.is_empty());
        let next = q
            .enqueue(
                "s",
                Message::user_text("later"),
                Delivery::Queue,
                json!({}),
                json!([]),
                None,
            )
            .unwrap();
        q.send_now("s", &next).unwrap();
        q.pause("s", "stop again").unwrap();
        assert!(q.claim("s", false, false).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn removing_an_image_also_removes_its_file_manifest() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        let mut msg = Message::user(vec![
            Part::Text {
                text: "question".into(),
            },
            Part::Image {
                url: "data:image/png;base64,YQ==".into(),
            },
        ]);
        msg.structured_content = Some(
            json!({"attachments":[{"id":"image","name":"image.png","size":1,"mime":"image/png"},{"id":"doc","name":"report.txt","size":1,"mime":"text/plain"}]}),
        );
        let id = q
            .enqueue("s", msg, Delivery::Queue, json!({}), json!([]), None)
            .unwrap();
        q.edit("s", &id, "updated", &[0], &[]).unwrap();
        let e = q.get("s", &id).unwrap();
        assert_eq!(e.message.parts.len(), 1);
        assert_eq!(
            e.message.structured_content.unwrap()["attachments"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn steering_seals_and_failed_edits_leave_original_intact() {
        let root = temp();
        let mut q = Outbox::new(root.clone());
        q.open("s");
        let id = q
            .enqueue(
                "s",
                Message::user_text("change"),
                Delivery::Steer,
                json!({}),
                json!([]),
                None,
            )
            .unwrap();
        assert!(q.edit("s", &id, "", &[], &[]).is_err());
        assert_eq!(
            q.claim("s", true, true).unwrap().unwrap().message.text(),
            "change"
        );
        assert!(q.remove("s", &id).is_err());
        q.accepted("s", &[id]).unwrap();
        assert!(q.claim("s", true, true).unwrap().is_none());
        q.enqueue(
            "s",
            Message::user_text("late"),
            Delivery::Steer,
            json!({}),
            json!([]),
            None,
        )
        .unwrap();
        assert_eq!(q.snapshot("s").unwrap().items[0]["mode"], "queue");
        q.pause("s", "stopped").unwrap();
        assert!(q.claim("s", false, false).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
