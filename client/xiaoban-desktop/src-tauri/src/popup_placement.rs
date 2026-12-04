//! Shared placement for native windows, not per-display desktop layers.
//! Use AppKit global points on macOS and physical pixels on other platforms.
mod geometry;
use geometry::display_for_frame;
pub(crate) use geometry::{place, Display, Rect};
use tauri::{AppHandle, Manager, WebviewWindow};

pub(crate) fn displays(app: &AppHandle) -> Result<Vec<Display>, String> {
    #[cfg(target_os = "macos")]
    return crate::macos::popup_displays(app);
    #[cfg(not(target_os = "macos"))]
    {
        let primary = app.primary_monitor().ok().flatten();
        let mut monitors = app.available_monitors().map_err(|e| e.to_string())?;
        monitors.sort_by_key(|m| {
            !primary
                .as_ref()
                .is_some_and(|p| p.position() == m.position() && p.size() == m.size())
        });
        Ok(monitors
            .into_iter()
            .filter_map(|m| {
                let p = m.position();
                let s = m.size();
                let a = m.work_area();
                (a.size.width > 0 && a.size.height > 0).then(|| Display {
                    bounds: Rect::new(p.x.into(), p.y.into(), s.width.into(), s.height.into()),
                    area: Rect::new(
                        a.position.x.into(),
                        a.position.y.into(),
                        a.size.width.into(),
                        a.size.height.into(),
                    ),
                    scale: m.scale_factor(),
                })
            })
            .collect())
    }
}

pub(crate) fn frame(window: &WebviewWindow) -> Result<Rect, String> {
    #[cfg(target_os = "macos")]
    {
        let (x, y, w, h) = crate::macos::interactive_frame(window)?;
        Ok(Rect::new(x, y, w, h))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let p = window.outer_position().map_err(|e| e.to_string())?;
        let s = window.outer_size().map_err(|e| e.to_string())?;
        Ok(Rect::new(
            p.x.into(),
            p.y.into(),
            s.width.into(),
            s.height.into(),
        ))
    }
}

pub(crate) fn point_display(app: &AppHandle, x: f64, y: f64) -> Option<Display> {
    displays(app)
        .ok()?
        .into_iter()
        .find(|d| d.bounds.contains_point(x, y))
}

pub(crate) fn target(app: &AppHandle, source: Option<&WebviewWindow>) -> Option<Display> {
    let screens = displays(app).ok()?;
    let for_window = |w: &WebviewWindow| frame(w).ok().and_then(|f| display_for_frame(&screens, f));
    if let Some(screen) = source.and_then(for_window) {
        return Some(screen);
    }
    #[cfg(target_os = "macos")]
    let pointer = crate::macos::widget_cursor(app).ok();
    #[cfg(not(target_os = "macos"))]
    let pointer = app.cursor_position().ok().map(|p| (p.x, p.y));
    pointer
        .and_then(|(x, y)| {
            screens
                .iter()
                .copied()
                .find(|d| d.bounds.contains_point(x, y))
        })
        .or_else(|| {
            app.get_webview_window("control")
                .as_ref()
                .and_then(for_window)
        })
        .or_else(|| screens.first().copied())
}

pub(crate) fn is_special(window: &WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false)
}

pub(crate) fn place_window(
    window: &WebviewWindow,
    display: Option<Display>,
    saved: Option<Rect>,
    size: Option<(f64, f64)>,
    minimum: (f64, f64),
) -> Result<(), String> {
    let Some(display) = display else {
        return Ok(());
    };
    if is_special(window) {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    return crate::macos::place_popup(window, display, saved, size, minimum);
    #[cfg(not(target_os = "macos"))]
    {
        use tauri::{LogicalSize, PhysicalPosition, PhysicalSize};
        let current = frame(window)?;
        let scale = display.scale;
        // Enter the destination monitor before changing size, so DPI notifications
        // cannot reinterpret a physical size using the previous monitor.
        if !display
            .bounds
            .contains_point(current.x + current.w / 2., current.y + current.h / 2.)
        {
            let seed = place(current, None, display);
            window
                .set_position(PhysicalPosition::new(
                    seed.x.round() as i32,
                    seed.y.round() as i32,
                ))
                .map_err(|e| e.to_string())?;
        }
        let live = frame(window)?;
        let inner = window.inner_size().map_err(|e| e.to_string())?;
        let current_scale = window.scale_factor().unwrap_or(scale);
        let chrome = (
            (live.w - f64::from(inner.width)).max(0.) * scale / current_scale,
            (live.h - f64::from(inner.height)).max(0.) * scale / current_scale,
        );
        let available = (
            (display.area.w - chrome.0).max(1.),
            (display.area.h - chrome.1).max(1.),
        );
        let min = (
            (minimum.0 * scale).min(available.0),
            (minimum.1 * scale).min(available.1),
        );
        if minimum.0 > 0. || minimum.1 > 0. {
            window
                .set_min_size(Some(LogicalSize::new(min.0 / scale, min.1 / scale)))
                .map_err(|e| e.to_string())?;
        }
        let size = size.unwrap_or((
            f64::from(inner.width) / current_scale,
            f64::from(inner.height) / current_scale,
        ));
        let base = Rect::new(
            live.x,
            live.y,
            size.0 * scale + chrome.0,
            size.1 * scale + chrome.1,
        );
        let fitted = place(base, saved, display);
        let w = (fitted.w - chrome.0).max(min.0).clamp(1., available.0);
        let h = (fitted.h - chrome.1).max(min.1).clamp(1., available.1);
        let fitted = Rect::new(fitted.x, fitted.y, w + chrome.0, h + chrome.1).fit(display.area);
        if w.round() as u32 != inner.width || h.round() as u32 != inner.height {
            window
                .set_size(PhysicalSize::new(w.round() as u32, h.round() as u32))
                .map_err(|e| e.to_string())?;
        }
        window
            .set_position(PhysicalPosition::new(
                fitted.x.round() as i32,
                fitted.y.round() as i32,
            ))
            .map_err(|e| e.to_string())
    }
}

pub(crate) fn reopen(
    window: &WebviewWindow,
    display: Option<Display>,
    minimum: (f64, f64),
) -> Result<(), String> {
    window.unminimize().map_err(|e| e.to_string())?;
    place_window(window, display, frame(window).ok(), None, minimum)?;
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|e| e.to_string())
}

pub(crate) fn recover(app: &AppHandle) {
    crate::proactivity::reposition_visible_greeting(app);
    let Ok(screens) = displays(app) else { return };
    for window in app.webview_windows().into_values().filter(|w| {
        let l = w.label();
        matches!(
            l,
            "control" | "media-preview" | "games" | "care" | "widgetmenu"
        ) || crate::configuration_window::kind(l).is_some()
            || crate::design_window::project_id(l).is_some()
            || l.starts_with(crate::community_work::WINDOW_PREFIX)
            || l.starts_with("app-runtime-")
            || l.starts_with("baidu-auth-")
    }) {
        if !window.is_visible().unwrap_or(false) || is_special(&window) {
            continue;
        }
        let Ok(old) = frame(&window) else { continue };
        let Some(display) = display_for_frame(&screens, old).or_else(|| screens.first().copied())
        else {
            continue;
        };
        let fitted = old.fit(display.area);
        if fitted != old {
            let minimum = match window.label() {
                "control" => (960., 600.),
                "media-preview" => (320., 240.),
                l if l.starts_with(crate::community_work::WINDOW_PREFIX) => (340., 320.),
                l if l.starts_with("app-runtime-") => (320., 240.),
                l if l.starts_with("baidu-auth-") => (360., 480.),
                l if crate::design_window::project_id(l).is_some() => (640., 480.),
                l => match crate::configuration_window::kind(l) {
                    Some("settings") => (560., 360.),
                    Some("pet") => (580., 360.),
                    Some("community") => (540., 360.),
                    Some("store" | "proactivity") => (420., 360.),
                    Some("model") if crate::configuration_window::is_gateway(l) => (360., 360.),
                    Some(_) => (640., 360.),
                    None => (0., 0.),
                },
            };
            let _ = place_window(&window, Some(display), Some(fitted), None, minimum);
        }
    }
}
