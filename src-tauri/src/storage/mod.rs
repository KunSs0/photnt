pub mod auth_repo;
pub mod batch_repo;

use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

use crate::image_core;
use crate::models::{AppSettings, Asset, NodeOutput, NodeParams, Session, TaskNode};

const SCHEMA_SQL: &str = include_str!("schema.sql");
const SETTINGS_KEY: &str = "app_settings";

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("数据库错误: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("文件系统错误: {0}")]
    Io(#[from] std::io::Error),
    #[error("序列化错误: {0}")]
    Json(#[from] serde_json::Error),
    #[error("图像解析失败: {0}")]
    Image(String),
    #[error("锁获取失败")]
    LockPoisoned,
    #[error("{0}")]
    Validation(String),
}

const MAX_SESSION_TITLE_CHARS: usize = 32;

fn derive_session_title(prompt: &str) -> String {
    let normalized = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
    let char_count = normalized.chars().count();
    if char_count == 0 {
        "未命名会话".to_string()
    } else if char_count > MAX_SESSION_TITLE_CHARS {
        let prefix: String = normalized.chars().take(MAX_SESSION_TITLE_CHARS).collect();
        format!("{prefix}…")
    } else {
        normalized
    }
}

pub struct Storage {
    conn: Mutex<Connection>,
    data_dir: PathBuf,
}

impl Storage {
    pub fn open(data_dir: PathBuf) -> Result<Self, StorageError> {
        fs::create_dir_all(&data_dir)?;
        for sub in ["assets", "versions", "masks", "thumbs", "tmp"] {
            fs::create_dir_all(data_dir.join(sub))?;
        }
        let db_path = data_dir.join("photnt.db");
        let conn = Connection::open(db_path)?;
        conn.execute_batch(SCHEMA_SQL)?;
        let storage = Self {
            conn: Mutex::new(conn),
            data_dir,
        };
        storage.run_migrations_and_recovery()?;
        storage.ensure_user_table()?;
        Ok(storage)
    }

    #[cfg(test)]
    pub fn open_in_memory(data_dir: PathBuf) -> Result<Self, StorageError> {
        fs::create_dir_all(&data_dir)?;
        for sub in ["assets", "versions", "masks", "thumbs", "tmp"] {
            fs::create_dir_all(data_dir.join(sub))?;
        }
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA_SQL)?;
        let storage = Self {
            conn: Mutex::new(conn),
            data_dir,
        };
        storage.run_migrations_and_recovery()?;
        storage.ensure_user_table()?;
        Ok(storage)
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn resolve_path(&self, rel: &str) -> PathBuf {
        self.data_dir.join(rel)
    }

    pub(crate) fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    pub fn get_settings(&self) -> Result<AppSettings, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_kv WHERE key = ?1",
                params![SETTINGS_KEY],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json)?),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let json = serde_json::to_string(settings)?;
        let now = Self::now_ms();
        conn.execute(
            "INSERT INTO app_kv (key, value_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![SETTINGS_KEY, json, now],
        )?;
        Ok(())
    }

    pub fn list_sessions(&self) -> Result<Vec<Session>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT
               s.id,
               s.title,
               s.archived,
               s.created_at,
               s.updated_at,
               COUNT(e.id) AS node_count,
               COALESCE(SUM(v.cost_usd), 0.0) AS total_cost_usd
             FROM session s
             LEFT JOIN edit e ON e.session_id = s.id
             LEFT JOIN version v ON v.edit_id = e.id
             WHERE s.archived = 0
             GROUP BY s.id
             ORDER BY s.updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Session {
                id: row.get(0)?,
                title: row.get(1)?,
                archived: row.get::<_, i64>(2)? != 0,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                node_count: row.get(5)?,
                total_cost_usd: row.get(6)?,
            })
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn create_session(&self, title: Option<String>) -> Result<Session, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let id = Uuid::new_v4().to_string();
        let now = Self::now_ms();
        let resolved_title = title
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "未命名会话".to_string());
        conn.execute(
            "INSERT INTO session (id, title, archived, created_at, updated_at)
             VALUES (?1, ?2, 0, ?3, ?3)",
            params![id, resolved_title, now],
        )?;
        Ok(Session {
            id,
            title: resolved_title,
            archived: false,
            created_at: now,
            updated_at: now,
            node_count: 0,
            total_cost_usd: 0.0,
        })
    }

    pub fn rename_session(&self, session_id: &str, title: &str) -> Result<(), StorageError> {
        let trimmed = title.trim();
        if trimmed.is_empty() {
            return Err(StorageError::Validation("会话标题不能为空".to_string()));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let now = Self::now_ms();
        conn.execute(
            "UPDATE session SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![trimmed, now, session_id],
        )?;
        Ok(())
    }

    pub fn delete_session(&self, session_id: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("DELETE FROM session WHERE id = ?1", params![session_id])?;
        Ok(())
    }

    pub fn import_asset(&self, source_path: &Path) -> Result<Asset, StorageError> {
        self.import_asset_with_name(source_path, None)
    }

    pub fn import_asset_with_name(
        &self,
        source_path: &Path,
        override_name: Option<&str>,
    ) -> Result<Asset, StorageError> {
        // 1. 流式分块算 SHA-256（仅占 64 KB 内存，不整文件读入内存）
        let mut reader = BufReader::with_capacity(64 * 1024, File::open(source_path)?);
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        drop(reader);
        let sha256 = format!("{:x}", hasher.finalize());

        // 2. 仅短时间持锁查去重，命中后立刻返回绝对路径（修复去重裂图问题）
        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            if let Some(existing) = conn
                .query_row(
                    "SELECT id, name, path, thumb_path, sha256, width, height, imported_at
                     FROM asset WHERE sha256 = ?1",
                    params![sha256],
                    |row| {
                        let rel_path: String = row.get(2)?;
                        let rel_thumb: String = row.get(3)?;
                        Ok(Asset {
                            id: row.get(0)?,
                            name: row.get(1)?,
                            path: self.resolve_path(&rel_path).to_string_lossy().to_string(),
                            thumb_path: self.resolve_path(&rel_thumb).to_string_lossy().to_string(),
                            sha256: row.get(4)?,
                            width: row.get(5)?,
                            height: row.get(6)?,
                            imported_at: row.get(7)?,
                        })
                    },
                )
                .optional()?
            {
                return Ok(existing);
            }
        }

        // 3. 无锁状态下完成文件拷贝与缩略图生成，绝不阻塞其他数据库操作
        let ext = source_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp"))
            .unwrap_or_else(|| "png".to_string());

        let rel_asset = format!("assets/{sha256}.{ext}");
        let dest_asset = self.data_dir.join(&rel_asset);
        if !dest_asset.exists() {
            fs::copy(source_path, &dest_asset)?;
        }

        let id = Uuid::new_v4().to_string();
        let rel_thumb = format!("thumbs/{id}.jpg");
        let dest_thumb = self.data_dir.join(&rel_thumb);
        let (width, height) = image_core::decode_and_save_thumbnail(&dest_asset, &dest_thumb, 256)
            .map_err(|e| StorageError::Image(e.to_string()))?;

        let name = override_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                source_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("image.png")
                    .to_string()
            });
        let now = Self::now_ms();

        // 4. 短持锁落库（并发拖入同图时忽略冲突并回读）
        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let inserted = conn.execute(
                "INSERT OR IGNORE INTO asset (id, name, path, thumb_path, sha256, width, height, imported_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![id, name, rel_asset, rel_thumb, sha256, width, height, now],
            )?;
            if inserted == 0 {
                if let Some(existing) = conn
                    .query_row(
                        "SELECT id, name, path, thumb_path, sha256, width, height, imported_at
                         FROM asset WHERE sha256 = ?1",
                        params![sha256],
                        |row| {
                            let rel_p: String = row.get(2)?;
                            let rel_t: String = row.get(3)?;
                            Ok(Asset {
                                id: row.get(0)?,
                                name: row.get(1)?,
                                path: self.resolve_path(&rel_p).to_string_lossy().to_string(),
                                thumb_path: self.resolve_path(&rel_t).to_string_lossy().to_string(),
                                sha256: row.get(4)?,
                                width: row.get(5)?,
                                height: row.get(6)?,
                                imported_at: row.get(7)?,
                            })
                        },
                    )
                    .optional()?
                {
                    return Ok(existing);
                }
            }
        }

        Ok(Asset {
            id,
            name,
            path: dest_asset.to_string_lossy().to_string(),
            thumb_path: dest_thumb.to_string_lossy().to_string(),
            sha256,
            width,
            height,
            imported_at: now,
        })
    }

    pub fn list_assets(&self) -> Result<Vec<Asset>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, name, path, thumb_path, sha256, width, height, imported_at
             FROM asset ORDER BY imported_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let rel_path: String = row.get(2)?;
            let rel_thumb: String = row.get(3)?;
            Ok(Asset {
                id: row.get(0)?,
                name: row.get(1)?,
                path: self.resolve_path(&rel_path).to_string_lossy().to_string(),
                thumb_path: self.resolve_path(&rel_thumb).to_string_lossy().to_string(),
                sha256: row.get(4)?,
                width: row.get(5)?,
                height: row.get(6)?,
                imported_at: row.get(7)?,
            })
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn has_active_node(&self, session_id: &str) -> Result<bool, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(1) FROM edit
             WHERE session_id = ?1 AND status IN ('queued', 'running')",
            params![session_id],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_session_node(
        &self,
        session_id: &str,
        parent_node_id: Option<&str>,
        input_asset_ids: &[String],
        prompt: &str,
        mask_png: Option<&[u8]>,
        params: &NodeParams,
        provider: &str,
        model: &str,
    ) -> Result<TaskNode, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;

        let active_count: i64 = conn.query_row(
            "SELECT COUNT(1) FROM edit
             WHERE session_id = ?1 AND status IN ('queued', 'running')",
            params![session_id],
            |row| row.get(0),
        )?;
        if active_count > 0 {
            return Err(StorageError::Validation(
                "当前会话有正在执行的任务节点，请等待完成或手动停止后再提交".to_string(),
            ));
        }

        let next_seq: i64 = conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM edit WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;

        let id = Uuid::new_v4().to_string();
        let now = Self::now_ms();
        let mask_rel = if let Some(bytes) = mask_png {
            let rel = format!("masks/{id}.png");
            fs::write(self.data_dir.join(&rel), bytes)?;
            Some(rel)
        } else {
            None
        };

        let primary_asset_id = input_asset_ids.first().cloned();
        let input_ids_json = serde_json::to_string(input_asset_ids)?;
        let params_json = serde_json::to_string(params)?;

        conn.execute(
            "INSERT INTO edit (
               id, session_id, seq, parent_edit_id, asset_id, input_asset_ids_json,
               prompt, mask_path, params_json, status, provider, model, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'running', ?10, ?11, ?12)",
            params![
                id,
                session_id,
                next_seq,
                parent_node_id,
                primary_asset_id,
                input_ids_json,
                prompt,
                mask_rel,
                params_json,
                provider,
                model,
                now
            ],
        )?;

        let next_title = derive_session_title(prompt);
        conn.execute(
            "UPDATE session SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![next_title, now, session_id],
        )?;

        drop(conn);
        self.get_node(&id)?
            .ok_or_else(|| StorageError::Validation("创建节点后读取失败".to_string()))
    }

    pub fn list_session_nodes(&self, session_id: &str) -> Result<Vec<TaskNode>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt =
            conn.prepare("SELECT id FROM edit WHERE session_id = ?1 ORDER BY seq ASC")?;
        let ids: Vec<String> = stmt
            .query_map(params![session_id], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        drop(conn);

        let mut nodes = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(node) = self.get_node(&id)? {
                nodes.push(node);
            }
        }
        Ok(nodes)
    }

    pub fn get_node(&self, node_id: &str) -> Result<Option<TaskNode>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let row_opt = conn
            .query_row(
                "SELECT
                   e.id, e.session_id, e.seq, e.parent_edit_id, p.seq AS parent_seq,
                   e.input_asset_ids_json, e.prompt, e.mask_path, e.params_json,
                   e.status, e.error_code, e.error_message, e.provider, e.model,
                   e.created_at, e.finished_at,
                   v.id, v.path, v.width, v.height, v.latency_ms, v.cost_usd, v.accepted, v.created_at
                 FROM edit e
                 LEFT JOIN edit p ON p.id = e.parent_edit_id
                 LEFT JOIN version v ON v.edit_id = e.id
                 WHERE e.id = ?1",
                params![node_id],
                |row| {
                    let input_ids_json: Option<String> = row.get(5)?;
                    let mask_rel: Option<String> = row.get(7)?;
                    let params_json: String = row.get(8)?;
                    let version_id: Option<String> = row.get(16)?;
                    let output = match version_id {
                        Some(vid) => {
                            let rel_out: String = row.get(17)?;
                            Some(NodeOutput {
                                version_id: vid,
                                path: self.resolve_path(&rel_out).to_string_lossy().to_string(),
                                width: row.get(18)?,
                                height: row.get(19)?,
                                latency_ms: row.get(20)?,
                                cost_usd: row.get(21)?,
                                accepted: row.get::<_, i64>(22)? != 0,
                                created_at: row.get(23)?,
                            })
                        }
                        None => None,
                    };
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                        row.get::<_, Option<i64>>(2)?.unwrap_or(0),
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<i64>>(4)?,
                        input_ids_json,
                        row.get::<_, String>(6)?,
                        mask_rel,
                        params_json,
                        row.get::<_, String>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<String>>(11)?,
                        row.get::<_, String>(12)?,
                        row.get::<_, String>(13)?,
                        row.get::<_, i64>(14)?,
                        row.get::<_, Option<i64>>(15)?,
                        output,
                    ))
                },
            )
            .optional()?;

        let Some((
            id,
            session_id,
            seq,
            parent_node_id,
            parent_seq,
            input_ids_json,
            prompt,
            mask_rel,
            params_json,
            status,
            error_code,
            error_message,
            provider,
            model,
            created_at,
            finished_at,
            output,
        )) = row_opt
        else {
            return Ok(None);
        };

        let asset_ids: Vec<String> = input_ids_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();

        let mut input_assets = Vec::new();
        for aid in asset_ids {
            if let Some(asset) = conn
                .query_row(
                    "SELECT id, name, path, thumb_path, sha256, width, height, imported_at
                     FROM asset WHERE id = ?1",
                    params![aid],
                    |row| {
                        let rel_path: String = row.get(2)?;
                        let rel_thumb: String = row.get(3)?;
                        Ok(Asset {
                            id: row.get(0)?,
                            name: row.get(1)?,
                            path: self.resolve_path(&rel_path).to_string_lossy().to_string(),
                            thumb_path: self.resolve_path(&rel_thumb).to_string_lossy().to_string(),
                            sha256: row.get(4)?,
                            width: row.get(5)?,
                            height: row.get(6)?,
                            imported_at: row.get(7)?,
                        })
                    },
                )
                .optional()?
            {
                input_assets.push(asset);
            }
        }

        let params: NodeParams = serde_json::from_str(&params_json).unwrap_or_default();
        let has_mask = mask_rel.is_some();
        let mask_path = mask_rel.map(|r| self.resolve_path(&r).to_string_lossy().to_string());

        Ok(Some(TaskNode {
            id,
            session_id,
            seq,
            parent_node_id,
            parent_seq,
            input_assets,
            prompt,
            has_mask,
            mask_path,
            params,
            status,
            error_code,
            error_message,
            provider,
            model,
            created_at,
            finished_at,
            output,
        }))
    }

    pub fn reopen_node_for_retry(
        &self,
        node_id: &str,
        model: &str,
    ) -> Result<TaskNode, StorageError> {
        let existing = self
            .get_node(node_id)?
            .ok_or_else(|| StorageError::Validation("要重试的任务节点不存在".to_string()))?;

        if existing.status != "failed" && existing.status != "canceled" {
            return Err(StorageError::Validation(
                "仅支持对失败或已停止的节点发起重试".to_string(),
            ));
        }

        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let active_count: i64 = conn.query_row(
            "SELECT COUNT(1) FROM edit
             WHERE session_id = ?1 AND id != ?2 AND status IN ('queued', 'running')",
            params![existing.session_id, node_id],
            |row| row.get(0),
        )?;
        if active_count > 0 {
            return Err(StorageError::Validation(
                "当前会话有正在执行的任务节点，请等待完成或手动停止后再重试".to_string(),
            ));
        }

        let now = Self::now_ms();
        conn.execute(
            "UPDATE edit
             SET status = 'running', error_code = NULL, error_message = NULL,
                 finished_at = NULL, model = ?1
             WHERE id = ?2",
            params![model, node_id],
        )?;
        let next_title = derive_session_title(&existing.prompt);
        conn.execute(
            "UPDATE session SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![next_title, now, existing.session_id],
        )?;
        drop(conn);

        self.get_node(node_id)?
            .ok_or_else(|| StorageError::Validation("重置节点后读取失败".to_string()))
    }

    pub fn mark_node_canceled(&self, node_id: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let now = Self::now_ms();
        conn.execute(
            "UPDATE edit SET status = 'canceled', finished_at = ?1
             WHERE id = ?2 AND status IN ('queued', 'running')",
            params![now, node_id],
        )?;
        Ok(())
    }

    pub fn mark_node_failed(
        &self,
        node_id: &str,
        code: &str,
        message: &str,
    ) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let now = Self::now_ms();
        conn.execute(
            "UPDATE edit
             SET status = 'failed', error_code = ?1, error_message = ?2, finished_at = ?3
             WHERE id = ?4",
            params![code, message, now, node_id],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn complete_node_with_output(
        &self,
        node_id: &str,
        image_bytes: &[u8],
        ext: &str,
        width: u32,
        height: u32,
        latency_ms: i64,
        cost_usd: Option<f64>,
    ) -> Result<TaskNode, StorageError> {
        let version_id = Uuid::new_v4().to_string();
        let rel_path = format!("versions/{version_id}.{ext}");
        fs::write(self.data_dir.join(&rel_path), image_bytes)?;

        let now = Self::now_ms();
        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            conn.execute(
                "INSERT OR REPLACE INTO version (id, edit_id, path, width, height, latency_ms, cost_usd, accepted, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
                params![version_id, node_id, rel_path, width, height, latency_ms, cost_usd, now],
            )?;
            conn.execute(
                "UPDATE edit SET status = 'succeeded', finished_at = ?1 WHERE id = ?2",
                params![now, node_id],
            )?;
        }

        self.get_node(node_id)?
            .ok_or_else(|| StorageError::Validation("更新完成状态后读取节点失败".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_storage() -> Storage {
        let dir = std::env::temp_dir().join(format!("photnt-test-{}", Uuid::new_v4()));
        Storage::open_in_memory(dir).expect("open in-memory storage")
    }

    #[test]
    fn session_node_serial_lock_and_lineage() {
        let storage = temp_storage();
        let session = storage
            .create_session(Some("秋季卫衣精修".to_string()))
            .expect("create session");

        let n1 = storage
            .create_session_node(
                &session.id,
                None,
                &[],
                "深炭灰卫衣",
                None,
                &NodeParams::default(),
                "openai",
                "gpt-image-1",
            )
            .expect("create node #1");
        assert_eq!(n1.seq, 1);
        assert_eq!(n1.status, "running");

        // 会话单活锁：#1 运行中时禁止提交 #2
        let blocked = storage.create_session_node(
            &session.id,
            None,
            &[],
            "并发任务应被拦截",
            None,
            &NodeParams::default(),
            "openai",
            "gpt-image-1",
        );
        assert!(blocked.is_err());

        // 完成 #1 后解锁
        let done_n1 = storage
            .complete_node_with_output(&n1.id, b"fake-png", "png", 1024, 1024, 1200, Some(0.04))
            .expect("complete #1");
        assert_eq!(done_n1.status, "succeeded");
        assert!(done_n1.output.is_some());

        // 基于 #1 二次创作生成 #2
        let n2 = storage
            .create_session_node(
                &session.id,
                Some(&n1.id),
                &[],
                "背景改为极简水泥墙",
                None,
                &NodeParams::default(),
                "openai",
                "gpt-image-1",
            )
            .expect("create node #2 remix");
        assert_eq!(n2.seq, 2);
        assert_eq!(n2.parent_node_id.as_deref(), Some(n1.id.as_str()));
        assert_eq!(n2.parent_seq, Some(1));

        let nodes = storage.list_session_nodes(&session.id).expect("list nodes");
        assert_eq!(nodes.len(), 2);
        assert_eq!(nodes[0].seq, 1);
        assert_eq!(nodes[1].seq, 2);

        // 会话标题应自动更新为最后一次提交的提示词
        let sessions = storage.list_sessions().expect("list sessions");
        assert_eq!(sessions[0].title, "背景改为极简水泥墙");

        // 失败后就地重试：复用同一节点 ID 与 seq，不新建节点
        storage
            .mark_node_failed(&n2.id, "UPSTREAM", "timeout")
            .expect("mark #2 failed");
        let retried = storage
            .reopen_node_for_retry(&n2.id, "gpt-image-1")
            .expect("reopen #2");
        assert_eq!(retried.id, n2.id);
        assert_eq!(retried.seq, 2);
        assert_eq!(retried.status, "running");
        assert!(retried.error_code.is_none());
        assert_eq!(storage.list_session_nodes(&session.id).unwrap().len(), 2);
    }
}
