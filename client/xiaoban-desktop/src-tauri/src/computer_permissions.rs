//! The signed desktop app owns permissions for its embedded CUA Driver.
use serde_json::{json, Value};
use std::sync::{atomic::AtomicBool, Arc};

fn driver(app: &tauri::AppHandle) -> Result<Arc<agent_computer_use_tools::Driver>, String> {
    if !crate::ai_config::current(app)?.open_computer_use {
        return Err("请先在输入框的「+ → 工具 → 操作电脑」中启用电脑控制。".into());
    }
    crate::chat::computer_use_driver(app, &Arc::new(AtomicBool::new(false))).map_err(|e| e.to_string())
}

pub fn diagnose(app: &tauri::AppHandle) -> Result<Value, String> {
    let enabled = crate::ai_config::current(app)?.open_computer_use;
    let engine = driver(app).and_then(|driver| {
        #[cfg(target_os = "macos")]
        let permissions = driver.permissions()?;
        #[cfg(not(target_os = "macos"))]
        let permissions = Value::Null;
        Ok(json!({
            "runtimeVersion": agent_computer_use_tools::RUNTIME_VERSION,
            "available": driver.is_connected(),
            "permissions": permissions,
        }))
    });
    Ok(json!({
        "enabled": enabled,
        "engine": engine.unwrap_or_else(|error| json!({"error": error, "available": false})),
        "host": {"bundleId": app.config().identifier},
        "nextStep": if enabled {
            "macOS 缺权限时打开系统设置为小伴授权，再复查。若系统要求重新启动小伴，重启后再试。Windows 需处于已登录的桌面会话。"
        } else { "先启用操作电脑，再重新发起任务。" },
    }))
}

pub fn request(app: &tauri::AppHandle) -> Result<Value, String> {
    if !crate::ai_config::current(app)?.open_computer_use {
        return Err("请先启用电脑控制。".into());
    }
    #[cfg(target_os = "macos")]
    {
        let accessibility = unsafe { AXIsProcessTrusted() };
        let screen_recording = crate::assistant_capture::macos_permission_status();
        let Some(permission) = next_macos_permission(accessibility, screen_recording) else {
            return Ok(json!({"settingsOpened": false, "message": "小伴已获得辅助功能和屏幕录制权限。"}));
        };
        if permission == "accessibility" {
            // The system prompt registers the app with Accessibility. The Settings link
            // takes the user straight to that pane even if macOS suppresses a repeat prompt.
            crate::macos::on_main(app, |_| {
                use objc2_core_foundation::{CFBoolean, CFDictionary};
                let options = CFDictionary::from_slices(
                    &[unsafe { kAXTrustedCheckOptionPrompt }],
                    &[CFBoolean::new(true)],
                );
                unsafe { AXIsProcessTrustedWithOptions(&*options as *const _ as *const std::ffi::c_void); }
                Ok(())
            })?;
        }
        agent_computer_use_tools::permissions::open_settings(permission)?;
        let name = if permission == "accessibility" {
            "辅助功能"
        } else {
            app.run_on_main_thread(crate::assistant_capture::request_macos_permission)
                .map_err(|error| error.to_string())?;
            "屏幕与系统音频录制"
        };
        Ok(json!({
            "permission": permission,
            "settingsOpened": true,
            "message": format!("已打开「{name}」。请打开「小伴」的权限开关。"),
        }))
    }
    #[cfg(not(target_os = "macos"))]
    { Ok(json!({"settingsOpened": false, "message": "电脑控制使用当前桌面会话的权限。"})) }
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn AXIsProcessTrustedWithOptions(options: *const std::ffi::c_void) -> bool;
    static kAXTrustedCheckOptionPrompt: &'static objc2_core_foundation::CFString;
}

#[cfg(any(target_os = "macos", test))]
fn next_macos_permission(accessibility: bool, screen_recording: bool) -> Option<&'static str> {
    if !accessibility { Some("accessibility") }
    else if !screen_recording { Some("screenRecording") }
    else { None }
}

#[cfg(target_os = "macos")]
pub fn guide_on_enable(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = request(&app) {
            eprintln!("无法打开电脑控制的系统授权页：{error}");
        }
    });
}

pub fn repair(app: &tauri::AppHandle, permission: &str) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        let state = driver(app)?.permissions()?;
        let bundle_id = &app.config().identifier;
        let reset = agent_computer_use_tools::permissions::reset_missing_host_permission(bundle_id, permission, &state)?;
        if !reset {
            return Ok(json!({"reset": false, "message": "小伴已具有所选权限。"}));
        }
        crate::chat::close_computer_use(app);
        agent_computer_use_tools::permissions::open_settings(permission)?;
        Ok(json!({"reset": true, "permission": permission, "bundleId": bundle_id,
            "message": "已清除小伴所选权限的记录。请在系统设置重新授权，再复查权限。"}))
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = (app, permission); Err("此定向权限修复仅适用于 macOS。".into()) }
}

#[cfg(test)]
mod tests {
    use super::next_macos_permission;

    #[test]
    fn guides_only_the_next_missing_permission() {
        assert_eq!(next_macos_permission(false, false), Some("accessibility"));
        assert_eq!(next_macos_permission(false, true), Some("accessibility"));
        assert_eq!(next_macos_permission(true, false), Some("screenRecording"));
        assert_eq!(next_macos_permission(true, true), None);
    }
}
