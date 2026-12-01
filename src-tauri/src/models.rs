use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub supports_mask: bool,
    pub supports_transparent: bool,
    pub supports_stream: bool,
    pub max_reference_images: u8,
    pub sizes: Vec<String>,
    pub quality: Vec<String>,
}

impl Default for ProviderCapabilities {
    fn default() -> Self {
        Self {
            supports_mask: true,
            supports_transparent: false,
            supports_stream: false,
            max_reference_images: 16,
            sizes: vec![
                "auto".to_string(),
                "1024x1024".to_string(),
                "1536x1024".to_string(),
                "1024x1536".to_string(),
            ],
            quality: vec![
                "low".to_string(),
                "medium".to_string(),
                "high".to_string(),
                "auto".to_string(),
            ],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPreset {
    pub format: String,
    pub quality: u8,
    pub naming_template: String,
    pub target_dir: Option<String>,
}

impl Default for ExportPreset {
    fn default() -> Self {
        Self {
            format: "png".to_string(),
            quality: 92,
            naming_template: "{session}_{seq}_{spec}".to_string(),
            target_dir: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub base_url: String,
    pub model: String,
    pub timeout_secs: u64,
    pub capabilities: ProviderCapabilities,
    pub export_preset: ExportPreset,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            base_url: "https://api.openai.com/v1".to_string(),
            model: "gpt-image-1".to_string(),
            timeout_secs: 600,
            capabilities: ProviderCapabilities::default(),
            export_preset: ExportPreset::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub title: String,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub node_count: i64,
    pub total_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub path: String,
    pub thumb_path: String,
    pub sha256: String,
    pub width: u32,
    pub height: u32,
    pub imported_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeParams {
    pub size: String,
    pub quality: String,
    pub output_format: String,
    pub paste_back: bool,
    pub feather_px: u32,
}

impl Default for NodeParams {
    fn default() -> Self {
        Self {
            size: "auto".to_string(),
            quality: "medium".to_string(),
            output_format: "png".to_string(),
            paste_back: true,
            feather_px: 12,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeOutput {
    pub version_id: String,
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub latency_ms: Option<i64>,
    pub cost_usd: Option<f64>,
    pub accepted: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskNode {
    pub id: String,
    pub session_id: String,
    pub seq: i64,
    pub parent_node_id: Option<String>,
    pub parent_seq: Option<i64>,
    pub input_assets: Vec<Asset>,
    pub prompt: String,
    pub has_mask: bool,
    pub mask_path: Option<String>,
    pub params: NodeParams,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub provider: String,
    pub model: String,
    pub created_at: i64,
    pub finished_at: Option<i64>,
    pub output: Option<NodeOutput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeSubmitRequest {
    pub session_id: String,
    pub parent_node_id: Option<String>,
    pub input_asset_ids: Vec<String>,
    pub prompt: String,
    pub mask_png: Option<Vec<u8>>,
    pub params: NodeParams,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobProgressEvent {
    pub session_id: String,
    pub node_id: String,
    pub stage: String,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobDoneEvent {
    pub session_id: String,
    pub node: TaskNode,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobErrorEvent {
    pub session_id: String,
    pub node_id: String,
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub spec_json: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSpecTarget {
    pub spec_id: String,
    pub label: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fit_mode: String,
    pub format: String,
    pub quality: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    pub id: String,
    pub name: String,
    pub prompt_template: String,
    pub status: String,
    pub total: i64,
    pub done: i64,
    pub failed: i64,
    pub running: i64,
    pub est_cost_usd: f64,
    pub spent_cost_usd: f64,
    pub cost_cap_usd: f64,
    pub pause_reason: Option<String>,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchUnit {
    pub id: String,
    pub batch_id: String,
    pub seq: i64,
    pub asset: Option<Asset>,
    pub spec_id: String,
    pub prompt: String,
    pub params: NodeParams,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub model: String,
    pub created_at: i64,
    pub finished_at: Option<i64>,
    pub output: Option<NodeOutput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateRequest {
    pub name: String,
    pub asset_ids: Vec<String>,
    pub prompt_templates: Vec<String>,
    pub specs: Vec<BatchSpecTarget>,
    pub params: NodeParams,
    pub cost_cap_usd: f64,
    pub max_units: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreatedResponse {
    pub batch: BatchSummary,
    pub units: Vec<BatchUnit>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchExportResult {
    pub target_dir: String,
    pub exported_count: usize,
    pub report_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchEventPayload {
    pub batch: BatchSummary,
    pub unit_id: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueJobItem {
    pub id: String,
    pub kind: String,
    pub parent_id: String,
    pub parent_title: String,
    pub seq: i64,
    pub prompt: String,
    pub status: String,
    pub model: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub cost_usd: Option<f64>,
    pub latency_ms: Option<i64>,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}
