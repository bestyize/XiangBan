//! Conservative business outcomes: a completed model loop is never task success.
//! Artifact verification is explicitly scoped to the claimed file, not a generic task score.
use agent_kernel::journal::JsonlRunLog;
use crate::community_media::{bilibili_target, BILIBILI_HTTP_567, DOWNLOAD_TOOL};
use agent_kernel::{RunEventBody, RunState, Event};
use serde::{Serialize, Deserialize};
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::{Path, PathBuf}};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all="snake_case")]
pub enum Status { Succeeded, Failed, Partial, Cancelled, Unknown }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct TaskOutcome {
    pub run_id: String,
    pub session_id: String,
    pub status: Status,
    pub validator: String,
    pub evidence: String,
    pub verified_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    pub last_tool_call_id: Option<String>,
    /// The only remaining failures were optional lookups followed by a successful alternative.
    /// Used with separate, positive acceptance evidence, never as proof on its own.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(super) lookup_errors_only: bool,
}

impl TaskOutcome {
    pub(super) fn accept_recovered_delivery(&mut self, files: &[PathBuf]) {
        if self.lookup_errors_only && !files.is_empty() {
            self.status = Status::Succeeded;
            self.validator = "workspace_file_delivery".into();
            self.verified_at_ms = Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default().as_millis() as u64);
            self.evidence.push_str(&format!("; verified_files={}", files.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")));
        }
    }

    pub(super) fn allows_verification(&self) -> bool {
        self.status == Status::Unknown || self.lookup_errors_only
    }
}

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 &&
    id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn outcome_path(root: &Path, session: &str, run: &str) -> Result<PathBuf, String> {
    if !safe_id(session) || !safe_id(run) { return Err("invalid task identity".into()); }
    Ok(root.join(session).join(format!("{run}.json")))
}

pub fn load(root: &Path, session: &str, run: &str) -> Result<Option<TaskOutcome>, String> {
    let path = outcome_path(root, session, run)?;
    match fs::read(&path) {
        Ok(data) => {
            let outcome: TaskOutcome = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
            if outcome.run_id != run || outcome.session_id != session { return Err("outcome identity mismatch".into()); }
            Ok(Some(outcome))
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub(super) fn restored(root: &Path, journal: &JsonlRunLog, session: &str, run: &str) -> Result<Option<TaskOutcome>, String> {
    let Some(mut saved) = load(root, session, run)? else { return Ok(None) };
    let old_process_rules = saved.status == Status::Unknown && saved.validator == "run_trace_only"
        && !saved.evidence.contains("pending_processes=");
    if old_process_rules || saved.last_tool_call_id.is_none() {
        if let Ok(current) = inspect(journal, session, run) {
            if old_process_rules { return Ok(Some(current)); }
            saved.last_tool_call_id = current.last_tool_call_id;
        }
    }
    Ok(Some(saved))
}

/// Restore each run at its own tool boundary. A damaged outcome cannot make another task succeed.
pub fn history(root: &Path, runs: &Path, session: &str) -> Vec<TaskOutcome> {
    if !safe_id(session) { return Vec::new(); }
    let Ok(entries) = fs::read_dir(root.join(session)) else { return Vec::new(); };
    let journal = JsonlRunLog::new(runs);
    entries.flatten().filter_map(|entry| {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") { return None; }
        let run = path.file_stem()?.to_str()?;
        let outcome = restored(root, &journal, session, run).ok().flatten()?;
        outcome.last_tool_call_id.as_ref()?;
        Some(outcome)
    }).collect()
}

pub fn save(root: &Path, record: &TaskOutcome) -> Result<(), String> {
    let path = outcome_path(root, &record.session_id, &record.run_id)?;
    fs::create_dir_all(path.parent().ok_or("invalid outcome path")?).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(record).map_err(|e| e.to_string())?;
    fs::write(path, bytes).map_err(|e| e.to_string())
}

pub fn inspect(journal: &JsonlRunLog, session: &str, run: &str) -> Result<TaskOutcome, String> {
    inspect_with_recovery(journal, session, run).map(|(outcome, _)| outcome)
}

pub(super) fn inspect_with_recovery(journal: &JsonlRunLog, session: &str, run: &str) -> Result<(TaskOutcome, bool), String> {
    inspect_request(journal, session, run, "")
}

/// Read-only discovery tools; never infer recovery for uploads, commands, or edits.
fn discovery_route(name: &str) -> Option<(&'static str, &'static str)> {
    match name {
        "list_dir" => Some(("workspace", "path")),
        "web_search" => Some(("web", "query")),
        "web_fetch" => Some(("web", "url")),
        _ => None,
    }
}

pub(super) fn inspect_request(journal: &JsonlRunLog, session: &str, run: &str, request: &str) -> Result<(TaskOutcome, bool), String> {
    let inspection = journal.inspect(run).map_err(|e| e.to_string())?;
    // Read all tool end statuses using a bounded cursor, not model text.
    let mut after = 0;
    let mut failed_tools = 0usize;
    let mut only_failed_downloads_or_lookups = true;
    let mut failed_download = false;
    let mut recovered_video = false;
    let mut last_tool_call_id = None;
    let mut calls = std::collections::HashMap::new();
    let mut unresolved = Vec::new();
    let mut requested = request.to_lowercase();
    let mut processes = std::collections::HashMap::new();
    let mut pending_processes = std::collections::HashSet::new();
    let mut delivery_unverified = false;
    let mut last_successful_file_read = 0;
    let mut last_failed_file_read = 0;
    let mut unsafe_read_failures = std::collections::HashSet::new();
    let mut discovery_failures = std::collections::HashMap::new();
    let mut successful_discoveries = std::collections::HashMap::new();
    loop {
        let batch = journal.read_after(run, after, 100).map_err(|e| e.to_string())?;
        if batch.is_empty() { break; }
        for record in &batch {
            if record.session_id != session { return Err("run belongs to another session".into()); }
            if let RunEventBody::State { state: RunState::Paused, reason: Some(reason) } = &record.body {
                delivery_unverified = reason.ends_with(": delivery_unverified");
            }
            if let RunEventBody::Event { event } = &record.body {
                match event {
                    Event::UserMessage { message, .. } if !message.synthetic => {
                        requested.push_str(&message.text().to_lowercase());
                        requested.push('\n');
                    }
                    Event::ToolStart { id, name, arguments } => {
                        last_tool_call_id = Some(id.clone());
                        let arguments = serde_json::from_str::<serde_json::Value>(arguments)
                            .unwrap_or_else(|_| serde_json::Value::String(arguments.clone()));
                        calls.insert(id.clone(), (name.clone(), arguments));
                    }
                    Event::ToolEnd { id, is_error, structured_content, output, .. } => {
                        let mut key = calls.remove(id).unwrap_or_else(|| (id.clone(), serde_json::Value::Null));
                        let mut failed = *is_error;
                        if let Some(meta) = structured_content.as_ref().filter(|v| v["scope"] == "run") {
                            if let Some(process) = meta["id"].as_str() {
                                if key.0 == "process_start" { processes.insert(process.to_owned(), key.1.clone()); }
                                if matches!(key.0.as_str(), "process_start" | "process_read" | "process_stop") {
                                    if let Some(command) = processes.get(process) {
                                        if meta["state"] == "running" {
                                            pending_processes.insert(process.to_owned());
                                            only_failed_downloads_or_lookups = false;
                                            continue; // A new attempt has not yet repaired a failed command.
                                        }
                                        pending_processes.remove(process);
                                        if key.0 != "process_stop" {
                                            failed |= meta["state"] != "exited" || meta["exit_code"].as_i64() != Some(0);
                                            key = ("process_start".into(), command.clone());
                                        }
                                    }
                                }
                            }
                        }
                        let download = key.0 == DOWNLOAD_TOOL;
                        failed_download |= download && failed;
                        only_failed_downloads_or_lookups &= (download && failed)
                            || matches!(key.0.as_str(), "web_search" | "web_fetch" | "web_extract" | "experience_recall" | "todo");
                        if failed {
                            failed_tools += 1;
                            if discovery_route(&key.0).is_some() {
                                let safe = !structured_content.as_ref().is_some_and(|v| v.get("harness_status").is_some())
                                    && !output.starts_with("invalid arguments for `");
                                discovery_failures.insert((key.0.clone(), key.1.to_string()), (record.sequence, safe));
                            }
                            if key.0 == "read_file" {
                                last_failed_file_read = record.sequence;
                                let missing = structured_content.as_ref().is_some_and(|m| m["file_error"] == "not_found")
                                    || key.1["path"].as_str().is_some_and(|path| output.starts_with(&format!("cannot access `{path}`: "))
                                        && (output.ends_with("(os error 2)") || output.ends_with("(os error 3)")));
                                if !missing || structured_content.as_ref().is_some_and(|m| m.get("harness_status").is_some()) {
                                    unsafe_read_failures.insert(key.1.to_string());
                                }
                            }
                            let validation = structured_content.as_ref().is_some_and(|v| v["harness_status"] == "invalid_arguments")
                                || output.starts_with("invalid arguments for `");
                            let recoverable = download && structured_content.as_ref()
                                .is_some_and(|meta| meta["recoverable_error"] == BILIBILI_HTTP_567);
                            let failure = (key, validation, recoverable);
                            if !unresolved.contains(&failure) { unresolved.push(failure); }
                        } else if !structured_content.as_ref().is_some_and(|v| v["harness_status"] == "unchanged_repeat") {
                            if key.0 == "read_file" {
                                last_successful_file_read = record.sequence;
                                unsafe_read_failures.remove(&key.1.to_string());
                            }
                            if let Some((family, field)) = discovery_route(&key.0) {
                                if key.1[field].as_str().is_some_and(|target| !target.trim().is_empty())
                                    && !structured_content.as_ref().is_some_and(|v| v.get("harness_status").is_some()) {
                                    successful_discoveries.insert(family, record.sequence);
                                }
                            }
                            // A later successful retry of the same operation can repair a
                            // failed attempt. A different tool/target is not proof of repair.
                            if download && key.1["range_retry"] == true && structured_content.as_ref()
                                .is_some_and(|meta| meta["verified_recovery"] == BILIBILI_HTTP_567)
                            {
                                if let Some(target) = key.1["url"].as_str().and_then(bilibili_target) {
                                    let count = unresolved.len();
                                    unresolved.retain(|(old, _, recoverable)| {
                                        !*recoverable || old.1["url"].as_str().and_then(bilibili_target).as_ref() != Some(&target)
                                    });
                                    recovered_video |= count != unresolved.len();
                                }
                            }
                            unresolved.retain(|(old, validation, _)| old != &key && !(*validation && old.0 == key.0
                                && old.1.as_object().is_some_and(|args| args.iter().all(|(name, value)| key.1.get(name) == Some(value)))));
                        }
                    }
                    _ => {}
                }
            }
        }
        after = batch.last().map_or(after, |r| r.sequence);
        if batch.len() < 100 { break; }
    }
    let status = if !inspection.terminal || !inspection.incomplete_tools.is_empty() {
        Status::Unknown
    } else {
        match inspection.state {
            Some(RunState::Cancelled) => Status::Cancelled,
            Some(RunState::Failed) => Status::Failed,
            Some(RunState::Completed) if failed_download && only_failed_downloads_or_lookups => Status::Failed,
            Some(RunState::Paused) if delivery_unverified || !pending_processes.is_empty() || !unresolved.is_empty() => Status::Partial,
            Some(RunState::Completed) if !unresolved.is_empty() || !pending_processes.is_empty() => Status::Partial,
            // Even with no tool errors, completion is not proof of user task success.
            _ => Status::Unknown,
        }
    };
    let recovered_video = recovered_video && inspection.terminal && inspection.incomplete_tools.is_empty()
        && matches!(inspection.state, Some(RunState::Completed));
    let lookup_errors_only = inspection.state == Some(RunState::Completed) && status == Status::Partial
        && !requested.trim().is_empty() && pending_processes.is_empty() && !unresolved.is_empty()
        && unresolved.iter().all(|((name, args), _, _)| {
            let non_required = |value: &str| !value.trim().is_empty() && !requested.contains(&value.trim().to_lowercase());
            if name == "read_file" {
                return last_successful_file_read > last_failed_file_read && !unsafe_read_failures.contains(&args.to_string())
                    && args["path"].as_str().and_then(|p| p.rsplit(['/', '\\']).next()).is_some_and(non_required);
            }
            discovery_route(name).is_some_and(|(family, field)| {
                discovery_failures.get(&(name.clone(), args.to_string())).is_some_and(|(sequence, safe)|
                    *safe && successful_discoveries.get(family).is_some_and(|success| success > sequence))
                    && args[field].as_str().is_some_and(|value| non_required(value) &&
                        (name != "list_dir" || value.rsplit(['/', '\\']).next().is_some_and(non_required)))
            })
        });
    Ok((TaskOutcome { lookup_errors_only, run_id: run.into(), session_id: session.into(), status,
        validator: "run_trace_only".into(),
        evidence: format!("terminal={}; tool_errors={failed_tools}; unresolved_tool_errors={}; incomplete_tools={}; pending_processes={}; delivery_unverified={delivery_unverified}; verified_video_recovery={recovered_video}",
            inspection.terminal, unresolved.len(), inspection.incomplete_tools.len(), pending_processes.len()),
        verified_at_ms: None, last_tool_call_id }, recovered_video))
}

/// Deterministic validator for one explicitly declared file-output objective.
/// Refuses a non-file, symlink escape, empty file, or hash mismatch.
pub fn verify_file(root: &Path, session: &str, run: &str, workspace: &Path,
    relative: &str, expected_sha256: &str) -> Result<TaskOutcome, String> {
    if relative.is_empty() || relative.len() > 512 || Path::new(relative).is_absolute() {
        return Err("invalid relative path".into());
    }
    if expected_sha256.len() != 64 || !expected_sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("expected SHA256 is required (64 hex chars)".into());
    }
    let base = workspace.canonicalize().map_err(|e| e.to_string())?;
    let dest = workspace.join(relative).canonicalize().map_err(|e| e.to_string())?;
    if !dest.starts_with(&base) || !dest.is_file() { return Err("file outside workspace or missing".into()); }
    let mut file = fs::File::open(&dest).map_err(|e| e.to_string())?;
    let mut digest = Sha256::new();
    let mut buf = [0u8;8192];
    let mut size=0u64;
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n==0 { break; }
        size+=n as u64;
        digest.update(&buf[..n]);
    }
    if size==0 { return Err("file is empty".into()); }
    let actual=format!("{:x}",digest.finalize());
    if !actual.eq_ignore_ascii_case(expected_sha256) { return Err("SHA256 mismatch".into()); }
    let result=TaskOutcome { lookup_errors_only: false, session_id: session.into(), run_id: run.into(),
        last_tool_call_id: load(root, session, run).ok().flatten().and_then(|old| old.last_tool_call_id),
        status: Status::Succeeded, validator:"expected_file_sha256".into(),
        evidence: format!("verified sha256={actual} bytes={size} path={relative}"),
        verified_at_ms:Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default().as_millis() as u64),
    };
    save(root,&result)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
 use super::*;

 fn completed_trace(root: &Path, calls: &[(&str, serde_json::Value, bool, Option<serde_json::Value>)]) -> JsonlRunLog {
    use agent_kernel::RunEvent;
    let journal = JsonlRunLog::new(root);
    let mut sequence = 0;
    let mut append = |body| {
        sequence += 1;
        journal.append(&RunEvent { run_id:"run".into(), session_id:"s".into(), parent_run_id:None,
            sequence, timestamp_ms:sequence, body }).unwrap();
    };
    append(RunEventBody::State { state:RunState::Running, reason:None });
    for (n, (name, args, error, meta)) in calls.iter().enumerate() {
        let id = format!("t{n}");
        append(RunEventBody::Event { event:Event::ToolStart { id:id.clone(), name:(*name).into(), arguments:args.to_string() } });
        append(RunEventBody::Event { event:Event::ToolEnd { id, is_error:*error, output:String::new(), parts:vec![], structured_content:meta.clone() } });
    }
    append(RunEventBody::State { state:RunState::Completed, reason:None });
    journal
 }

 #[test]
 fn a_verified_alternative_input_recovers_only_exploratory_reads() {
    use serde_json::json;
    let root = std::env::temp_dir().join(format!("lookup-acceptance-{}", std::process::id()));
    for (name, failed_tool, request, marker, eligible) in [
        ("alternative", "read_file", "请导出 report.csv", Some(json!({"file_error":"not_found"})), true),
        ("unknown_read_failure", "read_file", "请导出 report.csv", None, false),
        ("required", "read_file", "请合并 old.csv 和 actual.csv", Some(json!({"file_error":"not_found"})), false),
        ("permission", "read_file", "请导出 report.csv", Some(json!({"harness_status":"permission_denied"})), false),
        ("mutation", "write_file", "请导出 report.csv", None, false),
    ] {
        let journal = completed_trace(&root.join(name), &[
            (failed_tool, json!({"path":"old.csv"}), true, marker),
            ("read_file", json!({"path":"actual.csv"}), false, None),
            ("write_file", json!({"path":"report.csv"}), false, None),
        ]);
        let (mut outcome, _) = inspect_request(&journal, "s", "run", request).unwrap();
        assert_eq!(outcome.status, Status::Partial, "{name}");
        assert_eq!(outcome.allows_verification(), eligible, "{name}");
        outcome.accept_recovered_delivery(&[]);
        assert_eq!(outcome.status, Status::Partial);
        outcome.accept_recovered_delivery(&[root.join("report.csv")]);
        assert_eq!(outcome.status == Status::Succeeded, eligible, "{name}");
    }
    fs::remove_dir_all(root).unwrap();
 }

 #[test]
 fn alternative_discovery_does_not_override_unfinished_delivery() {
    use serde_json::json;
    let root = std::env::temp_dir().join(format!("discovery-acceptance-{}", std::process::id()));
    for (case, request, alternative, extra_failure, eligible) in [
        ("alternate", "生成 report.csv", true, None, true),
        ("required", "从 https://example.com/required 读取数据，生成 report.csv", true, None, false),
        ("no_alternative", "生成 report.csv", false, None, false),
        ("upload_failed", "生成 report.csv 并上传", true, Some("upload_file"), false),
        ("process_failed", "生成 report.csv", true, Some("shell"), false),
        ("permission_denied", "生成 report.csv", true, Some("web_fetch"), false),
    ] {
        let mut calls = vec![("web_fetch", json!({"url":"https://example.com/required"}), true, None)];
        if alternative { calls.push(("web_search", json!({"query":"independent reference"}), false, None)); }
        calls.push(("write_file", json!({"path":"report.csv"}), false, None));
        if let Some(name) = extra_failure {
            calls.push((name, json!({"url":"https://example.com/other"}), true,
                (name == "web_fetch").then(|| json!({"harness_status":"permission_denied"}))));
        }
        let journal = completed_trace(&root.join(case), &calls);
        let (mut outcome, _) = inspect_request(&journal, "s", "run", request).unwrap();
        assert_eq!(outcome.status, Status::Partial, "{case}");
        outcome.accept_recovered_delivery(&[]);
        assert_eq!(outcome.status, Status::Partial, "{case}: no file evidence");
        outcome.accept_recovered_delivery(&[root.join("report.csv")]);
        assert_eq!(outcome.status == Status::Succeeded, eligible, "{case}");
        assert!(outcome.evidence.contains("tool_errors="));
    }
    fs::remove_dir_all(root).unwrap();
 }

 #[test]
 fn process_snapshots_also_detect_failures_in_preexisting_successful_rpc_records() {
    use serde_json::json;
    let root = std::env::temp_dir().join(format!("legacy-process-outcomes-{}", std::process::id()));
    for (name, exit, retry, expected) in [
        ("unobserved", None, false, Status::Partial), ("failed", Some(7), false, Status::Partial),
        ("clean", Some(0), false, Status::Unknown), ("fixed", Some(7), true, Status::Unknown),
    ] {
        let start = json!({"command":"sh export.sh"});
        let mut calls = vec![("process_start", start.clone(), false, Some(json!({"id":"p","scope":"run","state":"running"})))];
        if let Some(code) = exit {
            calls.push(("process_read", json!({"id":"p"}), false, Some(json!({"id":"p","scope":"run","state":"exited","exit_code":code}))));
        }
        if retry {
            calls.push(("process_start", start, false, Some(json!({"id":"p2","scope":"run","state":"exited","exit_code":0}))));
        }
        let journal = completed_trace(&root.join(name), &calls);
        let mut old = inspect(&journal, "s", "run").unwrap();
        assert_eq!(old.status, expected);
        old.status = Status::Unknown;
        old.evidence = "terminal=true; incomplete_tools=0".into();
        save(&root.join("outcomes"), &old).unwrap();
        assert_eq!(restored(&root.join("outcomes"), &journal, "s", "run").unwrap().unwrap().status, expected);
    }
    fs::remove_dir_all(root).unwrap();
 }

 #[test]
 fn skipping_an_unchanged_read_does_not_repair_failed_execution() {
    use agent_kernel::{Agent, MemoryStore, Tool, ToolSpec, ToolCtx, ToolResult, Risk, Part, RunOptions};
    use agent_kernel::provider::scripted::{ScriptedProvider, Step};
    use std::sync::{Arc, atomic::{AtomicBool, AtomicUsize, Ordering}};
    struct Read { spec: ToolSpec, calls: AtomicUsize }
    impl Tool for Read {
        fn spec(&self) -> &ToolSpec { &self.spec }
        fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult {
            match self.calls.fetch_add(1, Ordering::SeqCst) {
                0 => ToolResult::error("read failed"),
                1 => ToolResult::ok("not dispatched").with_structured_content(serde_json::json!({"harness_status":"unchanged_repeat"})),
                _ => ToolResult::ok("actual file contents"),
            }
        }
    }
    for actual_retry in [false, true] {
        let root = std::env::temp_dir().join(format!("xiaoban-skipped-outcome-{}-{actual_retry}",std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let mut steps = vec![Step::tool_call("a","read","{}"),Step::tool_call("b","read","{}")];
        if actual_retry { steps.push(Step::tool_call("c","read","{}")); }
        steps.push(Step::text("report"));
        let agent = Agent::builder(Arc::new(ScriptedProvider::new(steps)), Arc::new(MemoryStore::new()))
            .tool(Read { spec:ToolSpec::new("read","read",serde_json::json!({"type":"object"})).risk(Risk::Read),calls:AtomicUsize::new(0) })
            .build().unwrap();
        let journal = JsonlRunLog::new(&root);
        let run = agent.run_parts_observed("s",vec![Part::Text{text:"read".into()}],RunOptions::default(),
            &mut |record|journal.append(&record), &Arc::new(AtomicBool::new(false))).unwrap();
        let outcome = inspect(&journal,"s",&run.run_id).unwrap();
        assert_eq!(outcome.status, if actual_retry {Status::Unknown} else {Status::Partial});
        fs::remove_dir_all(root).unwrap();
    }
 }
 #[test] fn never_claim_success_from_model_completion() {
    let base=std::env::temp_dir().join(format!("xiaoban-outcome-{}",std::process::id()));
    let _=fs::remove_dir_all(&base);
    let j=JsonlRunLog::new(base.join("runs"));
    use agent_kernel::{RunEvent,RunEventBody,RunState};
    for (sequence,state) in [(1,RunState::Running),(2,RunState::Completed)] {
       j.append(&RunEvent {run_id:"r1".into(),session_id:"s1".into(),parent_run_id:None,
         sequence,timestamp_ms:100,body:RunEventBody::State {state,reason:None}}).unwrap();
    }
    assert_eq!(inspect(&j,"s1","r1").unwrap().status,Status::Unknown);
    let _=fs::remove_dir_all(base);
 }

 #[test]
 fn a_successful_retry_repairs_the_same_failed_operation_but_not_a_different_target() {
    use agent_kernel::{RunEvent, ToolSpec, Tool, ToolCtx, ToolResult, Part, Risk, Agent, MemoryStore, RunOptions};
    use agent_kernel::provider::scripted::{ScriptedProvider, Step};
    use std::sync::{Arc, atomic::{AtomicBool, AtomicUsize, Ordering}};
    struct RetryTool { spec: ToolSpec, calls: AtomicUsize }
    impl Tool for RetryTool {
        fn spec(&self) -> &ToolSpec { &self.spec }
        fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult {
            if self.calls.fetch_add(1, Ordering::SeqCst) == 0 { ToolResult::error("temporary failure") }
            else { ToolResult::ok("recovered") }
        }
    }
    for (case, second_args, expected) in [
        ("same", r#"{"path":"a"}"#, Status::Unknown),
        ("different", r#"{"path":"b"}"#, Status::Partial),
    ] {
        let base=std::env::temp_dir().join(format!("xiaoban-outcome-retry-{case}-{}",std::process::id()));
        let _=fs::remove_dir_all(&base);
        let journal=JsonlRunLog::new(base.join("runs"));
        let provider=Arc::new(ScriptedProvider::new(vec![
            Step::tool_call("one","read",r#"{"path":"a"}"#),
            Step::tool_call("two","read",second_args), Step::text("report"),
        ]));
        let agent=Agent::builder(provider, Arc::new(MemoryStore::new())).tool(RetryTool {
            spec:ToolSpec::new("read","read test file",serde_json::json!({"type":"object"})).risk(Risk::Read),
            calls:AtomicUsize::new(0),
        }).build().unwrap();
        let mut observe=|record:RunEvent|journal.append(&record);
        let summary=agent.run_parts_observed("s1",vec![Part::Text {text:"read a".into()}],RunOptions::default(),
            &mut observe,&Arc::new(AtomicBool::new(false))).unwrap();
        let outcome=inspect(&journal,"s1",&summary.run_id).unwrap();
        assert_eq!(outcome.status,expected,"{case}: {}",outcome.evidence);
        assert!(outcome.evidence.contains("tool_errors=1"),"keep the original failure as evidence");
        assert_ne!(outcome.status,Status::Succeeded,"successful tool execution is not business verification");
        let _=fs::remove_dir_all(base);
    }
 }

 #[test]
 fn completing_missing_required_arguments_repairs_prior_validation_failures() {
    use agent_kernel::{RunEvent, ToolSpec, Tool, ToolCtx, ToolResult, Part, Risk, Agent, MemoryStore, RunOptions};
    use agent_kernel::provider::scripted::{ScriptedProvider, Step};
    use std::sync::{Arc, atomic::AtomicBool};
    struct CreateGameTool { spec: ToolSpec }
    impl Tool for CreateGameTool {
        fn spec(&self) -> &ToolSpec { &self.spec }
        fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult { ToolResult::ok("installed") }
    }
    let base = std::env::temp_dir().join(format!("xiaoban-outcome-validation-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let journal = JsonlRunLog::new(base.join("runs"));
    let provider = Arc::new(ScriptedProvider::new(vec![
        Step::tool_call("c1", "game_create", r#"{"source_dir":"game-drafts/ant"}"#),
        Step::tool_call("c2", "game_create", r#"{"id":"ant","source_dir":"game-drafts/ant"}"#),
        Step::tool_call("c3", "game_create", r#"{"id":"ant","name":"蚂蚁骑车","description":"横版闯关","source_dir":"game-drafts/ant"}"#),
        Step::text("done"),
    ]));
    let schema = serde_json::json!({
        "type": "object",
        "properties": {
            "id": { "type": "string" },
            "name": { "type": "string" },
            "description": { "type": "string" },
            "source_dir": { "type": "string" }
        },
        "required": ["id", "name", "description", "source_dir"]
    });
    let agent = Agent::builder(provider, Arc::new(MemoryStore::new())).tool(CreateGameTool {
        spec: ToolSpec::new("game_create", "install game", schema).risk(Risk::Write),
    }).build().unwrap();
    let mut observe = |record: RunEvent| journal.append(&record);
    let summary = agent.run_parts_observed("s1", vec![Part::Text { text: "create".into() }], RunOptions::default(),
        &mut observe, &Arc::new(AtomicBool::new(false))).unwrap();
    let outcome = inspect(&journal, "s1", &summary.run_id).unwrap();
    assert_eq!(outcome.status, Status::Unknown, "{}", outcome.evidence);
    assert!(outcome.evidence.contains("tool_errors=2; unresolved_tool_errors=0"), "{}", outcome.evidence);
    let _ = fs::remove_dir_all(base);
 }
}

#[cfg(test)]
mod history_regressions {
    use super::*;
    use agent_kernel::{RunEvent, RunEventBody};
    #[test]
    fn restores_legacy_and_current_outcomes_with_their_own_tool_anchors() {
        let root = std::env::temp_dir().join(format!("outcome-history-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let runs = root.join("runs"); let outcomes = root.join("outcomes"); let journal = JsonlRunLog::new(&runs);
        for (run, tool) in [("old", "old-tool"), ("new", "new-tool")] {
            journal.append(&RunEvent { run_id:run.into(), session_id:"s1".into(), parent_run_id:None, sequence:1, timestamp_ms:1,
                body:RunEventBody::Event { event:Event::ToolStart { id:tool.into(), name:"todo".into(), arguments:"{}".into() } } }).unwrap();
            let record = inspect(&journal, "s1", run).unwrap();
            assert_eq!(record.last_tool_call_id.as_deref(), Some(tool)); save(&outcomes, &record).unwrap();
        }
        let old_path = outcomes.join("s1/old.json");
        let mut legacy: serde_json::Value = serde_json::from_slice(&fs::read(&old_path).unwrap()).unwrap();
        legacy.as_object_mut().unwrap().remove("lastToolCallId"); fs::write(old_path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        fs::write(outcomes.join("s1/broken.json"), "{partial").unwrap();
        let records = history(&outcomes, &runs, "s1"); assert_eq!(records.len(), 2);
        assert_eq!(records.iter().find(|o| o.run_id == "old").unwrap().last_tool_call_id.as_deref(), Some("old-tool"));
        assert_eq!(records.iter().find(|o| o.run_id == "new").unwrap().last_tool_call_id.as_deref(), Some("new-tool"));
        assert!(history(&outcomes, &runs, "other").is_empty()); drop(journal); fs::remove_dir_all(root).unwrap();
    }
}
