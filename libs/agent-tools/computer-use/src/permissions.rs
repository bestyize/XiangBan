//! Decode the permission status reported by the active CUA Driver runtime.
use agent_kernel::ToolResult;
use serde_json::{json, Value};

pub fn snapshot(result: &ToolResult) -> Result<Value, String> {
    if result.is_error {
        return Err(result.output.clone());
    }
    let state = result.structured_content.as_ref().ok_or("CUA Driver 没有返回结构化权限状态")?;
    let accessibility = state["accessibility"].as_bool().ok_or("CUA Driver 没有返回辅助功能状态")?;
    let screen = state["screen_recording"].as_bool().ok_or("CUA Driver 没有返回屏幕录制状态")?;
    let missing = [
        (!accessibility).then_some("accessibility"),
        (!screen).then_some("screenRecording"),
    ];
    Ok(json!({
        "accessibilityTrusted": accessibility,
        "screenCaptureGranted": screen,
        "allGranted": accessibility && screen,
        "missingPermissions": missing.into_iter().flatten().collect::<Vec<_>>(),
        "source": state["source"],
    }))
}

#[cfg(target_os = "macos")]
pub(crate) fn check(result: &ToolResult) -> Result<(), String> {
    if snapshot(result)?["allGranted"] == true { return Ok(()); }
    Err("computer_use_permission_required：小伴需要 macOS 辅助功能和屏幕录制授权。请使用 request_accessibility_permission 打开系统设置，授权后复查。".into())
}

#[cfg(any(target_os = "macos", test))]
fn permission_service(permission: &str) -> Result<(&'static str, &'static str), String> {
    match permission {
        "accessibility" => Ok(("Accessibility", "Privacy_Accessibility")),
        "screenRecording" => Ok(("ScreenCapture", "Privacy_ScreenCapture")),
        _ => Err("只允许选择 accessibility 或 screenRecording 权限".into()),
    }
}

#[cfg(target_os = "macos")]
pub fn open_settings(permission: &str) -> Result<(), String> {
    let (_, pane) = permission_service(permission)?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg(format!("x-apple.systempreferences:com.apple.preference.security?{pane}"))
        .status().map_err(|e| format!("无法打开系统权限设置：{e}"))?;
    if status.success() { Ok(()) } else { Err("无法打开设置，请从系统设置的隐私与安全性打开对应权限。".into()) }
}

/// The host calls this only after its existing per-call user confirmation.
#[cfg(target_os = "macos")]
pub fn reset_missing_host_permission(bundle_id: &str, permission: &str, state: &Value) -> Result<bool, String> {
    let (service, _) = permission_service(permission)?;
    if state["source"]["responsible_bundle_id"].as_str() != Some(bundle_id) {
        return Err("当前驱动的系统授权归属与小伴不一致。请从已签名的小伴应用重新打开权限修复。".into());
    }
    let missing = state["missingPermissions"].as_array().ok_or("缺少可信的权限检查结果")?;
    if !missing.iter().any(|value| value.as_str() == Some(permission)) { return Ok(false); }
    let output = std::process::Command::new("/usr/bin/tccutil")
        .args(["reset", service, bundle_id]).output().map_err(|e| format!("无法运行权限修复：{e}"))?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(format!("无法重置小伴的所选权限：{}", error.trim()));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_both_explicit_permissions_and_retains_host_attribution() {
        let mut result = ToolResult::ok("");
        result.structured_content = Some(json!({
            "accessibility": false,
            "screen_recording": true,
            "source": {"attribution":"host"},
        }));
        let state = snapshot(&result).unwrap();
        assert_eq!(state["missingPermissions"], json!(["accessibility"]));
        assert_eq!(state["allGranted"], false);
        assert_eq!(state["source"]["attribution"], "host");
        result.structured_content = Some(json!({"accessibility": true}));
        assert!(snapshot(&result).is_err());
    }

    #[test]
    fn reset_targets_only_one_known_permission() {
        assert!(permission_service("All").is_err());
        assert!(permission_service("Accessibility; reset All").is_err());
        assert_eq!(permission_service("screenRecording").unwrap().0, "ScreenCapture");
    }
}
