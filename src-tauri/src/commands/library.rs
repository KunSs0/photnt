use std::fs;
use std::path::PathBuf;

use crate::models::Asset;
use crate::AppState;

#[tauri::command]
pub fn asset_import(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<Asset>, String> {
    let mut imported = Vec::with_capacity(paths.len());
    for p in paths {
        let asset = state
            .storage
            .import_asset(&PathBuf::from(p))
            .map_err(|e| e.to_string())?;
        imported.push(asset);
    }
    Ok(imported)
}

#[tauri::command]
pub fn asset_import_folder(
    state: tauri::State<'_, AppState>,
    folder_path: String,
) -> Result<Vec<Asset>, String> {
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
        if let Ok(asset) = state.storage.import_asset(&path) {
            imported.push(asset);
        }
    }
    Ok(imported)
}

#[tauri::command]
pub fn asset_list(state: tauri::State<'_, AppState>) -> Result<Vec<Asset>, String> {
    state.storage.list_assets().map_err(|e| e.to_string())
}
