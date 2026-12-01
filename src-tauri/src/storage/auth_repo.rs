use rusqlite::{params, OptionalExtension};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::models::AuthUser;
use crate::storage::{Storage, StorageError};

const CURRENT_USER_KV_KEY: &str = "auth_current_user";
const HASH_ROUNDS: usize = 10_000;

fn hash_password(password: &str, salt: &str) -> String {
    let mut current = format!("{salt}:{password}").into_bytes();
    for _ in 0..HASH_ROUNDS {
        let mut hasher = Sha256::new();
        hasher.update(&current);
        hasher.update(salt.as_bytes());
        current = hasher.finalize().to_vec();
    }
    let mut hex = String::with_capacity(current.len() * 2);
    for b in current {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn validate_credentials(username: &str, password: &str) -> Result<(String, String), String> {
    let trimmed_user = username.trim();
    if trimmed_user.chars().count() < 3 || trimmed_user.chars().count() > 128 {
        return Err("账号/邮箱长度需在 3 到 128 个字符之间".to_string());
    }
    if password.chars().count() < 6 || password.chars().count() > 128 {
        return Err("密码长度需在 6 到 128 个字符之间".to_string());
    }
    Ok((trimmed_user.to_string(), password.to_string()))
}

impl Storage {
    pub fn ensure_user_table(&self) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS user (
               id TEXT PRIMARY KEY,
               username TEXT NOT NULL UNIQUE,
               password_salt TEXT NOT NULL,
               password_hash TEXT NOT NULL,
               created_at INTEGER NOT NULL
             );",
        )?;
        Ok(())
    }

    pub fn get_current_user(&self) -> Result<Option<AuthUser>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_kv WHERE key = ?1",
                params![CURRENT_USER_KV_KEY],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).ok()),
            None => Ok(None),
        }
    }

    pub fn set_current_user(&self, user: Option<&AuthUser>) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        match user {
            Some(u) => {
                let json = serde_json::to_string(u)?;
                let now = Self::now_ms();
                conn.execute(
                    "INSERT INTO app_kv (key, value_json, updated_at)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                    params![CURRENT_USER_KV_KEY, json, now],
                )?;
            }
            None => {
                conn.execute(
                    "DELETE FROM app_kv WHERE key = ?1",
                    params![CURRENT_USER_KV_KEY],
                )?;
            }
        }
        Ok(())
    }

    pub fn register_local_user(
        &self,
        username: &str,
        password: &str,
    ) -> Result<AuthUser, StorageError> {
        let (clean_user, clean_pass) =
            validate_credentials(username, password).map_err(StorageError::Validation)?;

        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let exists: i64 = conn.query_row(
            "SELECT COUNT(1) FROM user WHERE username = ?1",
            params![clean_user],
            |row| row.get(0),
        )?;
        if exists > 0 {
            return Err(StorageError::Validation(
                "该账号已存在，请直接登录或更换账号".to_string(),
            ));
        }

        let id = Uuid::new_v4().to_string();
        let salt = Uuid::new_v4().simple().to_string();
        let hash = hash_password(&clean_pass, &salt);
        let now = Self::now_ms();

        conn.execute(
            "INSERT INTO user (id, username, password_salt, password_hash, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, clean_user, salt, hash, now],
        )?;
        drop(conn);

        let user = AuthUser {
            id,
            email: clean_user.clone(),
            username: clean_user,
            role: "user".to_string(),
            balance: 0.0,
            frozen_balance: 0.0,
            concurrency: 2,
            status: "active".to_string(),
            created_at: now,
            auth_mode: "local".to_string(),
        };
        self.set_current_user(Some(&user))?;
        Ok(user)
    }

    pub fn login_local_user(
        &self,
        username: &str,
        password: &str,
    ) -> Result<AuthUser, StorageError> {
        let (clean_user, clean_pass) =
            validate_credentials(username, password).map_err(StorageError::Validation)?;

        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let row = conn
            .query_row(
                "SELECT id, username, password_salt, password_hash, created_at
                 FROM user WHERE username = ?1",
                params![clean_user],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                },
            )
            .optional()?;
        drop(conn);

        let Some((id, uname, salt, expected_hash, created_at)) = row else {
            return Err(StorageError::Validation("账号或密码错误".to_string()));
        };

        let actual_hash = hash_password(&clean_pass, &salt);
        if !constant_time_eq(&actual_hash, &expected_hash) {
            return Err(StorageError::Validation("账号或密码错误".to_string()));
        }

        let user = AuthUser {
            id,
            email: uname.clone(),
            username: uname,
            role: "user".to_string(),
            balance: 0.0,
            frozen_balance: 0.0,
            concurrency: 2,
            status: "active".to_string(),
            created_at,
            auth_mode: "local".to_string(),
        };
        self.set_current_user(Some(&user))?;
        Ok(user)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_storage() -> Storage {
        let dir = std::env::temp_dir().join(format!("photnt-auth-test-{}", Uuid::new_v4()));
        Storage::open_in_memory(dir).expect("open in-memory")
    }

    #[test]
    fn register_login_and_logout_local_user() {
        let storage = temp_storage();

        assert!(storage.get_current_user().unwrap().is_none());

        let u = storage
            .register_local_user("alice", "secret123")
            .expect("register");
        assert_eq!(u.username, "alice");
        assert_eq!(
            storage.get_current_user().unwrap().unwrap().username,
            "alice"
        );

        // 重复账号注册应被拦截
        assert!(storage.register_local_user("alice", "otherpass").is_err());

        // 登出后清空当前态
        storage.set_current_user(None).unwrap();
        assert!(storage.get_current_user().unwrap().is_none());

        // 错误密码失败，正确密码成功
        assert!(storage.login_local_user("alice", "wrongpass").is_err());
        let logged = storage
            .login_local_user("alice", "secret123")
            .expect("login ok");
        assert_eq!(logged.id, u.id);
    }
}
