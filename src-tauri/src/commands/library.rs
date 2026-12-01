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
pub fn asset_list(state: tauri::State<'_, AppState>) -> Result<Vec<Asset>, String> {
    state.storage.list_assets().map_err(|e| e.to_string())
}
