//! Host the signed CUA daemon as a child of the permission-owning application.
use agent_kernel::process_tree::ChildTree;
use std::{
    fs,
    os::unix::{fs::DirBuilderExt, net::UnixStream, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

pub(crate) struct EmbeddedDaemon {
    child: Mutex<Option<ChildTree>>,
    directory: PathBuf,
}

impl EmbeddedDaemon {
    pub(crate) fn start(
        executable: &Path,
        state: &str,
        bundle_id: &str,
        cancel: &AtomicBool,
    ) -> Result<Self, String> {
        let version = Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .map_err(|e| format!("无法检测 macOS 版本：{e}"))?;
        if String::from_utf8_lossy(&version.stdout)
            .trim()
            .split('.')
            .next()
            .and_then(|part| part.parse::<u32>().ok())
            .is_none_or(|major| major < 14)
        {
            return Err("CUA Driver 需要 macOS 14 或更新版本。".into());
        }

        // Keep the socket path short enough for sockaddr_un, even with a long data directory.
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let directory = PathBuf::from(format!(
            "/tmp/xb-cua-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::DirBuilder::new().mode(0o700).create(&directory).map_err(|e| e.to_string())?;
        let daemon = Self { child: Mutex::new(None), directory };
        let mut command = Command::new(executable);
        command
            .args(["serve", "--embedded", "--host-bundle-id", bundle_id, "--socket"])
            .arg(daemon.socket())
            .arg("--pid-file")
            .arg(daemon.directory.join("driver.pid"))
            .env("CUA_DRIVER_RS_HOME", state)
            .env("CUA_DRIVER_RS_TELEMETRY_ENABLED", "0")
            .env("CUA_DRIVER_RS_UPDATE_CHECK", "0")
            .env("CUA_DRIVER_PARENT_LIVENESS_STDIN", "1")
            .env_remove("CUA_DRIVER_RS_MCP_HTTP_PORT")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0);
        *daemon.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(ChildTree::spawn(&mut command)?);
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline && !cancel.load(Ordering::Acquire) {
            if !daemon.is_running() { return Err("CUA Driver 宿主进程在启动时退出".into()); }
            if UnixStream::connect(daemon.socket()).is_ok() { return Ok(daemon); }
            std::thread::sleep(Duration::from_millis(25));
        }
        Err(if cancel.load(Ordering::Acquire) { "电脑控制已取消" } else { "CUA Driver 本机连接启动超时" }.into())
    }

    pub(crate) fn socket(&self) -> PathBuf { self.directory.join("driver.sock") }

    pub(crate) fn is_running(&self) -> bool {
        self.child.lock().unwrap_or_else(|e| e.into_inner())
            .as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }

    pub(crate) fn close(&self) {
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            // EOF lets the embedded daemon release its sessions before the process-tree fallback.
            drop(child.stdin.take());
            let deadline = Instant::now() + Duration::from_millis(500);
            while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

impl Drop for EmbeddedDaemon {
    fn drop(&mut self) {
        self.close();
        let _ = fs::remove_dir_all(&self.directory);
    }
}
