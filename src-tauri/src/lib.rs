pub mod commands;
pub mod image_core;
pub mod models;
pub mod runtime;
pub mod storage;
pub mod upstream;

use std::sync::Arc;

use tauri::Manager;

use crate::runtime::JobRuntime;
use crate::storage::Storage;

pub struct AppState {
    pub storage: Arc<Storage>,
    pub runtime: Arc<JobRuntime>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
            let storage =
                Storage::open(data_dir).map_err(|e| format!("初始化 SQLite 存储失败: {e}"))?;
            app.manage(AppState {
                storage: Arc::new(storage),
                runtime: Arc::new(JobRuntime::default()),
            });
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::auth::auth_public_settings,
            commands::auth::auth_current_user,
            commands::auth::auth_register,
            commands::auth::auth_login,
            commands::auth::auth_login_2fa,
            commands::auth::auth_provision_key,
            commands::auth::sub_service_models,
            commands::auth::sub_service_status,
            commands::auth::auth_logout,
            commands::settings::settings_get,
            commands::settings::settings_save,
            commands::settings::provider_probe,
            commands::secrets::secret_set,
            commands::secrets::secret_has,
            commands::library::asset_import,
            commands::library::asset_import_folder,
            commands::library::asset_save_node_output,
            commands::library::asset_list,
            commands::session::retouch_skills_list,
            commands::session::session_list,
            commands::session::session_create,
            commands::session::session_rename,
            commands::session::session_delete,
            commands::session::session_get_nodes,
            commands::session::node_submit,
            commands::session::node_stop,
            commands::session::node_retry,
            commands::batch::preset_list,
            commands::batch::preset_save,
            commands::batch::preset_delete,
            commands::batch::queue_list,
            commands::batch::batch_list,
            commands::batch::batch_get_units,
            commands::batch::batch_create,
            commands::batch::batch_start,
            commands::batch::batch_pause,
            commands::batch::batch_retry_failed,
            commands::batch::batch_delete,
            commands::batch::batch_export,
            commands::export::export_image,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Photnt");
}
