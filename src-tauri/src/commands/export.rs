use std::path::PathBuf;

use serde::Deserialize;

use crate::image_core;
use crate::AppState;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub node_id: String,
    pub dest_path: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fit_mode: Option<String>,
    pub format: Option<String>,
    pub quality: Option<u8>,
}

#[tauri::command]
pub fn export_image(
    state: tauri::State<'_, AppState>,
    req: ExportRequest,
) -> Result<String, String> {
    let node = state
        .storage
        .get_node(&req.node_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "任务节点不存在".to_string())?;

    let output = node
        .output
        .ok_or_else(|| "该节点尚未产出成品图".to_string())?;

    let saved = image_core::export_with_spec(
        &PathBuf::from(&output.path),
        &PathBuf::from(&req.dest_path),
        req.width,
        req.height,
        req.fit_mode.as_deref().unwrap_or("cover"),
        req.format.as_deref().unwrap_or("png"),
        req.quality.unwrap_or(92),
    )
    .map_err(|e| format!("规格化导出失败: {e}"))?;

    Ok(saved.to_string_lossy().to_string())
}
