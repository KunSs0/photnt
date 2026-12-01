use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use crate::models::Asset;
use crate::AppState;

#[tauri::command]
pub async fn asset_import(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<Asset>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let mut imported = Vec::with_capacity(paths.len());
        for p in paths {
            let asset = storage
                .import_asset(&PathBuf::from(p))
                .map_err(|e| e.to_string())?;
            imported.push(asset);
        }
        Ok(imported)
    })
    .await
    .map_err(|e| format!("后台导入任务中断: {e}"))?
}

#[tauri::command]
pub async fn asset_import_folder(
    state: tauri::State<'_, AppState>,
    folder_path: String,
) -> Result<Vec<Asset>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let dir = PathBuf::from(&folder_path);
        let entries = fs::read_dir(&dir).map_err(|e| format!("读取文件夹失败: {e}"))?;
        let mut image_paths = Vec::new();

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let is_image = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| {
                    matches!(
                        e.to_ascii_lowercase().as_str(),
                        "png" | "jpg" | "jpeg" | "webp"
                    )
                })
                .unwrap_or(false);
            if is_image {
                image_paths.push(path);
            }
        }
        image_paths.sort();

        let mut imported = Vec::with_capacity(image_paths.len());
        for path in image_paths {
            if let Ok(asset) = storage.import_asset(&path) {
                imported.push(asset);
            }
        }
        Ok(imported)
    })
    .await
    .map_err(|e| format!("后台导入文件夹任务中断: {e}"))?
}

#[tauri::command]
pub async fn asset_save_node_output(
    state: tauri::State<'_, AppState>,
    node_id: String,
    custom_name: Option<String>,
) -> Result<Asset, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let node = storage
            .get_node(&node_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "任务节点不存在".to_string())?;
        let output = node
            .output
            .ok_or_else(|| "该节点尚未产出成品图".to_string())?;
        let fallback_name = format!("node_{}_output.png", node.seq);
        let name = custom_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&fallback_name);
        storage
            .import_asset_with_name(&PathBuf::from(&output.path), Some(name))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("入库任务中断: {e}"))?
}

#[tauri::command]
pub fn asset_list(state: tauri::State<'_, AppState>) -> Result<Vec<Asset>, String> {
    state.storage.list_assets().map_err(|e| e.to_string())
}
