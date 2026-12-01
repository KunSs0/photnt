use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::commands::auth::recover_service_key_after_401;
use crate::commands::secrets::{read_secret_internal, DEFAULT_API_KEY_ACCOUNT};
use crate::image_core::{self, prepare_proxy_png};
use crate::models::{
    BatchCreateRequest, BatchCreatedResponse, BatchEventPayload, BatchExportResult,
    BatchSpecTarget, BatchSummary, BatchUnit, Preset, QueueJobItem,
};
use crate::storage::batch_repo::estimate_unit_cost_usd;
use crate::upstream::openai_images::{build_effective_prompt, OpenAiImagesClient};
use crate::AppState;

const BATCH_PROXY_MAX_SIDE: u32 = 1536;

fn batch_runtime_key(batch_id: &str) -> String {
    format!("batch:{batch_id}")
}

fn sanitize_seg(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        if matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || ch.is_whitespace()
        {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        "photnt".to_string()
    } else {
        trimmed.chars().take(36).collect()
    }
}

#[tauri::command]
pub fn preset_list(state: tauri::State<'_, AppState>) -> Result<Vec<Preset>, String> {
    state.storage.list_presets().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preset_save(
    state: tauri::State<'_, AppState>,
    id: Option<String>,
    name: String,
    kind: String,
    spec_json: String,
) -> Result<Preset, String> {
    state
        .storage
        .save_preset(id, name, kind, spec_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preset_delete(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    state.storage.delete_preset(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn queue_list(
    state: tauri::State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<QueueJobItem>, String> {
    state
        .storage
        .list_queue_jobs(limit.unwrap_or(200))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_list(state: tauri::State<'_, AppState>) -> Result<Vec<BatchSummary>, String> {
    state.storage.list_batches().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_get_units(
    state: tauri::State<'_, AppState>,
    batch_id: String,
) -> Result<Vec<BatchUnit>, String> {
    state
        .storage
        .list_batch_units(&batch_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_create(
    state: tauri::State<'_, AppState>,
    req: BatchCreateRequest,
) -> Result<BatchCreatedResponse, String> {
    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    state
        .storage
        .create_batch(&req, "openai-compatible", &settings.model)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_delete(state: tauri::State<'_, AppState>, batch_id: String) -> Result<(), String> {
    state.runtime.abort(&batch_runtime_key(&batch_id));
    state
        .storage
        .delete_batch(&batch_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn batch_pause(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    batch_id: String,
) -> Result<BatchSummary, String> {
    state.runtime.abort(&batch_runtime_key(&batch_id));
    state
        .storage
        .reset_running_batch_units_to_queued(&batch_id)
        .map_err(|e| e.to_string())?;
    state
        .storage
        .set_batch_status(&batch_id, "paused", Some("USER_PAUSED"))
        .map_err(|e| e.to_string())?;

    let summary = state
        .storage
        .get_batch(&batch_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "批次不存在".to_string())?;

    let _ = app.emit(
        "batch://update",
        BatchEventPayload {
            batch: summary.clone(),
            unit_id: None,
            reason: Some("USER_PAUSED".to_string()),
        },
    );
    Ok(summary)
}

#[tauri::command]
pub fn batch_retry_failed(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    batch_id: String,
) -> Result<BatchSummary, String> {
    state
        .storage
        .requeue_failed_batch_units(&batch_id)
        .map_err(|e| e.to_string())?;
    batch_start(app, state, batch_id)
}

#[tauri::command]
pub fn batch_start(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    batch_id: String,
) -> Result<BatchSummary, String> {
    let existing = state
        .storage
        .get_batch(&batch_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "批次不存在".to_string())?;

    if existing.status == "running" {
        return Ok(existing);
    }

    let svc_status = state.runtime.get_service_status();
    if !svc_status.available {
        return Err(svc_status
            .message
            .unwrap_or_else(|| "服务暂不可用，请联系管理员".to_string()));
    }

    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    let initial_key = read_secret_internal(DEFAULT_API_KEY_ACCOUNT)?;

    let initial_client = match initial_key {
        Some(api_key) => Some(
            OpenAiImagesClient::new(
                &settings.base_url,
                api_key,
                settings.model.clone(),
                settings.timeout_secs,
            )
            .map_err(|e| e.to_string())?,
        ),
        None => None,
    };

    state
        .storage
        .set_batch_status(&batch_id, "running", None)
        .map_err(|e| e.to_string())?;

    let started_summary = state
        .storage
        .get_batch(&batch_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "批次不存在".to_string())?;

    let _ = app.emit(
        "batch://update",
        BatchEventPayload {
            batch: started_summary.clone(),
            unit_id: None,
            reason: None,
        },
    );

    let storage = Arc::clone(&state.storage);
    let runtime = Arc::clone(&state.runtime);
    let bid = batch_id.clone();

    let task = tauri::async_runtime::spawn(async move {
        let rt_key = batch_runtime_key(&bid);
        let mut client = match initial_client {
            Some(c) => c,
            None => match recover_service_key_after_401(&storage, &runtime).await {
                Ok(new_key) => {
                    let latest = storage.get_settings().unwrap_or_else(|_| settings.clone());
                    match OpenAiImagesClient::new(
                        &latest.base_url,
                        new_key,
                        latest.model,
                        latest.timeout_secs,
                    ) {
                        Ok(c) => c,
                        Err(_) => {
                            let _ = storage.set_batch_status(
                                &bid,
                                "paused",
                                Some("SERVICE_UNAVAILABLE"),
                            );
                            runtime.unregister(&rt_key);
                            return;
                        }
                    }
                }
                Err(_) => {
                    let _ = storage.set_batch_status(&bid, "paused", Some("SERVICE_UNAVAILABLE"));
                    if let Ok(Some(paused)) = storage.get_batch(&bid) {
                        let _ = app.emit(
                            "batch://update",
                            BatchEventPayload {
                                batch: paused,
                                unit_id: None,
                                reason: Some("SERVICE_UNAVAILABLE".to_string()),
                            },
                        );
                    }
                    runtime.unregister(&rt_key);
                    return;
                }
            },
        };

        loop {
            // 1. 成本熔断前置检查：已花成本 >= 熔断上限则立即暂停整批
            let Ok(Some(cur_batch)) = storage.get_batch(&bid) else {
                break;
            };
            if cur_batch.status != "running" {
                break;
            }
            if cur_batch.spent_cost_usd >= cur_batch.cost_cap_usd {
                let _ = storage.set_batch_status(&bid, "paused", Some("COST_CAP_REACHED"));
                if let Ok(Some(paused)) = storage.get_batch(&bid) {
                    let _ = app.emit(
                        "batch://update",
                        BatchEventPayload {
                            batch: paused,
                            unit_id: None,
                            reason: Some("COST_CAP_REACHED".to_string()),
                        },
                    );
                }
                break;
            }

            // 2. 认领下一个 queued unit（已 succeeded 的绝不重复执行）
            let unit = match storage.claim_next_queued_unit(&bid) {
                Ok(Some(u)) => u,
                Ok(None) => {
                    let final_status = if cur_batch.done == 0 && cur_batch.failed > 0 {
                        "failed"
                    } else {
                        "done"
                    };
                    let _ = storage.set_batch_status(&bid, final_status, None);
                    if let Ok(Some(done_batch)) = storage.get_batch(&bid) {
                        let _ = app.emit(
                            "batch://update",
                            BatchEventPayload {
                                batch: done_batch,
                                unit_id: None,
                                reason: None,
                            },
                        );
                    }
                    break;
                }
                Err(_) => break,
            };

            if let Ok(Some(running_batch)) = storage.get_batch(&bid) {
                let _ = app.emit(
                    "batch://update",
                    BatchEventPayload {
                        batch: running_batch,
                        unit_id: Some(unit.id.clone()),
                        reason: None,
                    },
                );
            }

            // 3. 受全局 Semaphore(2) 并发闸门约束执行
            let sem = runtime.semaphore();
            let Ok(_permit) = sem.acquire_owned().await else {
                break;
            };

            let (prepared_upload, primary_ref_dims) = if let Some(ref asset) = unit.asset {
                match fs::read(&asset.path) {
                    Ok(raw) => {
                        let mut dims = if asset.width > 0 && asset.height > 0 {
                            Some((asset.width, asset.height))
                        } else {
                            None
                        };
                        let upload_bytes = match prepare_proxy_png(&raw, BATCH_PROXY_MAX_SIDE) {
                            Ok((proxy, pw, ph)) => {
                                if dims.is_none() {
                                    dims = Some((pw, ph));
                                }
                                proxy
                            }
                            Err(_) => raw,
                        };
                        (Some(vec![(asset.name.clone(), upload_bytes)]), dims)
                    }
                    Err(e) => {
                        let _ = storage.mark_node_failed(
                            &unit.id,
                            "ASSET_READ_ERROR",
                            &format!("读取素材失败: {e}"),
                        );
                        continue;
                    }
                }
            } else {
                (None, None)
            };

            let effective_prompt =
                build_effective_prompt(&unit.prompt, &unit.params, primary_ref_dims);

            let first_res = match prepared_upload {
                Some(ref imgs) => {
                    client
                        .edit_single(
                            imgs,
                            None,
                            &effective_prompt,
                            &unit.params,
                            primary_ref_dims,
                        )
                        .await
                }
                None => {
                    client
                        .generate_single(&effective_prompt, &unit.params)
                        .await
                }
            };

            // Key 被删除/失效（401）时自动重新开通并重试该单元一次
            let api_res = match first_res {
                Err(ref err) if err.is_auth_error() => {
                    match recover_service_key_after_401(&storage, &runtime).await {
                        Ok(new_key) => {
                            let latest =
                                storage.get_settings().unwrap_or_else(|_| settings.clone());
                            match OpenAiImagesClient::new(
                                &latest.base_url,
                                new_key,
                                latest.model,
                                latest.timeout_secs,
                            ) {
                                Ok(new_client) => {
                                    client = new_client;
                                    match prepared_upload {
                                        Some(ref imgs) => {
                                            client
                                                .edit_single(
                                                    imgs,
                                                    None,
                                                    &effective_prompt,
                                                    &unit.params,
                                                    primary_ref_dims,
                                                )
                                                .await
                                        }
                                        None => {
                                            client
                                                .generate_single(&effective_prompt, &unit.params)
                                                .await
                                        }
                                    }
                                }
                                Err(e) => Err(e),
                            }
                        }
                        Err(msg) => {
                            let _ = storage.mark_node_failed(&unit.id, "SERVICE_UNAVAILABLE", &msg);
                            let _ = storage.set_batch_status(
                                &bid,
                                "paused",
                                Some("SERVICE_UNAVAILABLE"),
                            );
                            if let Ok(Some(paused)) = storage.get_batch(&bid) {
                                let _ = app.emit(
                                    "batch://update",
                                    BatchEventPayload {
                                        batch: paused,
                                        unit_id: Some(unit.id.clone()),
                                        reason: Some("SERVICE_UNAVAILABLE".to_string()),
                                    },
                                );
                            }
                            break;
                        }
                    }
                }
                other => other,
            };

            match api_res {
                Ok(payload) => {
                    let (w, h) = image::load_from_memory(&payload.bytes)
                        .map(|img| (img.width(), img.height()))
                        .unwrap_or((0, 0));
                    let est_cost = payload
                        .cost_usd
                        .unwrap_or_else(|| estimate_unit_cost_usd(&unit.params.quality));
                    if let Err(e) = storage.complete_node_with_output(
                        &unit.id,
                        &payload.bytes,
                        "png",
                        w,
                        h,
                        payload.latency_ms,
                        Some(est_cost),
                    ) {
                        let _ = storage.mark_node_failed(&unit.id, "STORAGE_ERROR", &e.to_string());
                    } else {
                        let _ = storage.add_batch_spent_cost(&bid, est_cost);
                    }
                }
                Err(e) => {
                    let code = e.code();
                    let _ = storage.mark_node_failed(&unit.id, code, &e.to_string());
                    // 余额不足时立即暂停批次，不继续重试
                    if code == "INSUFFICIENT_BALANCE" {
                        let _ = storage.set_batch_status(&bid, "paused", Some(code));
                        if let Ok(Some(paused)) = storage.get_batch(&bid) {
                            let _ = app.emit(
                                "batch://update",
                                BatchEventPayload {
                                    batch: paused,
                                    unit_id: Some(unit.id.clone()),
                                    reason: Some(code.to_string()),
                                },
                            );
                        }
                        break;
                    }
                }
            }

            if let Ok(Some(updated_batch)) = storage.get_batch(&bid) {
                let _ = app.emit(
                    "batch://update",
                    BatchEventPayload {
                        batch: updated_batch,
                        unit_id: Some(unit.id.clone()),
                        reason: None,
                    },
                );
            }
        }

        runtime.unregister(&rt_key);
    });

    state
        .runtime
        .register_handle(batch_runtime_key(&batch_id), task);

    Ok(started_summary)
}

#[tauri::command]
pub fn batch_export(
    state: tauri::State<'_, AppState>,
    batch_id: String,
    target_dir: String,
) -> Result<BatchExportResult, String> {
    let batch = state
        .storage
        .get_batch(&batch_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "批次不存在".to_string())?;
    let specs = state
        .storage
        .get_batch_specs(&batch_id)
        .map_err(|e| e.to_string())?;
    let units = state
        .storage
        .list_batch_units(&batch_id)
        .map_err(|e| e.to_string())?;

    let spec_map: HashMap<String, BatchSpecTarget> =
        specs.into_iter().map(|s| (s.spec_id.clone(), s)).collect();

    let out_dir = PathBuf::from(&target_dir);
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建导出目录失败: {e}"))?;

    let batch_seg = sanitize_seg(&batch.name);
    let mut exported_count = 0usize;
    let mut report_items = Vec::with_capacity(units.len());

    for unit in &units {
        let mut exported_file: Option<String> = None;
        if unit.status == "succeeded" {
            if let Some(ref output) = unit.output {
                let spec = spec_map.get(&unit.spec_id);
                let asset_seg = unit
                    .asset
                    .as_ref()
                    .map(|a| {
                        let stem = a.name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&a.name);
                        sanitize_seg(stem)
                    })
                    .unwrap_or_else(|| "gen".to_string());
                let spec_seg = sanitize_seg(&unit.spec_id);
                let format = spec.map(|s| s.format.as_str()).unwrap_or("png");
                let ext = if format.eq_ignore_ascii_case("jpeg") {
                    "jpg"
                } else {
                    format
                };
                let filename = format!("{batch_seg}_{asset_seg}_{spec_seg}_{:03}.{ext}", unit.seq);
                let dest = out_dir.join(filename);

                let saved = image_core::export_with_spec(
                    &PathBuf::from(&output.path),
                    &dest,
                    spec.and_then(|s| s.width),
                    spec.and_then(|s| s.height),
                    spec.map(|s| s.fit_mode.as_str()).unwrap_or("cover"),
                    format,
                    spec.map(|s| s.quality).unwrap_or(92),
                )
                .map_err(|e| format!("导出 unit #{} 失败: {e}", unit.seq))?;

                exported_count += 1;
                exported_file = Some(saved.to_string_lossy().to_string());
            }
        }

        report_items.push(serde_json::json!({
            "seq": unit.seq,
            "status": unit.status,
            "specId": unit.spec_id,
            "asset": unit.asset.as_ref().map(|a| &a.name),
            "prompt": unit.prompt,
            "exportedFile": exported_file,
            "errorCode": unit.error_code,
            "errorMessage": unit.error_message,
            "costUsd": unit.output.as_ref().and_then(|o| o.cost_usd),
            "latencyMs": unit.output.as_ref().and_then(|o| o.latency_ms),
        }));
    }

    let report_path = image_core::unique_non_clobber_path(&out_dir.join("batch_report.json"));
    let report_json = serde_json::to_string_pretty(&serde_json::json!({
        "batch": batch,
        "exportedCount": exported_count,
        "units": report_items,
    }))
    .map_err(|e| e.to_string())?;
    fs::write(&report_path, report_json).map_err(|e| format!("写入批次报告失败: {e}"))?;

    Ok(BatchExportResult {
        target_dir: out_dir.to_string_lossy().to_string(),
        exported_count,
        report_path: report_path.to_string_lossy().to_string(),
    })
}
