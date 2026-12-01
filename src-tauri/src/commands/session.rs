use std::fs;
use std::io::Cursor;
use std::sync::Arc;

use image::ImageFormat;
use tauri::{AppHandle, Emitter};

use crate::commands::secrets::{read_secret_internal, DEFAULT_API_KEY_ACCOUNT};
use crate::image_core::{
    align_mask_png, compose_patch, mask_alpha_to_edit_gray, prepare_proxy_png, ComposeOpts,
};
use crate::models::{
    JobDoneEvent, JobErrorEvent, JobProgressEvent, NodeSubmitRequest, Session, TaskNode,
};
use crate::upstream::openai_images::OpenAiImagesClient;
use crate::AppState;

const UPLOAD_PROXY_MAX_SIDE: u32 = 1536;

#[tauri::command]
pub fn session_list(state: tauri::State<'_, AppState>) -> Result<Vec<Session>, String> {
    state.storage.list_sessions().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_create(
    state: tauri::State<'_, AppState>,
    title: Option<String>,
) -> Result<Session, String> {
    state
        .storage
        .create_session(title)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_rename(
    state: tauri::State<'_, AppState>,
    session_id: String,
    title: String,
) -> Result<(), String> {
    state
        .storage
        .rename_session(&session_id, &title)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_delete(state: tauri::State<'_, AppState>, session_id: String) -> Result<(), String> {
    state
        .storage
        .delete_session(&session_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn session_get_nodes(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<Vec<TaskNode>, String> {
    state
        .storage
        .list_session_nodes(&session_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn node_stop(state: tauri::State<'_, AppState>, node_id: String) -> Result<(), String> {
    state.runtime.abort(&node_id);
    state
        .storage
        .mark_node_canceled(&node_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn node_retry(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    node_id: String,
) -> Result<TaskNode, String> {
    let old = state
        .storage
        .get_node(&node_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "要重试的任务节点不存在".to_string())?;

    if old.status != "failed" && old.status != "canceled" {
        return Err("仅支持对失败或已停止的节点发起重试".to_string());
    }

    let mask_png = match old.mask_path {
        Some(ref p) => fs::read(p).ok(),
        None => None,
    };

    let req = NodeSubmitRequest {
        session_id: old.session_id,
        parent_node_id: old.parent_node_id,
        input_asset_ids: old.input_assets.into_iter().map(|a| a.id).collect(),
        prompt: old.prompt,
        mask_png,
        params: old.params,
    };

    node_submit(app, state, req)
}

#[tauri::command]
pub fn node_submit(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    req: NodeSubmitRequest,
) -> Result<TaskNode, String> {
    let prompt = req.prompt.trim().to_string();
    if prompt.is_empty() {
        return Err("提示词不能为空".to_string());
    }

    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;

    // 校验基于已完成节点二次创作时，父节点必须存在且已完成
    let parent_output_path = if let Some(ref pid) = req.parent_node_id {
        let parent = state
            .storage
            .get_node(pid)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "二次创作来源节点不存在".to_string())?;
        let out = parent
            .output
            .ok_or_else(|| "只能基于已完成且有产出的节点发起二次创作".to_string())?;
        Some(out.path)
    } else {
        None
    };

    let node = state
        .storage
        .create_session_node(
            &req.session_id,
            req.parent_node_id.as_deref(),
            &req.input_asset_ids,
            &prompt,
            req.mask_png.as_deref(),
            &req.params,
            "openai-compatible",
            &settings.model,
        )
        .map_err(|e| e.to_string())?;

    let storage = Arc::clone(&state.storage);
    let runtime = Arc::clone(&state.runtime);
    let node_clone = node.clone();
    let mask_bytes = req.mask_png.clone();

    let task = tauri::async_runtime::spawn(async move {
        let session_id = node_clone.session_id.clone();
        let node_id = node_clone.id.clone();

        let _ = app.emit(
            "job://progress",
            JobProgressEvent {
                session_id: session_id.clone(),
                node_id: node_id.clone(),
                stage: "queued".to_string(),
                percent: 10,
            },
        );

        let sem = runtime.semaphore();
        let Ok(_permit) = sem.acquire_owned().await else {
            return;
        };

        let api_key = match read_secret_internal(DEFAULT_API_KEY_ACCOUNT) {
            Ok(Some(k)) => k,
            Ok(None) => {
                let msg = "尚未配置 API Key，请先在「设置 → Provider」中填入密钥".to_string();
                let _ = storage.mark_node_failed(&node_id, "MISSING_API_KEY", &msg);
                let _ = app.emit(
                    "job://error",
                    JobErrorEvent {
                        session_id,
                        node_id: node_id.clone(),
                        code: "MISSING_API_KEY".to_string(),
                        message: msg,
                        retryable: false,
                    },
                );
                runtime.unregister(&node_id);
                return;
            }
            Err(e) => {
                let _ = storage.mark_node_failed(&node_id, "KEYRING_ERROR", &e);
                let _ = app.emit(
                    "job://error",
                    JobErrorEvent {
                        session_id,
                        node_id: node_id.clone(),
                        code: "KEYRING_ERROR".to_string(),
                        message: e,
                        retryable: false,
                    },
                );
                runtime.unregister(&node_id);
                return;
            }
        };

        let _ = app.emit(
            "job://progress",
            JobProgressEvent {
                session_id: session_id.clone(),
                node_id: node_id.clone(),
                stage: "uploading".to_string(),
                percent: 30,
            },
        );

        let mut raw_images: Vec<(String, Vec<u8>)> = Vec::new();
        if let Some(parent_path) = parent_output_path {
            if let Ok(bytes) = fs::read(&parent_path) {
                raw_images.push(("parent_output.png".to_string(), bytes));
            }
        }
        for asset in &node_clone.input_assets {
            if let Ok(bytes) = fs::read(&asset.path) {
                raw_images.push((asset.name.clone(), bytes));
            }
        }

        // 保留原始全分辨率主图用于 paste-back；上传前生成 ≤1536px 代理图并严格对齐蒙版尺寸
        let orig_full_bytes = raw_images.first().map(|(_, b)| b.clone());
        let mut upload_images: Vec<(String, Vec<u8>)> = Vec::with_capacity(raw_images.len());
        let mut first_proxy_dims: Option<(u32, u32)> = None;
        for (idx, (name, bytes)) in raw_images.into_iter().enumerate() {
            match prepare_proxy_png(&bytes, UPLOAD_PROXY_MAX_SIDE) {
                Ok((proxy_bytes, pw, ph)) => {
                    if idx == 0 {
                        first_proxy_dims = Some((pw, ph));
                    }
                    upload_images.push((name, proxy_bytes));
                }
                Err(_) => {
                    upload_images.push((name, bytes));
                }
            }
        }

        let upload_mask = match (&mask_bytes, first_proxy_dims) {
            (Some(raw_mask), Some((pw, ph))) => align_mask_png(raw_mask, pw, ph)
                .ok()
                .or_else(|| Some(raw_mask.clone())),
            (Some(raw_mask), None) => Some(raw_mask.clone()),
            (None, _) => None,
        };

        let client = match OpenAiImagesClient::new(
            &settings.base_url,
            api_key,
            settings.model.clone(),
            settings.timeout_secs,
        ) {
            Ok(c) => c,
            Err(e) => {
                let msg = e.to_string();
                let _ = storage.mark_node_failed(&node_id, e.code(), &msg);
                let _ = app.emit(
                    "job://error",
                    JobErrorEvent {
                        session_id,
                        node_id: node_id.clone(),
                        code: e.code().to_string(),
                        message: msg,
                        retryable: e.retryable(),
                    },
                );
                runtime.unregister(&node_id);
                return;
            }
        };

        let _ = app.emit(
            "job://progress",
            JobProgressEvent {
                session_id: session_id.clone(),
                node_id: node_id.clone(),
                stage: "generating".to_string(),
                percent: 55,
            },
        );

        let api_res = if upload_images.is_empty() {
            client
                .generate_single(&node_clone.prompt, &node_clone.params)
                .await
        } else {
            client
                .edit_single(
                    upload_images,
                    upload_mask,
                    &node_clone.prompt,
                    &node_clone.params,
                )
                .await
        };

        let payload = match api_res {
            Ok(p) => p,
            Err(e) => {
                let msg = e.to_string();
                let _ = storage.mark_node_failed(&node_id, e.code(), &msg);
                let _ = app.emit(
                    "job://error",
                    JobErrorEvent {
                        session_id,
                        node_id: node_id.clone(),
                        code: e.code().to_string(),
                        message: msg,
                        retryable: e.retryable(),
                    },
                );
                runtime.unregister(&node_id);
                return;
            }
        };

        let _ = app.emit(
            "job://progress",
            JobProgressEvent {
                session_id: session_id.clone(),
                node_id: node_id.clone(),
                stage: "compositing".to_string(),
                percent: 85,
            },
        );

        let mut final_bytes = payload.bytes;
        let (mut out_w, mut out_h) = (0_u32, 0_u32);

        if let Ok(gen_img) = image::load_from_memory(&final_bytes) {
            out_w = gen_img.width();
            out_h = gen_img.height();

            if node_clone.params.paste_back {
                if let (Some(orig_raw), Some(mask_raw)) = (orig_full_bytes, mask_bytes) {
                    if let (Ok(orig_img), Ok(mask_img)) = (
                        image::load_from_memory(&orig_raw),
                        image::load_from_memory(&mask_raw),
                    ) {
                        let edit_mask_gray = mask_alpha_to_edit_gray(&mask_img.to_rgba8());
                        if let Ok(composed) = compose_patch(
                            &orig_img.to_rgba8(),
                            &gen_img.to_rgba8(),
                            &edit_mask_gray,
                            &ComposeOpts {
                                feather_px: node_clone.params.feather_px,
                                ..ComposeOpts::default()
                            },
                        ) {
                            let mut buf = Cursor::new(Vec::new());
                            if composed.image.write_to(&mut buf, ImageFormat::Png).is_ok() {
                                out_w = composed.image.width();
                                out_h = composed.image.height();
                                final_bytes = buf.into_inner();
                            }
                        }
                    }
                }
            }
        }

        match storage.complete_node_with_output(
            &node_id,
            &final_bytes,
            "png",
            out_w,
            out_h,
            payload.latency_ms,
            payload.cost_usd,
        ) {
            Ok(done_node) => {
                let _ = app.emit(
                    "job://done",
                    JobDoneEvent {
                        session_id,
                        node: done_node,
                    },
                );
            }
            Err(e) => {
                let msg = e.to_string();
                let _ = storage.mark_node_failed(&node_id, "STORAGE_ERROR", &msg);
                let _ = app.emit(
                    "job://error",
                    JobErrorEvent {
                        session_id,
                        node_id: node_id.clone(),
                        code: "STORAGE_ERROR".to_string(),
                        message: msg,
                        retryable: false,
                    },
                );
            }
        }

        runtime.unregister(&node_id);
    });

    state.runtime.register_handle(node.id.clone(), task);

    Ok(node)
}
