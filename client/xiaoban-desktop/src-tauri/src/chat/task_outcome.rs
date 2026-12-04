//! User task outcomes based on the final delivery or readback and the durable run trace.
use super::{computer_outcome::{ComputerOutcome, Window, command_outputs_file}, delivery};
use agent_kernel::builtin::{TodoItem, TodoStatus};
use agent_kernel::journal::JsonlRunLog;
use crate::community_media::{bilibili_target, BILIBILI_HTTP_567, DOWNLOAD_TOOL};
use agent_kernel::{RunEventBody, RunState, Event};
use serde::{Serialize, Deserialize};
use serde_json::Value;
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
    let old_partial = saved.status == Status::Partial && saved.validator == "run_trace_only"
        && !saved.evidence.contains("final_result_checked=");
    if old_process_rules || old_partial || saved.last_tool_call_id.is_none() {
        let final_checks = old_partial.then_some(FinalChecks::default());
        if let Ok((current, _)) = inspect_outcome(journal, session, run, "", final_checks) {
            if old_partial && current.status == Status::Succeeded { return Ok(Some(current)); }
            if old_process_rules { return Ok(Some(current)); }
            if saved.last_tool_call_id.is_none() { saved.last_tool_call_id = current.last_tool_call_id; }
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
    inspect_outcome(journal, session, run, request, None)
}

#[derive(Default)]
pub(super) struct FinalChecks<'a> {
    /// Paths checked by FileDelivery before the run stopped.
    pub workspace_files: Option<(&'a Path, &'a [PathBuf])>,
}

pub(super) fn inspect_final(journal: &JsonlRunLog, session: &str, run: &str, request: &str,
    checks: Option<FinalChecks<'_>>) -> Result<(TaskOutcome, bool), String> {
    let (mut outcome, recovered_video) = inspect_outcome(journal, session, run, request, checks)?;
    if !outcome.evidence.contains("final_result_checked=") {
        outcome.evidence.push_str("; final_result_checked=false");
    }
    Ok((outcome, recovered_video))
}

struct FailedCall {
    key: (String, Value),
    validation: bool,
    recoverable_download: bool,
    blocked: bool,
    sequence: u64,
    timestamp_ms: u64,
    windows: Vec<Window>,
}

impl FailedCall {
    fn covered_by_files(&self, workspace: &Path, files: &[PathBuf]) -> bool {
        let (name, args) = &self.key;
        files.iter().any(|file| {
            let targets_file = match name.as_str() {
                "write_file" | "edit_file" => args["path"].as_str()
                    .and_then(|path| delivery::output_path(workspace, path)).as_ref() == Some(file),
                "shell" => args["command"].as_str().is_some_and(|command| command_outputs_file(command, file, workspace)),
                _ => false,
            };
            targets_file && fs::metadata(file).and_then(|meta| meta.modified()).ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .is_some_and(|time| time.as_millis() >= self.timestamp_ms.into())
        })
    }
}

fn inspect_outcome(journal: &JsonlRunLog, session: &str, run: &str, request: &str,
    final_checks: Option<FinalChecks<'_>>) -> Result<(TaskOutcome, bool), String> {
    let inspection = journal.inspect(run).map_err(|e| e.to_string())?;
    let mut failed_tools = 0usize;
    let mut only_failed_downloads_or_lookups = true;
    let mut failed_download = false;
    let mut recovered_video = false;
    let mut last_tool_call_id = None;
    let mut calls = std::collections::HashMap::new();
    let mut unresolved: Vec<FailedCall> = Vec::new();
    let mut requested = request.to_lowercase();
    let mut processes = std::collections::HashMap::new();
    let mut pending_processes = std::collections::HashSet::new();
    let mut delivery_unverified = false;
    let mut last_successful_file_read = 0;
    let mut last_failed_file_read = 0;
    let mut unsafe_read_failures = std::collections::HashSet::new();
    let mut discovery_failures = std::collections::HashMap::new();
    let mut successful_discoveries = std::collections::HashMap::new();
    let mut computer = ComputerOutcome::default();
    let mut plan: Option<(u64, Vec<TodoItem>, bool)> = None;
    let mut last_user = 0;
    let mut truncated = false;
    let mut completed_at = None;
    let mut wrong_session = false;
    journal.visit(run, |record| {
        if record.session_id != session {
            wrong_session = true;
            return;
        }
        match &record.body {
            RunEventBody::State { state: RunState::Paused, reason: Some(reason) } => {
                delivery_unverified = reason.ends_with(": delivery_unverified");
            }
            RunEventBody::State { state: RunState::Completed, .. } => {
                completed_at = Some(record.timestamp_ms);
            }
            RunEventBody::Event { event } => {
                match event {
                    Event::UserMessage { message, .. } if !message.synthetic => {
                        requested.push_str(&message.text().to_lowercase());
                        requested.push('\n');
                        last_user = record.sequence;
                    }
                    Event::Truncated => truncated = true,
                    Event::Continuing { .. } => truncated = false,
                    Event::ToolStart { id, name, arguments } => {
                        last_tool_call_id = Some(id.clone());
                        let arguments = serde_json::from_str::<serde_json::Value>(arguments)
                            .unwrap_or_else(|_| serde_json::Value::String(arguments.clone()));
                        calls.insert(id.clone(), (name.clone(), arguments));
                    }
                    Event::ToolEnd { id, is_error, structured_content, output, parts } => {
                        let mut key = calls.remove(id).unwrap_or_else(|| (id.clone(), serde_json::Value::Null));
                        let meta = structured_content.as_ref().unwrap_or(&Value::Null);
                        let mut failed = *is_error || key.0 == "run_steps" && meta["ok"] == false;
                        let status = meta["harness_status"].as_str();
                        let windows = if final_checks.is_some() && status.is_none() {
                            computer.record(&key.0, &key.1, meta, parts, !failed, record.sequence)
                        } else {
                            Vec::new()
                        };
                        if !failed && key.0 == "todo" && output.starts_with("Todo list updated:") {
                            let items = serde_json::from_value(key.1["todos"].clone()).unwrap_or_default();
                            plan = Some((record.sequence, items, key.1["waiting_for_user"] == true));
                        }
                        if let Some(meta) = structured_content.as_ref().filter(|v| v["scope"] == "run") {
                            if let Some(process) = meta["id"].as_str() {
                                if key.0 == "process_start" { processes.insert(process.to_owned(), key.1.clone()); }
                                if matches!(key.0.as_str(), "process_start" | "process_read" | "process_stop") {
                                    if let Some(command) = processes.get(process) {
                                        if meta["state"] == "running" {
                                            pending_processes.insert(process.to_owned());
                                            only_failed_downloads_or_lookups = false;
                                            return; // A new attempt has not yet repaired a failed command.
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
                            unresolved.retain(|old| old.key != key);
                            unresolved.push(FailedCall {
                                key, validation, recoverable_download: recoverable,
                                blocked: status.is_some() && !validation, windows,
                                timestamp_ms: record.timestamp_ms, sequence: record.sequence,
                            });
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
                                    unresolved.retain(|old| {
                                        !old.recoverable_download || old.key.1["url"].as_str().and_then(bilibili_target).as_ref() != Some(&target)
                                    });
                                    recovered_video |= count != unresolved.len();
                                }
                            }
                            unresolved.retain(|old| old.key != key && !(old.validation && old.key.0 == key.0
                                && old.key.1.as_object().is_some_and(|args| args.iter().all(|(name, value)| key.1.get(name) == Some(value)))));
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }).map_err(|e| e.to_string())?;
    if wrong_session { return Err("run belongs to another session".into()); }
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
    let optional_lookup = |failure: &FailedCall| {
            let (name, args) = &failure.key;
            let non_required = |value: &str| !value.trim().is_empty() && !requested.contains(&value.trim().to_lowercase());
            if requested.trim().is_empty() || failure.blocked { return false; }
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
        };
    let lookup_errors_only = inspection.state == Some(RunState::Completed) && status == Status::Partial
        && pending_processes.is_empty() && !unresolved.is_empty() && unresolved.iter().all(optional_lookup);
    let trace_evidence = |remaining| format!("terminal={}; tool_errors={failed_tools}; unresolved_tool_errors={remaining}; incomplete_tools={}; pending_processes={}; delivery_unverified={delivery_unverified}; verified_video_recovery={recovered_video}",
        inspection.terminal, inspection.incomplete_tools.len(), pending_processes.len());
    let mut outcome = TaskOutcome { lookup_errors_only, run_id: run.into(), session_id: session.into(), status,
        validator: "run_trace_only".into(), evidence: trace_evidence(unresolved.len()),
        verified_at_ms: None, last_tool_call_id };
    if let Some(checks) = final_checks {
        let files = checks.workspace_files.map_or(&[][..], |(_, files)| files);
        let after_user = plan.as_ref().filter(|(sequence, _, _)| *sequence > last_user);
        let plan_complete = after_user.is_none_or(|(_, items, waiting)| !waiting
            && items.iter().all(|item| item.status == TodoStatus::Completed));
        let canvas = after_user.is_some_and(|(sequence, items, _)| !items.is_empty()
            && items.iter().all(|item| !item.evidence.trim().is_empty())
            && computer.verified(*sequence, last_user));
        let can_accept = inspection.state == Some(RunState::Completed)
            && inspection.incomplete_tools.is_empty() && pending_processes.is_empty()
            && !delivery_unverified && !truncated && plan_complete && !requested.trim().is_empty()
            && (canvas || !files.is_empty())
            && (delivery::named_outputs(&requested).next().is_none() || !files.is_empty())
            && (!computer.has_input() || canvas);
        if can_accept && unresolved.iter().all(|failure| {
            if failure.blocked { return false; }
            matches!(failure.key.0.as_str(), "tool_load" | "tool_search")
                || optional_lookup(failure)
                || checks.workspace_files.is_some_and(|(workspace, files)| failure.covered_by_files(workspace, files))
                || canvas && (computer.covers(&failure.windows, failure.sequence)
                    || failure.key.0 == "shell" && failure.key.1["command"].as_str()
                        .is_some_and(|command| computer.covers_screenshot_check(command, failure.sequence)))
        }) {
            outcome.status = Status::Succeeded;
            outcome.validator = match (canvas, files.is_empty()) {
                (true, false) => "file_delivery_and_window_readback",
                (true, true) => "desktop_window_readback",
                (false, _) => "workspace_file_delivery",
            }.into();
            outcome.verified_at_ms = completed_at;
            outcome.evidence = trace_evidence(0);
            outcome.evidence.push_str(&format!("; recovered_attempts={}", unresolved.len()));
            if canvas {
                outcome.evidence.push_str(&format!("; verified_windows={}", computer.describe()));
            }
            if !files.is_empty() {
                outcome.evidence.push_str(&format!("; verified_files={}", files.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")));
            }
        }
        outcome.evidence.push_str("; final_result_checked=true");
    }
    Ok((outcome, recovered_video))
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
    completed_request_trace(root, "", calls)
 }

 fn completed_request_trace(root: &Path, request: &str,
    calls: &[(&str, serde_json::Value, bool, Option<serde_json::Value>)]) -> JsonlRunLog {
    use agent_kernel::RunEvent;
    let journal = JsonlRunLog::new(root);
    let mut sequence = 0;
    let mut append = |body| {
        sequence += 1;
        journal.append(&RunEvent { run_id:"run".into(), session_id:"s".into(), parent_run_id:None,
            sequence, timestamp_ms:sequence, body }).unwrap();
    };
    append(RunEventBody::State { state:RunState::Running, reason:None });
    if !request.is_empty() {
        append(RunEventBody::Event { event: Event::UserMessage {
            message: agent_kernel::Message::user_text(request), initial: true,
        } });
    }
    for (n, (name, args, error, meta)) in calls.iter().enumerate() {
        let id = format!("t{n}");
        append(RunEventBody::Event { event:Event::ToolStart { id:id.clone(), name:(*name).into(), arguments:args.to_string() } });
        let output = if *name == "todo" && !error { "Todo list updated:".into() } else { String::new() };
        append(RunEventBody::Event { event:Event::ToolEnd { id, is_error:*error, output, parts:vec![], structured_content:meta.clone() } });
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
        let (outcome, _) = inspect_request(&journal, "s", "run", request).unwrap();
        assert_eq!(outcome.status, Status::Partial, "{name}");
        assert_eq!(outcome.allows_verification(), eligible, "{name}");
        assert_eq!(with_verified_files(&journal, request, &root, &[]).status, Status::Partial);
        assert_eq!(with_verified_files(&journal, request, &root, &[root.join("report.csv")]).status == Status::Succeeded, eligible, "{name}");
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
        assert_eq!(inspect_request(&journal, "s", "run", request).unwrap().0.status, Status::Partial, "{case}");
        assert_eq!(with_verified_files(&journal, request, &root, &[]).status, Status::Partial, "{case}: no file evidence");
        let outcome = with_verified_files(&journal, request, &root, &[root.join("report.csv")]);
        assert_eq!(outcome.status == Status::Succeeded, eligible, "{case}");
        assert!(outcome.evidence.contains("tool_errors="));
    }
    fs::remove_dir_all(root).unwrap();
 }

 fn with_verified_files(journal: &JsonlRunLog, request: &str, root: &Path, files: &[PathBuf]) -> TaskOutcome {
    inspect_final(journal, "s", "run", request,
        Some(FinalChecks { workspace_files: Some((root, files)) })).unwrap().0
 }

 #[test]
 fn a_finished_file_can_cover_an_earlier_failed_method_on_the_same_output() {
    use serde_json::json;
    let root = std::env::temp_dir().join(format!("final-file-outcome-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let file = root.join("report.csv");
    fs::write(&file, "complete report").unwrap();
    for (case, command, expected) in [
        ("alternate_writer", "make-report --output report.csv", Status::Succeeded),
        ("unrelated_delivery", "upload-report remote-result.csv", Status::Partial),
        ("upload_same_file", "upload-report report.csv", Status::Partial),
        ("similar_name", "make-report --output old-report.csv", Status::Partial),
    ] {
        let journal = completed_trace(&root.join(case), &[
            ("shell", json!({"command":command}), true, None),
            ("write_file", json!({"path":"report.csv"}), false, None),
        ]);
        let outcome = with_verified_files(&journal, "生成 report.csv", &root, std::slice::from_ref(&file));
        assert_eq!(outcome.status, expected, "{case}");
    }
    fs::remove_dir_all(root).unwrap();
 }

 #[test]
 fn canvas_completion_reconciles_trials_only_after_the_target_is_read_back() {
    use serde_json::json;
    let root = std::env::temp_dir().join(format!("final-canvas-outcome-{}", std::process::id()));
    let target = json!({"pid":17,"window_id":28,"session":"draw"});
    let frame = |window_id, capture: &str, file: &str| json!({
        "pid":17, "window_id":window_id, "capture_id":capture, "screenshot_frame_valid":true,
        "screenshot_width":1024, "screenshot_height":768, "screenshot_file_path":file
    });
    let plan = |status: &str, waiting| json!({
        "todos":[{"content":"绘制并复核猫头鹰","status":status,"evidence":"在目标窗口回读到完整轮廓"}],
        "waiting_for_user":waiting,
    });
    for (case, readback, later_failure, progress, request, expected) in [
        ("verified", Some(28), None, plan("completed", false), "画一只猫头鹰", Status::Succeeded),
        ("old_frame", None, None, plan("completed", false), "画一只猫头鹰", Status::Partial),
        ("wrong_window", Some(29), None, plan("completed", false), "画一只猫头鹰", Status::Partial),
        ("waiting", Some(28), None, plan("pending", true), "画一只猫头鹰", Status::Partial),
        ("unrelated_failure", Some(28), Some("upload_file"), plan("completed", false), "画一只猫头鹰", Status::Partial),
        ("late_input", Some(28), Some("click"), plan("completed", false), "画一只猫头鹰", Status::Partial),
        ("missing_file", Some(28), None, plan("completed", false), "画一只猫头鹰，导出 owl.png", Status::Partial),
    ] {
        let mut calls = vec![
            ("get_window_state", target.clone(), false, Some(frame(28, "first", "/work/probe.png"))),
            ("tool_load", json!({"names":["click"]}), true, None),
            ("zoom", json!({"window_id":28}), true, None),
            ("shell", json!({"command":"inspect('probe.png')"}), true, None),
            ("shell", json!({"command":"inspect_alternative('probe.png')"}), false, None),
            ("click", target.clone(), true, None),
            ("run_steps", json!({"steps":[{"tool":"double_click","args":{
                "pid":17,"window_id":28,"session":"draw","click_count":2
            }}]}), true, Some(json!({"code":"invalid_batch","executed":0,"failed_step":0,"ok":false}))),
            ("run_steps", json!({"steps":[{"tool":"drag","args":target}]}), false,
                Some(json!({"ok":true,"steps":[{"tool":"drag","ok":true}]}))),
        ];
        if let Some(window_id) = readback {
            calls.push(("get_window_state", json!({"pid":17,"window_id":window_id,"session":"draw"}), false,
                Some(frame(window_id, "final", "/work/result.png"))));
        }
        if let Some(tool) = later_failure { calls.push((tool, target.clone(), true, None)); }
        calls.push(("todo", progress, false, None));
        let journal = completed_request_trace(&root.join(case), request, &calls);
        let legacy = inspect(&journal, "s", "run").unwrap();
        assert_eq!(legacy.status, Status::Partial, "{case}");
        let (outcome, _) = inspect_final(&journal, "s", "run", request, Some(FinalChecks::default())).unwrap();
        assert_eq!(outcome.status, expected, "{case}: {}", outcome.evidence);
        if expected == Status::Succeeded {
            assert!(outcome.evidence.contains("recovered_attempts=5"));
            assert!(outcome.evidence.contains("unresolved_tool_errors=0"));
            let outcomes = root.join("outcomes");
            save(&outcomes, &legacy).unwrap();
            let restored = restored(&outcomes, &journal, "s", "run").unwrap().unwrap();
            assert_eq!(restored.status, Status::Succeeded);
            assert_eq!(restored.validator, "desktop_window_readback");
        }
    }
    fs::remove_dir_all(root).unwrap();
 }

 #[test]
 #[ignore = "replays a local Computer Use journal supplied through the environment"]
 fn replay_recorded_canvas_outcome() {
    let dir = std::env::var_os("XIAOBAN_OUTCOME_REPLAY_DIR").expect("provide the local journal directory");
    let session = std::env::var("XIAOBAN_OUTCOME_REPLAY_SESSION").expect("provide the session id");
    let run = std::env::var("XIAOBAN_OUTCOME_REPLAY_RUN").expect("provide the run id");
    let journal = JsonlRunLog::new(PathBuf::from(dir));
    let old = inspect(&journal, &session, &run).unwrap();
    let (new, _) = inspect_final(&journal, &session, &run, "", Some(FinalChecks::default())).unwrap();
    assert_eq!(old.status, Status::Partial, "{}", old.evidence);
    assert_eq!(new.status, Status::Succeeded, "{}", new.evidence);
    println!("{}", new.evidence);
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
