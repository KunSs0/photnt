use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tauri::async_runtime::JoinHandle;
use tokio::sync::{Mutex as AsyncMutex, Semaphore};

use crate::models::SubServiceStatus;

/// 全局并发闸门、会话单活控制器、认证单飞刷新锁与实时子服务状态（不持久化）
pub struct JobRuntime {
    semaphore: Arc<Semaphore>,
    active_handles: Mutex<HashMap<String, JoinHandle<()>>>,
    auth_refresh_lock: Arc<AsyncMutex<()>>,
    key_ensure_lock: Arc<AsyncMutex<()>>,
    service_status: Mutex<SubServiceStatus>,
}

impl JobRuntime {
    pub fn new(max_concurrency: usize) -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(max_concurrency)),
            active_handles: Mutex::new(HashMap::new()),
            auth_refresh_lock: Arc::new(AsyncMutex::new(())),
            key_ensure_lock: Arc::new(AsyncMutex::new(())),
            service_status: Mutex::new(SubServiceStatus::ready()),
        }
    }

    pub fn auth_refresh_lock(&self) -> Arc<AsyncMutex<()>> {
        Arc::clone(&self.auth_refresh_lock)
    }

    pub fn key_ensure_lock(&self) -> Arc<AsyncMutex<()>> {
        Arc::clone(&self.key_ensure_lock)
    }

    pub fn get_service_status(&self) -> SubServiceStatus {
        self.service_status
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| SubServiceStatus::ready())
    }

    pub fn set_service_status(&self, status: SubServiceStatus) {
        if let Ok(mut guard) = self.service_status.lock() {
            *guard = status;
        }
    }

    pub fn semaphore(&self) -> Arc<Semaphore> {
        Arc::clone(&self.semaphore)
    }

    pub fn register_handle(&self, node_id: String, handle: JoinHandle<()>) {
        if let Ok(mut guard) = self.active_handles.lock() {
            guard.insert(node_id, handle);
        }
    }

    pub fn unregister(&self, node_id: &str) {
        if let Ok(mut guard) = self.active_handles.lock() {
            guard.remove(node_id);
        }
    }

    pub fn abort(&self, node_id: &str) -> bool {
        if let Ok(mut guard) = self.active_handles.lock() {
            if let Some(handle) = guard.remove(node_id) {
                handle.abort();
                return true;
            }
        }
        false
    }
}

impl Default for JobRuntime {
    fn default() -> Self {
        Self::new(2)
    }
}
