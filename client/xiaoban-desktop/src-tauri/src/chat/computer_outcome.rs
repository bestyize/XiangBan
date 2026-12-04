//! Readback evidence from CUA Driver. A dispatched input alone does not establish its effect.
use agent_kernel::Part;
use serde_json::Value;
use std::{collections::{BTreeMap, HashMap}, path::Path};

#[derive(Clone, Copy, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub(super) struct Window {
    pid: u64,
    id: u64,
}

#[derive(Default)]
struct WindowProgress {
    last_input: u64,
    last_successful_input: u64,
    readback: u64,
}

#[derive(Default)]
pub(super) struct ComputerOutcome {
    windows: BTreeMap<Window, WindowProgress>,
    targets: HashMap<(u64, String), Window>,
    screenshots: HashMap<String, Screenshot>,
    unbound_input: bool,
}

struct Screenshot {
    window: Window,
    captured: u64,
    checked: u64,
}

fn window_input(name: &str) -> bool {
    matches!(name, "click" | "double_click" | "right_click" | "drag" | "scroll"
        | "press_key" | "hotkey" | "type_text" | "set_value" | "invoke_menu")
}

impl ComputerOutcome {
    fn target(&self, args: &Value, context: &Value, result: &Value) -> Option<Window> {
        let pid = result["pid"].as_u64().or_else(|| args["pid"].as_u64())
            .or_else(|| context["pid"].as_u64()).filter(|pid| *pid > 0);
        let id = result["window_id"].as_u64().or_else(|| args["window_id"].as_u64())
            .or_else(|| context["window_id"].as_u64()).filter(|id| *id > 0);
        match (pid, id) {
            (Some(pid), Some(id)) => Some(Window { pid, id }),
            (Some(pid), None) => {
                let session = args["session"].as_str().or_else(|| context["session"].as_str()).unwrap_or_default();
                self.targets.get(&(pid, session.to_owned())).copied().or_else(|| {
                    let mut windows = self.windows.keys().filter(|window| window.pid == pid);
                    let only = windows.next().copied();
                    if windows.next().is_none() { only } else { None }
                })
            }
            (None, Some(id)) => {
                let mut windows = self.windows.keys().filter(|window| window.id == id);
                let only = windows.next().copied();
                if windows.next().is_none() { only } else { None }
            }
            _ => None,
        }
    }

    fn observe(&mut self, args: &Value, state: &Value, parts: &[Part], sequence: u64) -> Option<Window> {
        let pid = state["pid"].as_u64().filter(|pid| *pid > 0)?;
        let id = state["window_id"].as_u64().filter(|id| *id > 0)?;
        let window = Window { pid, id };
        if args["pid"].as_u64().is_some_and(|expected| expected != pid)
            || args["window_id"].as_u64().is_some_and(|expected| expected != id)
        {
            return None;
        }
        let session = args["session"].as_str().unwrap_or_default();
        self.targets.insert((pid, session.to_owned()), window);
        let progress = self.windows.entry(window).or_default();
        let file = state["screenshot_file_path"].as_str().filter(|path| !path.is_empty());
        let inline = parts.iter().any(|part| matches!(part, Part::Image { url } if url.starts_with("data:image/")));
        if state["screenshot_frame_valid"] == true
            && state["screenshot_width"].as_u64().is_some_and(|width| width > 0)
            && state["screenshot_height"].as_u64().is_some_and(|height| height > 0)
            && (inline || file.is_some() && state["capture_id"].as_str().is_some_and(|id| !id.is_empty()))
        {
            progress.readback = sequence;
            if let Some(file) = file {
                self.screenshots.insert(file.into(), Screenshot { window, captured: sequence, checked: 0 });
            }
        }
        Some(window)
    }

    fn input(&mut self, window: Option<Window>, received: bool, sequence: u64) {
        if let Some(window) = window {
            let progress = self.windows.entry(window).or_default();
            progress.last_input = sequence;
            if received { progress.last_successful_input = sequence; }
        } else if received {
            self.unbound_input = true;
        }
    }

    /// Records effects and returns the window scope of an attempted operation.
    pub(super) fn record(&mut self, name: &str, args: &Value, result: &Value, parts: &[Part],
        succeeded: bool, sequence: u64) -> Vec<Window> {
        let target = self.target(args, &Value::Null, result);
        if name == "get_window_state" && succeeded {
            return self.observe(args, result, parts, sequence).into_iter().collect();
        }
        if name == "shell" && succeeded {
            if let Some(command) = args["command"].as_str() {
                for (file, shot) in &mut self.screenshots {
                    if path_in_command(command, Path::new(file), None) { shot.checked = sequence; }
                }
            }
            return Vec::new();
        }
        if window_input(name) {
            self.input(target, succeeded, sequence);
        } else if name == "run_steps" {
            if !succeeded && result["executed"] == 0 {
                // Validation can reject an entire batch before dispatch. Keep its targets
                // for final verification, without recording input on any window.
                let windows: Vec<_> = args["steps"].as_array().into_iter().flatten()
                    .filter(|step| step["tool"].as_str().is_some_and(window_input))
                    .filter_map(|step| self.target(&step["args"], args, &Value::Null))
                    .collect();
                if !windows.is_empty() { return windows; }
            }
            let mut targets = Vec::new();
            if let (Some(steps), Some(results)) = (args["steps"].as_array(), result["steps"].as_array()) {
                // The response contains just the steps that ran, in request order.
                for (step, completed) in steps.iter().zip(results) {
                    let tool = step["tool"].as_str().unwrap_or_default();
                    if window_input(tool) && completed["tool"] == tool {
                        let window = self.target(&step["args"], args, completed);
                        self.input(window, completed["ok"] == true, sequence);
                        if let Some(window) = window { targets.push(window); }
                    }
                }
                let observation = &result["observation"];
                if observation["ok"] == true && observation["tool"] == "get_window_state" {
                    self.observe(args, &observation["state"], parts, sequence);
                }
            }
            if !targets.is_empty() { return targets; }
        } else if !matches!(name, "get_window_state" | "zoom") {
            return Vec::new();
        }
        target.into_iter().collect()
    }

    pub(super) fn has_input(&self) -> bool {
        self.unbound_input || self.windows.values().any(|window| window.last_input > 0)
    }

    /// Only actual target windows need a final readback. Discovery may also inspect menus or other windows.
    pub(super) fn verified(&self, checkpoint: u64, last_user: u64) -> bool {
        !self.unbound_input
            && self.windows.values().any(|window| window.last_successful_input > last_user)
            && self.windows.values().filter(|window| window.last_input > 0).all(|window|
                window.readback >= window.last_input && checkpoint > window.last_input)
    }

    pub(super) fn covers(&self, windows: &[Window], attempted: u64) -> bool {
        !windows.is_empty() && windows.iter().all(|id| self.windows.get(id).is_some_and(|window|
            window.last_successful_input > 0 && window.readback > attempted))
    }

    pub(super) fn covers_screenshot_check(&self, command: &str, attempted: u64) -> bool {
        self.screenshots.iter().any(|(file, shot)| shot.captured < attempted && shot.checked > attempted
            && path_in_command(command, Path::new(file), None)
            && self.covers(&[shot.window], attempted))
    }

    pub(super) fn describe(&self) -> String {
        self.windows.iter().filter(|(_, window)| window.last_input > 0)
            .map(|(id, window)| format!("{}/{}@{}", id.pid, id.id, window.readback))
            .collect::<Vec<_>>().join(", ")
    }
}

/// Match a pathname as an argument or quoted string, rather than as part of another filename.
fn path_in_command(command: &str, path: &Path, workspace: Option<&Path>) -> bool {
    command_matches_path(command, path, workspace, |_| true)
}

/// A bare reference to a verified file may read or transfer it. Output targets attest
/// that the failed command was trying to produce the file.
pub(super) fn command_outputs_file(command: &str, path: &Path, workspace: &Path) -> bool {
    command_matches_path(command, path, Some(workspace), |before| {
        let before = before.trim_end_matches(['"', '\'']).trim_end();
        before.ends_with('>') || before.split_whitespace().next_back().is_some_and(|arg|
            matches!(arg, "-o" | "--output" | "--output="))
    })
}

fn command_matches_path(command: &str, path: &Path, workspace: Option<&Path>, accepts_prefix: impl Fn(&str) -> bool) -> bool {
    let relative = match workspace {
        Some(root) => path.strip_prefix(root).ok().and_then(Path::to_str),
        None => path.file_name().and_then(|name| name.to_str()),
    };
    let boundary = |ch: char| ch.is_whitespace() || "\"'(),;|&<>=".contains(ch);
    [path.to_str(), relative].into_iter().flatten().filter(|part| !part.is_empty()).any(|part| {
        command.match_indices(part).any(|(start, _)| {
            command[..start].chars().next_back().is_none_or(boundary)
                && command[start + part.len()..].chars().next().is_none_or(boundary)
                && accepts_prefix(&command[..start])
        })
    })
}
