use crate::commands::auth::recover_service_key_after_401;
use crate::commands::secrets::{read_secret_internal, DEFAULT_API_KEY_ACCOUNT};
use crate::models::AppSettings;
use crate::upstream::openai_images::{OpenAiImagesClient, ProbeResult};
use crate::AppState;

#[tauri::command]
pub fn settings_get(state: tauri::State<'_, AppState>) -> Result<AppSettings, String> {
    let mut settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    // 敏感服务端地址不回传给前端界面
    settings.auth_base_url.clear();
    settings.base_url.clear();
    Ok(settings)
}

#[tauri::command]
pub fn settings_save(
    state: tauri::State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    let mut current = state.storage.get_settings().map_err(|e| e.to_string())?;
    current.model = settings.model.trim().to_string();
    if current.model.is_empty() {
        current.model = "gpt-image-1".to_string();
    }
    current.timeout_secs = settings.timeout_secs.clamp(30, 1800);
    current.export_preset = settings.export_preset;
    state
        .storage
        .save_settings(&current)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn provider_probe(
    state: tauri::State<'_, AppState>,
    model: Option<String>,
) -> Result<ProbeResult, String> {
    let svc_status = state.runtime.get_service_status();
    if !svc_status.available {
        return Err(svc_status
            .message
            .unwrap_or_else(|| "服务暂不可用，请联系管理员".to_string()));
    }

    let saved = state.storage.get_settings().map_err(|e| e.to_string())?;
    let target_model = model
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(saved.model);

    let key = match read_secret_internal(DEFAULT_API_KEY_ACCOUNT)? {
        Some(k) => k,
        None => recover_service_key_after_401(&state.storage, &state.runtime).await?,
    };

    let client = OpenAiImagesClient::new(&saved.base_url, key, target_model.clone(), 30)
        .map_err(|e| e.to_string())?;
    match client.probe().await {
        Ok(res) => Ok(res),
        Err(ref err) if err.is_auth_error() => {
            let new_key = recover_service_key_after_401(&state.storage, &state.runtime).await?;
            let latest = state.storage.get_settings().map_err(|e| e.to_string())?;
            let retry_client = OpenAiImagesClient::new(&latest.base_url, new_key, target_model, 30)
                .map_err(|e| e.to_string())?;
            retry_client.probe().await.map_err(|e| e.to_string())
        }
        Err(e) => Err(e.to_string()),
    }
}
