//! CUA Driver stdio MCP integration. The host owns its switch, permissions and UI.
//! The MCP transport and tool implementation stay in agent-kernel and the external server.
pub mod permissions;
mod history;
#[cfg(target_os = "macos")]
mod macos;
pub use history::DesktopObservationHistory;
use agent_kernel::{
    mcp::{McpClient, McpConfig},
    HarnessError, Risk, Tool, ToolCtx, ToolResult,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    time::Duration,
};

pub const SKILL_NAME: &str = "open-computer-use";
pub const SKILL: &str = include_str!("../skills/open-computer-use/SKILL.md");
pub const SKILL_ORIGIN_MARKER: &str = "iFurySt/open-codex-computer-use";
pub const RUNTIME_VERSION: &str = "0.73.0";

pub fn runtime_target() -> String {
    let platform = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };
    format!("{platform}-{arch}")
}

pub fn executable_relative() -> &'static str {
    if cfg!(windows) {
        "cua-driver.exe"
    } else {
        "cua-driver"
    }
}

fn config_error(message: impl Into<String>) -> HarnessError {
    HarnessError::Config(message.into())
}

/// Resolve the native runtime in the host-provided directory.
pub fn executable(root: &Path) -> Result<PathBuf, HarnessError> {
    let manifest = root.join("runtime.json");
    let contents = fs::read_to_string(&manifest).map_err(|e| config_error(format!("电脑控制引擎缺失或清单不可读（{}）：{e}", manifest.display())))?;
    let metadata: serde_json::Value = serde_json::from_str(&contents)
        .map_err(|e| config_error(format!("电脑控制引擎清单损坏：{e}")))?;
    if metadata["version"].as_str() != Some(RUNTIME_VERSION)
        || metadata["target"].as_str() != Some(runtime_target().as_str())
    {
        return Err(config_error(format!("电脑控制引擎版本或平台不匹配，需要 {RUNTIME_VERSION} / {}。", runtime_target())));
    }
    let path = root
        .join(executable_relative())
        .canonicalize()
        .map_err(|e| config_error(format!("电脑控制程序缺失（{}）：{e}", root.display())))?;
    if !path.is_file() {
        return Err(config_error("电脑控制程序路径无效"));
    }
    if cfg!(windows) && !root.join("cua-driver-uia.exe").is_file() {
        return Err(config_error("电脑控制程序缺失 Windows UI Automation 辅助程序"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(&path)
            .map_err(|e| config_error(e.to_string()))?
            .permissions()
            .mode()
            & 0o111
            == 0
        {
            return Err(config_error(
                "电脑控制程序缺少执行权限。",
            ));
        }
    }
    Ok(path)
}

fn config(root: &Path, args: &[&str]) -> Result<McpConfig, HarnessError> {
    let executable = executable(root)?;
    let command = executable
        .to_str()
        .ok_or_else(|| config_error("电脑控制程序路径需要使用 UTF-8"))?;
    let state = root.with_file_name("cua-state");
    let config = McpConfig::new(command, args)
        .env("CUA_DRIVER_RS_HOME", state.to_str().ok_or_else(|| config_error("电脑控制数据路径需要使用 UTF-8"))?)
        .env("CUA_DRIVER_RS_TELEMETRY_ENABLED", "0")
        .env("CUA_DRIVER_RS_UPDATE_CHECK", "0")
        .default_risk(Risk::Exec)
        .timeout(Duration::from_secs(60));
    #[cfg(target_os = "linux")]
    let config = config
        .inherit_env("DISPLAY")
        .inherit_env("WAYLAND_DISPLAY")
        .inherit_env("XDG_RUNTIME_DIR")
        .inherit_env("DBUS_SESSION_BUS_ADDRESS")
        .inherit_env("XAUTHORITY");
    Ok(config)
}

pub struct Driver {
    client: Arc<McpClient>,
    #[cfg(target_os = "macos")]
    daemon: macos::EmbeddedDaemon,
}

impl Driver {
    pub fn is_connected(&self) -> bool {
        #[cfg(target_os = "macos")]
        if !self.daemon.is_running() { return false; }
        self.client.is_connected()
    }

    pub fn close(&self) {
        self.client.close();
        #[cfg(target_os = "macos")]
        self.daemon.close();
    }

    pub fn permissions(&self) -> Result<serde_json::Value, String> {
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        let client = self.client.clone();
        let _watch = agent_kernel::StopWatch::new(move || std::time::Instant::now() >= deadline, move || client.close());
        let ctx = ToolCtx::detached("computer-use-diagnose");
        let result = self.client.call_tool_result("check_permissions", serde_json::json!({}), &ctx)?;
        permissions::snapshot(&result)
    }

    pub fn tools(&self, activity: Option<WindowActivity>) -> Vec<Arc<dyn Tool>> {
        let tools = self.client.tools();
        #[cfg(target_os = "macos")]
        let permission_probe = tools.iter().find(|tool| tool.spec().name == "check_permissions").cloned();
        tools.into_iter().filter(|tool| expose(&tool.spec().name)).map(|inner| {
            Arc::new(PermissionCheckedTool {
                inner,
                activity: activity.clone(),
                #[cfg(target_os = "macos")]
                permission_probe: permission_probe.clone(),
            }) as Arc<dyn Tool>
        }).collect()
    }
}

impl Drop for Driver {
    fn drop(&mut self) { self.close(); }
}

/// On macOS the host starts a private daemon. The Agent talks to the upstream stdio bridge.
pub fn spawn_cancellable(root: &Path, bundle_id: &str, cancel: Arc<AtomicBool>) -> Result<Arc<Driver>, HarnessError> {
    if cancel.load(Ordering::Acquire) { return Err(HarnessError::Cancelled); }
    let config = config(root, &["mcp"])?;
    #[cfg(target_os = "macos")]
    let (config, daemon) = {
        let state = root.with_file_name("cua-state");
        let state = state.to_str().ok_or_else(|| config_error("电脑控制数据路径需要使用 UTF-8"))?;
        let daemon = macos::EmbeddedDaemon::start(
            Path::new(&config.command), state, bundle_id, &cancel,
        ).map_err(|error| if cancel.load(Ordering::Acquire) { HarnessError::Cancelled } else { config_error(error) })?;
        let socket = daemon.socket();
        let socket = socket.to_str().ok_or_else(|| config_error("CUA Driver socket 路径无效"))?;
        let mut config = config;
        config.args.extend(["--embedded", "--socket", socket, "--host-bundle-id", bundle_id].map(str::to_owned));
        (config, daemon)
    };
    #[cfg(not(target_os = "macos"))]
    let _ = bundle_id;
    let client = McpClient::spawn_cancellable(config, cancel)?;
    let tools = client.tools();
    for required in ["check_permissions", "get_window_state", "click", "run_steps"] {
        if !tools.iter().any(|tool| tool.spec().name == required) {
            client.close();
            return Err(config_error(format!("CUA Driver 缺少 MCP 工具 {required}")));
        }
    }
    Ok(Arc::new(Driver {
        client,
        #[cfg(target_os = "macos")]
        daemon,
    }))
}

/// The host may display a verified target for the lifetime of a canvas action.
/// Dropping the returned guard dismisses that action's indicator, including on error.
pub type WindowActivity = Arc<dyn Fn(u32) -> Box<dyn Send> + Send + Sync>;

fn expose(tool: &str) -> bool {
    // XiaoBan owns runtime distribution and lifecycle. Those tools are for driver operators.
    !matches!(tool, "set_config" | "get_config" | "check_for_update" | "install_extension"
        | "install_ffmpeg" | "start_recording" | "stop_recording" | "get_recording_state"
        | "replay_trajectory" | "parse_visual_regions"
        | "start_session" | "get_session" | "list_sessions" | "end_session")
}

struct PermissionCheckedTool {
    inner: Arc<dyn Tool>,
    activity: Option<WindowActivity>,
    #[cfg(target_os = "macos")]
    permission_probe: Option<Arc<dyn Tool>>,
}

impl Tool for PermissionCheckedTool {
    fn spec(&self) -> &agent_kernel::ToolSpec { self.inner.spec() }
    fn resource(&self, _: &serde_json::Value) -> Result<Option<agent_kernel::ToolResource>, String> {
        // Keep observe/click/type sequences together, without blocking unrelated file work.
        Ok(Some(agent_kernel::ToolResource::RunExclusive("computer".into())))
    }
    fn execute(&self, args: serde_json::Value, ctx: &agent_kernel::ToolCtx) -> Result<String, String> {
        let result = self.execute_result(args, ctx);
        if result.is_error { Err(result.output) } else { Ok(result.output) }
    }
    fn execute_result(&self, args: serde_json::Value, ctx: &ToolCtx) -> ToolResult {
        if ctx.is_cancelled() { return ToolResult::error("电脑控制已取消"); }
        #[cfg(target_os = "macos")]
        if !matches!(self.spec().name.as_str(), "check_permissions" | "health_report" | "get_guide") {
            let access = self.permission_probe.as_ref().ok_or_else(|| "CUA Driver 缺少系统权限检查工具".to_owned())
                .and_then(|probe| permissions::check(&probe.execute_result(serde_json::json!({}), ctx)));
            if let Err(error) = access { return ToolResult::error(error); }
        }
        if ctx.is_cancelled() { return ToolResult::error("电脑控制已取消"); }
        let _indicator = if self.spec().name == "run_steps" {
            self.activity.as_ref().and_then(|show| {
                let window = u32::try_from(args["window_id"].as_u64()?).ok()?;
                Some(show(window))
            })
        } else { None };
        self.inner.execute_result(args, ctx)
    }
    fn on_run_end(&self, end: &agent_kernel::RunEnd) -> Result<(), String> { self.inner.on_run_end(end) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct Runtime(PathBuf);
    impl Runtime {
        fn new(target: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "ocu-runtime-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let file = root.join(executable_relative());
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, b"fixture").unwrap();
            if cfg!(windows) { fs::write(root.join("cua-driver-uia.exe"), b"fixture").unwrap(); }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
            }
            fs::write(
                root.join("runtime.json"),
                serde_json::json!({"version": RUNTIME_VERSION, "target": target}).to_string(),
            )
            .unwrap();
            Self(root)
        }
    }
    impl Drop for Runtime {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn starts_only_the_bundled_native_executable() {
        let runtime = Runtime::new(&runtime_target());
        let config = config(&runtime.0, &["mcp"]).unwrap();
        assert_eq!(
            Path::new(&config.command),
            runtime
                .0
                .join(executable_relative())
                .canonicalize()
                .unwrap()
        );
        assert_eq!(config.args, ["mcp"]);
        assert_eq!(config.default_risk, Risk::Exec);
        assert_eq!(config.timeout, Duration::from_secs(60));
    }

    #[test]
    fn missing_or_wrong_platform_runtime_fails_without_external_fallback() {
        let runtime = Runtime::new("wrong-platform");
        assert!(config(&runtime.0, &["mcp"])
            .unwrap_err()
            .to_string()
            .contains("平台不匹配"));
        fs::remove_file(runtime.0.join("runtime.json")).unwrap();
        assert!(config(&runtime.0, &["mcp"])
            .unwrap_err()
            .to_string()
            .contains("引擎缺失"));
    }

    #[test]
    fn missing_executable_is_reported() {
        let runtime = Runtime::new(&runtime_target());
        fs::remove_file(runtime.0.join(executable_relative())).unwrap();
        assert!(config(&runtime.0, &["mcp"])
            .unwrap_err()
            .to_string()
            .contains("程序缺失"));
    }

    #[test]
    fn packaged_skill_and_version_match_the_pinned_distribution() {
        let lock: serde_json::Value =
            serde_json::from_str(include_str!("../runtime-lock.json")).unwrap();
        assert_eq!(lock["version"], RUNTIME_VERSION);
        assert!(SKILL.contains(&format!("name: {SKILL_NAME}")));
        assert!(SKILL.contains(SKILL_ORIGIN_MARKER));
    }

    #[test]
    fn wrapped_computer_actions_reserve_only_the_computer_for_the_run() {
        use agent_kernel::{Tool, ToolSpec, ToolResource};
        struct Action(ToolSpec);
        impl Tool for Action { fn spec(&self) -> &ToolSpec { &self.0 } }
        let tool = PermissionCheckedTool {
            inner: Arc::new(Action(ToolSpec::new("click", "fixture", serde_json::json!({"type":"object"})))),
            activity: None,
            #[cfg(target_os = "macos")]
            permission_probe: None,
        };
        assert_eq!(tool.resource(&serde_json::json!({})).unwrap(), Some(ToolResource::RunExclusive("computer".into())));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn denied_access_never_dispatches_a_desktop_action_and_a_fresh_grant_is_rechecked() {
        use agent_kernel::{Tool, ToolCtx, ToolResult, ToolSpec};
        use std::sync::atomic::AtomicUsize;
        struct Action { spec: ToolSpec, calls: Arc<AtomicUsize> }
        impl Tool for Action {
            fn spec(&self) -> &ToolSpec { &self.spec }
            fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult {
                self.calls.fetch_add(1, Ordering::SeqCst);
                ToolResult::ok("clicked").with_part(agent_kernel::Part::Image { url: "data:image/png;base64,AA==".into() })
            }
        }
        struct Probe { spec: ToolSpec, granted: AtomicBool }
        impl Tool for Probe {
            fn spec(&self) -> &ToolSpec { &self.spec }
            fn execute_result(&self, _: serde_json::Value, _: &ToolCtx) -> ToolResult {
                let mut result = ToolResult::ok("");
                result.structured_content = Some(serde_json::json!({
                    "accessibility": self.granted.load(Ordering::SeqCst),
                    "screen_recording": true,
                }));
                result
            }
        }
        let calls = Arc::new(AtomicUsize::new(0));
        let probe = Arc::new(Probe {
            spec: ToolSpec::new("check_permissions", "fixture", serde_json::json!({"type":"object"})),
            granted: AtomicBool::new(false),
        });
        let tool = PermissionCheckedTool {
            activity: None,
            permission_probe: Some(probe.clone()),
            inner: Arc::new(Action {
                calls: calls.clone(), spec: ToolSpec::new("click", "fixture", serde_json::json!({"type":"object"})),
            }),
        };
        let denied = tool.execute_result(serde_json::json!({}), &ToolCtx::detached("test"));
        assert!(denied.is_error && denied.output.contains("computer_use_permission_required"));
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        probe.granted.store(true, Ordering::SeqCst);
        let granted = tool.execute_result(serde_json::json!({}), &ToolCtx::detached("test"));
        assert!(!granted.is_error);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(granted.parts.len(), 1, "the wrapper retains screenshot parts");
    }

    #[test]
    #[ignore = "requires the prepared native runtime; only discovers tools, does not control the desktop"]
    fn real_bundled_engine_discovers_tools() {
        let root = std::env::var_os("XIAOBAN_COMPUTER_USE_RUNTIME")
            .expect("set XIAOBAN_COMPUTER_USE_RUNTIME to the prepared runtime directory");
        let driver = spawn_cancellable(Path::new(&root), "xyz.xiaban.desktop-wallpaper", Arc::new(AtomicBool::new(false))).unwrap();
        let tools = driver.tools(None);
        let names: Vec<_> = tools.iter().map(|tool| tool.spec().name.as_str()).collect();
        assert!(names.contains(&"list_apps") && names.contains(&"click"), "{names:?}");
        let state = tools.iter().find(|tool| tool.spec().name == "get_window_state")
            .expect("the native engine must offer window observation");
        let properties = &state.spec().schema["properties"];
        for option in ["include_accessibility_tree", "include_screenshot"] {
            assert_eq!(properties[option]["type"], "boolean", "{option}");
        }
        assert!(names.contains(&"list_windows") && names.contains(&"run_steps"), "{names:?}");
        assert!(!names.contains(&"install_extension") && !names.contains(&"start_recording"));
        #[cfg(target_os = "macos")]
        {
            assert_eq!(driver.permissions().unwrap()["source"]["attribution"], "host");
            let socket = driver.daemon.socket();
            driver.close();
            assert!(!driver.is_connected());
            assert!(std::os::unix::net::UnixStream::connect(socket).is_err());
        }
    }
}
