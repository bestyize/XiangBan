use super::{handlers::*, middleware::require_admin, wallpaper_handlers::*};
use crate::{api::state::AppState, web::{require_site, Site}};
use axum::{
    http::{header, HeaderValue},
    middleware::{from_fn_with_state, map_response},
    response::Response,
    routing::{get, patch, post, put},
    Router,
};

/// Admin responses carry session state and key metadata, so no browser or proxy may keep a copy.
async fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Mounted under `/api/v1/admin`. Everything except login sits behind `require_admin`, so a route
/// added to the protected group is private by default.
pub fn admin_router(state: AppState) -> Router<AppState> {
    let manager = Router::new()
        .route("/analytics/overview", get(crate::analytics::overview))
        .route("/analytics/site/{site}", get(crate::analytics::site))
        .route("/analytics/exclude-ip", post(crate::analytics::exclude_ip))
        .route("/analytics/exclude-ip/{ip_prefix}", axum::routing::delete(crate::analytics::delete_excluded_ip))
        .route("/android/features", get(crate::android_features::get).put(crate::android_features::save))
        .route("/ai/providers", get(crate::ai_providers::admin_get).put(crate::ai_providers::admin_save))
        .route("/desktop/packages", post(crate::app_packages::upload).layer(axum::extract::DefaultBodyLimit::max(513 * 1024 * 1024)))
        .route("/desktop/releases", get(crate::app_packages::list))
        .route("/desktop/releases/{version}", put(crate::app_packages::save).delete(crate::app_packages::remove))
        .route("/desktop/announcements/{id}", put(crate::desktop::save_announcement))
        .route("/desktop", get(crate::desktop::admin_get).put(crate::desktop::admin_save).patch(crate::desktop::admin_save_site))
        .route_layer(from_fn_with_state(state.clone(), require_admin))
        .route_layer(from_fn_with_state(Site::Manager, require_site));

    let wallpaper = Router::new()
        .route("/providers", get(list_providers))
        .route("/providers/{provider}/keys", post(add_key))
        .route("/providers/{provider}/keys/{id}", patch(update_key).delete(delete_key))
        .route("/providers/{provider}/settings", put(set_provider_settings))
        .route("/proxies", get(list_proxies).post(add_proxy))
        .route("/proxies/settings", put(set_proxy_settings))
        .route("/proxies/{id}", patch(update_proxy).delete(delete_proxy))
        .route("/proxies/{id}/test", post(test_proxy))
        .route("/cache", get(get_cache).delete(clear_cache))
        .route("/cache/settings", put(set_cache_settings))
        // 采集工作台
        .route("/collector/search", get(collector_search))
        .route("/collector/import", post(collector_import))
        .route("/collector/check-status", post(collector_check_status))
        // 图库管理与自定义上架
        .route("/wallpapers", get(admin_list_wallpapers))
        .route("/wallpapers/custom", post(admin_create_custom_wallpaper))
        .route("/wallpapers/upload", post(admin_upload_file).layer(axum::extract::DefaultBodyLimit::max(257 * 1024 * 1024)))
        .route("/wallpapers/{id}", put(admin_update_wallpaper).delete(admin_delete_wallpaper))
        .route("/wallpapers/{id}/status", put(admin_update_wallpaper_status))
        .route_layer(from_fn_with_state(state.clone(), require_admin))
        .route_layer(from_fn_with_state(Site::Wallpaper, require_site));

    Router::new()
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/account", put(update_account))
        .route_layer(from_fn_with_state(state, require_admin))
        .route("/auth/login", post(login))
        .merge(manager)
        .merge(wallpaper)
        .layer(map_response(no_store))
}
