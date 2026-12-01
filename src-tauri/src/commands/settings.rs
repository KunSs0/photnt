use crate::commands::secrets::{read_secret_internal, DEFAULT_API_KEY_ACCOUNT};
use crate::models::AppSettings;
use crate::upstream::openai_images::{validate_base_url, OpenAiImagesClient, ProbeResult};
use crate::AppState;

#[tauri::command]
pub fn settings_get(state: tauri::State<'_, AppState>) -> Result<AppSettings, String> {
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn settings_save(
    state: tauri::State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    validate_base_url(&settings.base_url)?;
    state
        .storage
        .save_settings(&settings)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn provider_probe(
    state: tauri::State<'_, AppState>,
    base_url: Option<String>,
    model: Option<String>,
    api_key: Option<String>,
) -> Result<ProbeResult, String> {
    let saved = state.storage.get_settings().map_err(|e| e.to_string())?;
    let target_url = base_url
        .filter(|u| !u.trim().is_empty())
        .unwrap_or(saved.base_url);
    let target_model = model
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(saved.model);

    let key = match api_key.filter(|k| !k.trim().is_empty()) {
        Some(k) => k,
        None => read_secret_internal(DEFAULT_API_KEY_ACCOUNT)?
            .ok_or_else(|| "尚未配置 API Key，请先填入密钥后再验证".to_string())?,
    };

    let client =
        OpenAiImagesClient::new(&target_url, key, target_model, 30).map_err(|e| e.to_string())?;
    client.probe().await.map_err(|e| e.to_string())
}
