use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tauri::async_runtime::JoinHandle;
use tokio::sync::Semaphore;

/// 全局并发闸门与会话内单活任务控制器
pub struct JobRuntime {
    semaphore: Arc<Semaphore>,
    active_handles: Mutex<HashMap<String, JoinHandle<()>>>,
}

impl JobRuntime {
    pub fn new(max_concurrency: usize) -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(max_concurrency)),
            active_handles: Mutex::new(HashMap::new()),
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
