use crate::{api::AppState, error::AppError};
use axum::{extract::State, Json};
use serde::{Deserialize, Serialize};

const APK_EXPORT: &str = "android.features.offline_apk_export";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AndroidFeatures {
    offline_apk_export: bool,
}

pub async fn get(State(state): State<AppState>) -> Result<Json<AndroidFeatures>, AppError> {
    let value = state.admin.store()?.get_setting(APK_EXPORT).await?;
    Ok(Json(AndroidFeatures {
        offline_apk_export: value.as_deref() == Some("true"),
    }))
}

pub async fn save(
    State(state): State<AppState>,
    Json(features): Json<AndroidFeatures>,
) -> Result<Json<AndroidFeatures>, AppError> {
    state
        .admin
        .store()?
        .set_setting(APK_EXPORT, if features.offline_apk_export { "true" } else { "false" })
        .await?;
    Ok(Json(features))
}
