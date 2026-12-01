use std::collections::HashMap;

use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

use crate::models::{
    Asset, BatchCreateRequest, BatchCreatedResponse, BatchSpecTarget, BatchSummary, BatchUnit,
    NodeOutput, NodeParams, Preset, QueueJobItem,
};
use crate::storage::{Storage, StorageError};

pub const DEFAULT_MAX_BATCH_UNITS: usize = 100;

pub fn estimate_unit_cost_usd(quality: &str) -> f64 {
    match quality.to_ascii_lowercase().as_str() {
        "low" => 0.015,
        "high" => 0.12,
        _ => 0.04,
    }
}

pub fn compile_prompt_template(
    template: &str,
    asset_name: &str,
    spec_label: &str,
    seq: usize,
) -> String {
    let stem = asset_name
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(asset_name);
    template
        .replace("{{素材名}}", stem)
        .replace("{{规格}}", spec_label)
        .replace("{{序号}}", &seq.to_string())
        .trim()
        .to_string()
}

impl Storage {
    /// 启动时兼容旧表结构并执行崩溃断点恢复：
    /// - 批次中遗留的 `running` unit 重置为 `queued`（已 `succeeded` 绝不重发）
    /// - 遗留的 `running` batch 置为 `paused`，等待用户确认继续
    pub(crate) fn run_migrations_and_recovery(&self) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let alters = [
            "ALTER TABLE batch ADD COLUMN name TEXT NOT NULL DEFAULT '未命名批次'",
            "ALTER TABLE batch ADD COLUMN specs_json TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE batch ADD COLUMN spent_cost_usd REAL NOT NULL DEFAULT 0.0",
            "ALTER TABLE batch ADD COLUMN pause_reason TEXT",
            "ALTER TABLE edit ADD COLUMN spec_id TEXT",
        ];
        for sql in alters {
            let _ = conn.execute(sql, []);
        }

        // 崩溃恢复：批次内运行中 unit 回到 queued，批次置为 paused
        conn.execute(
            "UPDATE edit SET status = 'queued'
             WHERE batch_id IS NOT NULL AND status = 'running'",
            [],
        )?;
        conn.execute(
            "UPDATE batch SET status = 'paused', pause_reason = 'RECOVERED_AFTER_RESTART'
             WHERE status = 'running'",
            [],
        )?;
        // 会话内意外中断的运行中节点标记为 canceled，避免锁死会话
        let now = Self::now_ms();
        conn.execute(
            "UPDATE edit SET status = 'canceled', finished_at = ?1
             WHERE session_id IS NOT NULL AND status IN ('queued', 'running')",
            params![now],
        )?;
        Ok(())
    }

    pub fn list_presets(&self) -> Result<Vec<Preset>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, name, kind, spec_json, created_at
             FROM preset ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Preset {
                id: row.get(0)?,
                name: row.get(1)?,
                kind: row.get(2)?,
                spec_json: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;
        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn save_preset(
        &self,
        id: Option<String>,
        name: String,
        kind: String,
        spec_json: String,
    ) -> Result<Preset, StorageError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(StorageError::Validation("预设名称不能为空".to_string()));
        }
        let pid = id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Self::now_ms();
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO preset (id, name, kind, spec_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, spec_json = excluded.spec_json",
            params![pid, trimmed, kind, spec_json, now],
        )?;
        Ok(Preset {
            id: pid,
            name: trimmed.to_string(),
            kind,
            spec_json,
            created_at: now,
        })
    }

    pub fn delete_preset(&self, id: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("DELETE FROM preset WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn create_batch(
        &self,
        req: &BatchCreateRequest,
        provider: &str,
        model: &str,
    ) -> Result<BatchCreatedResponse, StorageError> {
        let templates: Vec<String> = req
            .prompt_templates
            .iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        if templates.is_empty() {
            return Err(StorageError::Validation(
                "至少需要提供 1 条提示词模板".to_string(),
            ));
        }

        let specs: Vec<BatchSpecTarget> = if req.specs.is_empty() {
            vec![BatchSpecTarget {
                spec_id: "original".to_string(),
                label: "原始尺寸".to_string(),
                width: None,
                height: None,
                fit_mode: "cover".to_string(),
                format: "png".to_string(),
                quality: 92,
            }]
        } else {
            req.specs.clone()
        };

        let asset_slots: Vec<Option<String>> = if req.asset_ids.is_empty() {
            vec![None]
        } else {
            req.asset_ids.iter().cloned().map(Some).collect()
        };

        let total_units = asset_slots.len() * templates.len() * specs.len();
        let max_allowed = req.max_units.unwrap_or(DEFAULT_MAX_BATCH_UNITS);
        if total_units == 0 {
            return Err(StorageError::Validation("批次展开任务数为 0".to_string()));
        }
        if total_units > max_allowed {
            return Err(StorageError::Validation(format!(
                "本次矩阵展开为 {total_units} 个任务，超过安全上限 {max_allowed}（防误点烧额度）"
            )));
        }

        let unit_cost = estimate_unit_cost_usd(&req.params.quality);
        let est_cost_usd = (total_units as f64) * unit_cost;
        let cost_cap_usd = req.cost_cap_usd.max(0.01);

        let batch_id = Uuid::new_v4().to_string();
        let now = Self::now_ms();
        let batch_name = if req.name.trim().is_empty() {
            "未命名批次".to_string()
        } else {
            req.name.trim().to_string()
        };
        let specs_json = serde_json::to_string(&specs)?;
        let params_json = serde_json::to_string(&req.params)?;
        let summary_template = templates.join("\n---\n");

        {
            let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;

            // 读取素材名供 {{素材名}} 占位符编译
            let mut asset_names: HashMap<String, String> = HashMap::new();
            for aid in &req.asset_ids {
                if let Some(name) = conn
                    .query_row(
                        "SELECT name FROM asset WHERE id = ?1",
                        params![aid],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()?
                {
                    asset_names.insert(aid.clone(), name);
                }
            }

            let tx = conn.transaction()?;
            tx.execute(
                "INSERT INTO batch (
                   id, name, prompt_template, specs_json, status, total, done,
                   est_cost_usd, spent_cost_usd, cost_cap_usd, created_at
                 ) VALUES (?1, ?2, ?3, ?4, 'draft', ?5, 0, ?6, 0.0, ?7, ?8)",
                params![
                    batch_id,
                    batch_name,
                    summary_template,
                    specs_json,
                    total_units as i64,
                    est_cost_usd,
                    cost_cap_usd,
                    now
                ],
            )?;

            let mut seq = 0usize;
            for asset_opt in &asset_slots {
                let asset_label = asset_opt
                    .as_ref()
                    .and_then(|aid| asset_names.get(aid))
                    .map(String::as_str)
                    .unwrap_or("文生图");
                let input_ids_json = match asset_opt {
                    Some(aid) => serde_json::to_string(&vec![aid])?,
                    None => "[]".to_string(),
                };

                for tpl in &templates {
                    for spec in &specs {
                        seq += 1;
                        let unit_id = Uuid::new_v4().to_string();
                        let compiled = compile_prompt_template(tpl, asset_label, &spec.label, seq);
                        tx.execute(
                            "INSERT INTO edit (
                               id, seq, asset_id, input_asset_ids_json, batch_id, spec_id,
                               prompt, params_json, status, provider, model, created_at
                             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'queued', ?9, ?10, ?11)",
                            params![
                                unit_id,
                                seq as i64,
                                asset_opt,
                                input_ids_json,
                                batch_id,
                                spec.spec_id,
                                compiled,
                                params_json,
                                provider,
                                model,
                                now
                            ],
                        )?;
                    }
                }
            }

            tx.commit()?;
        }

        let batch = self
            .get_batch(&batch_id)?
            .ok_or_else(|| StorageError::Validation("创建批次后读取失败".to_string()))?;
        let units = self.list_batch_units(&batch_id)?;
        Ok(BatchCreatedResponse { batch, units })
    }

    pub fn list_batches(&self) -> Result<Vec<BatchSummary>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT
               b.id,
               b.name,
               b.prompt_template,
               b.status,
               b.total,
               SUM(CASE WHEN e.status = 'succeeded' THEN 1 ELSE 0 END) AS done_cnt,
               SUM(CASE WHEN e.status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt,
               SUM(CASE WHEN e.status = 'running' THEN 1 ELSE 0 END) AS running_cnt,
               b.est_cost_usd,
               b.spent_cost_usd,
               b.cost_cap_usd,
               b.pause_reason,
               b.created_at,
               b.finished_at
             FROM batch b
             LEFT JOIN edit e ON e.batch_id = b.id
             GROUP BY b.id
             ORDER BY b.created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(BatchSummary {
                id: row.get(0)?,
                name: row.get(1)?,
                prompt_template: row.get(2)?,
                status: row.get(3)?,
                total: row.get(4)?,
                done: row.get::<_, Option<i64>>(5)?.unwrap_or(0),
                failed: row.get::<_, Option<i64>>(6)?.unwrap_or(0),
                running: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
                est_cost_usd: row.get(8)?,
                spent_cost_usd: row.get(9)?,
                cost_cap_usd: row.get(10)?,
                pause_reason: row.get(11)?,
                created_at: row.get(12)?,
                finished_at: row.get(13)?,
            })
        })?;
        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn get_batch(&self, batch_id: &str) -> Result<Option<BatchSummary>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let row = conn
            .query_row(
                "SELECT
                   b.id,
                   b.name,
                   b.prompt_template,
                   b.status,
                   b.total,
                   SUM(CASE WHEN e.status = 'succeeded' THEN 1 ELSE 0 END) AS done_cnt,
                   SUM(CASE WHEN e.status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt,
                   SUM(CASE WHEN e.status = 'running' THEN 1 ELSE 0 END) AS running_cnt,
                   b.est_cost_usd,
                   b.spent_cost_usd,
                   b.cost_cap_usd,
                   b.pause_reason,
                   b.created_at,
                   b.finished_at
                 FROM batch b
                 LEFT JOIN edit e ON e.batch_id = b.id
                 WHERE b.id = ?1
                 GROUP BY b.id",
                params![batch_id],
                |row| {
                    Ok(BatchSummary {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        prompt_template: row.get(2)?,
                        status: row.get(3)?,
                        total: row.get(4)?,
                        done: row.get::<_, Option<i64>>(5)?.unwrap_or(0),
                        failed: row.get::<_, Option<i64>>(6)?.unwrap_or(0),
                        running: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
                        est_cost_usd: row.get(8)?,
                        spent_cost_usd: row.get(9)?,
                        cost_cap_usd: row.get(10)?,
                        pause_reason: row.get(11)?,
                        created_at: row.get(12)?,
                        finished_at: row.get(13)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    pub fn get_batch_specs(&self, batch_id: &str) -> Result<Vec<BatchSpecTarget>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT specs_json FROM batch WHERE id = ?1",
                params![batch_id],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(Vec::new()),
        }
    }

    pub fn list_batch_units(&self, batch_id: &str) -> Result<Vec<BatchUnit>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT
               e.id, e.batch_id, COALESCE(e.seq, 0), e.asset_id,
               COALESCE(e.spec_id, 'original'), e.prompt, e.params_json,
               e.status, e.error_code, e.error_message, e.model,
               e.created_at, e.finished_at,
               a.id, a.name, a.path, a.thumb_path, a.sha256, a.width, a.height, a.imported_at,
               v.id, v.path, v.width, v.height, v.latency_ms, v.cost_usd, v.accepted, v.created_at
             FROM edit e
             LEFT JOIN asset a ON a.id = e.asset_id
             LEFT JOIN version v ON v.edit_id = e.id
             WHERE e.batch_id = ?1
             ORDER BY e.seq ASC",
        )?;

        let rows = stmt.query_map(params![batch_id], |row| {
            let params_json: String = row.get(6)?;
            let params: NodeParams = serde_json::from_str(&params_json).unwrap_or_default();

            let asset = match row.get::<_, Option<String>>(13)? {
                Some(aid) => {
                    let rel_path: String = row.get(15)?;
                    let rel_thumb: String = row.get(16)?;
                    Some(Asset {
                        id: aid,
                        name: row.get(14)?,
                        path: self.resolve_path(&rel_path).to_string_lossy().to_string(),
                        thumb_path: self.resolve_path(&rel_thumb).to_string_lossy().to_string(),
                        sha256: row.get(17)?,
                        width: row.get(18)?,
                        height: row.get(19)?,
                        imported_at: row.get(20)?,
                    })
                }
                None => None,
            };

            let output = match row.get::<_, Option<String>>(21)? {
                Some(vid) => {
                    let rel_out: String = row.get(22)?;
                    Some(NodeOutput {
                        version_id: vid,
                        path: self.resolve_path(&rel_out).to_string_lossy().to_string(),
                        width: row.get(23)?,
                        height: row.get(24)?,
                        latency_ms: row.get(25)?,
                        cost_usd: row.get(26)?,
                        accepted: row.get::<_, i64>(27)? != 0,
                        created_at: row.get(28)?,
                    })
                }
                None => None,
            };

            Ok(BatchUnit {
                id: row.get(0)?,
                batch_id: row.get(1)?,
                seq: row.get(2)?,
                asset,
                spec_id: row.get(4)?,
                prompt: row.get(5)?,
                params,
                status: row.get(7)?,
                error_code: row.get(8)?,
                error_message: row.get(9)?,
                model: row.get(10)?,
                created_at: row.get(11)?,
                finished_at: row.get(12)?,
                output,
            })
        })?;

        let mut units = Vec::new();
        for r in rows {
            units.push(r?);
        }
        Ok(units)
    }

    pub fn set_batch_status(
        &self,
        batch_id: &str,
        status: &str,
        pause_reason: Option<&str>,
    ) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let finished_at = if matches!(status, "done" | "failed") {
            Some(Self::now_ms())
        } else {
            None
        };
        conn.execute(
            "UPDATE batch
             SET status = ?1, pause_reason = ?2, finished_at = COALESCE(?3, finished_at)
             WHERE id = ?4",
            params![status, pause_reason, finished_at, batch_id],
        )?;
        Ok(())
    }

    pub fn claim_next_queued_unit(
        &self,
        batch_id: &str,
    ) -> Result<Option<BatchUnit>, StorageError> {
        let next_id: Option<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let id_opt: Option<String> = conn
                .query_row(
                    "SELECT id FROM edit
                     WHERE batch_id = ?1 AND status = 'queued'
                     ORDER BY seq ASC LIMIT 1",
                    params![batch_id],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(ref uid) = id_opt {
                conn.execute(
                    "UPDATE edit SET status = 'running', error_code = NULL, error_message = NULL
                     WHERE id = ?1",
                    params![uid],
                )?;
            }
            id_opt
        };

        let Some(uid) = next_id else {
            return Ok(None);
        };
        let units = self.list_batch_units(batch_id)?;
        Ok(units.into_iter().find(|u| u.id == uid))
    }

    pub fn add_batch_spent_cost(
        &self,
        batch_id: &str,
        delta_usd: f64,
    ) -> Result<f64, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "UPDATE batch
             SET spent_cost_usd = spent_cost_usd + ?1,
                 done = (SELECT COUNT(1) FROM edit WHERE batch_id = ?2 AND status = 'succeeded')
             WHERE id = ?2",
            params![delta_usd, batch_id],
        )?;
        let spent: f64 = conn.query_row(
            "SELECT spent_cost_usd FROM batch WHERE id = ?1",
            params![batch_id],
            |row| row.get(0),
        )?;
        Ok(spent)
    }

    pub fn reset_running_batch_units_to_queued(&self, batch_id: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "UPDATE edit SET status = 'queued'
             WHERE batch_id = ?1 AND status = 'running'",
            params![batch_id],
        )?;
        Ok(())
    }

    pub fn requeue_failed_batch_units(&self, batch_id: &str) -> Result<usize, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let count = conn.execute(
            "UPDATE edit
             SET status = 'queued', error_code = NULL, error_message = NULL, finished_at = NULL
             WHERE batch_id = ?1 AND status IN ('failed', 'canceled')",
            params![batch_id],
        )?;
        Ok(count)
    }

    pub fn delete_batch(&self, batch_id: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("DELETE FROM batch WHERE id = ?1", params![batch_id])?;
        Ok(())
    }

    pub fn list_queue_jobs(&self, limit: i64) -> Result<Vec<QueueJobItem>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT
               e.id,
               CASE WHEN e.batch_id IS NOT NULL THEN 'batch' ELSE 'session' END AS kind,
               COALESCE(e.batch_id, e.session_id, '') AS parent_id,
               COALESCE(b.name, s.title, '未命名') AS parent_title,
               COALESCE(e.seq, 0),
               e.prompt,
               e.status,
               e.model,
               e.error_code,
               e.error_message,
               v.cost_usd,
               v.latency_ms,
               e.created_at,
               e.finished_at
             FROM edit e
             LEFT JOIN batch b ON b.id = e.batch_id
             LEFT JOIN session s ON s.id = e.session_id
             LEFT JOIN version v ON v.edit_id = e.id
             ORDER BY
               CASE e.status
                 WHEN 'running' THEN 0
                 WHEN 'queued' THEN 1
                 WHEN 'failed' THEN 2
                 ELSE 3
               END,
               e.created_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit.clamp(1, 500)], |row| {
            Ok(QueueJobItem {
                id: row.get(0)?,
                kind: row.get(1)?,
                parent_id: row.get(2)?,
                parent_title: row.get(3)?,
                seq: row.get(4)?,
                prompt: row.get(5)?,
                status: row.get(6)?,
                model: row.get(7)?,
                error_code: row.get(8)?,
                error_message: row.get(9)?,
                cost_usd: row.get(10)?,
                latency_ms: row.get(11)?,
                created_at: row.get(12)?,
                finished_at: row.get(13)?,
            })
        })?;
        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_storage() -> Storage {
        let dir = std::env::temp_dir().join(format!("photnt-batch-test-{}", Uuid::new_v4()));
        Storage::open_in_memory(dir).expect("open in-memory")
    }

    #[test]
    fn expands_batch_matrix_and_enforces_max_units() {
        let storage = temp_storage();
        let req = BatchCreateRequest {
            name: "秋季电商批次".to_string(),
            asset_ids: vec![],
            prompt_templates: vec![
                "{{素材名}} 风格A {{规格}} #{{序号}}".to_string(),
                "{{素材名}} 风格B {{规格}} #{{序号}}".to_string(),
            ],
            specs: vec![
                BatchSpecTarget {
                    spec_id: "ecom_800".to_string(),
                    label: "电商800".to_string(),
                    width: Some(800),
                    height: Some(800),
                    fit_mode: "cover".to_string(),
                    format: "jpg".to_string(),
                    quality: 90,
                },
                BatchSpecTarget {
                    spec_id: "social_1080".to_string(),
                    label: "社媒1080".to_string(),
                    width: Some(1080),
                    height: Some(1080),
                    fit_mode: "cover".to_string(),
                    format: "png".to_string(),
                    quality: 92,
                },
            ],
            params: NodeParams::default(),
            cost_cap_usd: 1.0,
            max_units: Some(10),
        };

        let created = storage
            .create_batch(&req, "openai", "gpt-image-1")
            .expect("create batch");
        assert_eq!(created.batch.total, 4);
        assert_eq!(created.units.len(), 4);
        assert_eq!(created.units[0].prompt, "文生图 风格A 电商800 #1");
        assert!((created.batch.est_cost_usd - 0.16).abs() < 1e-6);

        // 超过上限时拒绝
        let mut overflow = req;
        overflow.max_units = Some(2);
        assert!(storage
            .create_batch(&overflow, "openai", "gpt-image-1")
            .is_err());
    }

    #[test]
    fn crash_recovery_resumes_only_unfinished_units() {
        let storage = temp_storage();
        let req = BatchCreateRequest {
            name: "断点续跑测试".to_string(),
            asset_ids: vec![],
            prompt_templates: vec!["图A".to_string(), "图B".to_string(), "图C".to_string()],
            specs: vec![],
            params: NodeParams::default(),
            cost_cap_usd: 2.0,
            max_units: None,
        };
        let created = storage.create_batch(&req, "openai", "gpt-image-1").unwrap();
        storage
            .set_batch_status(&created.batch.id, "running", None)
            .unwrap();

        // Unit 1 成功，Unit 2 卡在 running，Unit 3 仍是 queued
        let u1 = storage
            .claim_next_queued_unit(&created.batch.id)
            .unwrap()
            .unwrap();
        storage
            .complete_node_with_output(&u1.id, b"png", "png", 512, 512, 500, Some(0.04))
            .unwrap();
        let u2 = storage
            .claim_next_queued_unit(&created.batch.id)
            .unwrap()
            .unwrap();
        assert_eq!(u2.seq, 2);

        // 模拟应用重启恢复
        storage.run_migrations_and_recovery().unwrap();

        let recovered = storage.get_batch(&created.batch.id).unwrap().unwrap();
        assert_eq!(recovered.status, "paused");
        assert_eq!(
            recovered.pause_reason.as_deref(),
            Some("RECOVERED_AFTER_RESTART")
        );

        // 下一次拉取一定从 Unit 2 开始，绝不重跑已成功的 Unit 1
        let next = storage
            .claim_next_queued_unit(&created.batch.id)
            .unwrap()
            .unwrap();
        assert_eq!(next.id, u2.id);
    }
}
