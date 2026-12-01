use std::time::{Duration, Instant};

use base64::Engine;
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};

use crate::models::NodeParams;
use crate::upstream::errors::UpstreamError;

#[derive(Debug, Clone)]
pub struct ImageOutputPayload {
    pub bytes: Vec<u8>,
    pub latency_ms: i64,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    pub endpoint: String,
    pub latency_ms: i64,
    pub model_available: Option<bool>,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct ApiImageResponse {
    data: Vec<ApiImageItem>,
}

#[derive(Debug, Deserialize)]
struct ApiImageItem {
    b64_json: Option<String>,
    url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModelsListResponse {
    data: Option<Vec<ModelItem>>,
}

#[derive(Debug, Deserialize)]
struct ModelItem {
    id: String,
}

pub fn validate_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Base URL 仅支持 http:// 或 https:// 协议".to_string());
    }
    let without_trailing = trimmed.trim_end_matches('/');
    if without_trailing.len() <= "https://".len() {
        return Err("Base URL 不完整".to_string());
    }
    Ok(without_trailing.to_string())
}

/// 标准化 OpenAI 兼容端点：未显式带版本段（如 `/v1`）时自动补 `/v1`
pub fn normalize_api_base(raw: &str) -> Result<String, String> {
    let clean = validate_base_url(raw)?;
    let path_part = clean
        .split_once("://")
        .map(|(_, rest)| rest.split_once('/').map(|(_, p)| p).unwrap_or(""))
        .unwrap_or("");
    if path_part.is_empty() {
        Ok(format!("{clean}/v1"))
    } else {
        Ok(clean)
    }
}

pub struct OpenAiImagesClient {
    http: reqwest::Client,
    base_url: String,
    api_key: String,
    model: String,
}

impl OpenAiImagesClient {
    pub fn new(
        base_url: &str,
        api_key: String,
        model: String,
        timeout_secs: u64,
    ) -> Result<Self, UpstreamError> {
        let normalized = normalize_api_base(base_url).map_err(UpstreamError::InvalidResponse)?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(timeout_secs.max(30)))
            .build()
            .map_err(|e| UpstreamError::Network(e.to_string()))?;
        Ok(Self {
            http,
            base_url: normalized,
            api_key,
            model,
        })
    }

    /// 轻量连通性探测（GET /models），不消耗生图额度
    pub async fn probe(&self) -> Result<ProbeResult, UpstreamError> {
        let start = Instant::now();
        let url = format!("{}/models", self.base_url);
        let resp = self
            .http
            .get(&url)
            .bearer_auth(&self.api_key)
            .send()
            .await
            .map_err(|e| UpstreamError::Network(e.to_string()))?;

        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| UpstreamError::Network(e.to_string()))?;
        let latency_ms = start.elapsed().as_millis() as i64;

        if !status.is_success() {
            return Err(UpstreamError::from_status(status.as_u16(), &text));
        }

        let model_available = serde_json::from_str::<ModelsListResponse>(&text)
            .ok()
            .and_then(|list| list.data)
            .map(|items| items.iter().any(|m| m.id == self.model));

        let message = match model_available {
            Some(true) => format!("连接正常，模型 {} 可用", self.model),
            Some(false) => format!(
                "连接正常，但 /models 列表中未找到 {}（部分中转仍可直接调用）",
                self.model
            ),
            None => "连接正常，接口已响应".to_string(),
        };

        Ok(ProbeResult {
            ok: true,
            endpoint: self.base_url.clone(),
            latency_ms,
            model_available,
            message,
        })
    }

    pub async fn generate_single(
        &self,
        prompt: &str,
        params: &NodeParams,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        const BACKOFF_SECS: [u64; 3] = [1, 3, 7];

        for delay in BACKOFF_SECS {
            match self.generate_single_once(prompt, params).await {
                Ok(res) => return Ok(res),
                Err(err) if err.retryable() => {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
                Err(err) => return Err(err),
            }
        }

        self.generate_single_once(prompt, params).await
    }

    async fn generate_single_once(
        &self,
        prompt: &str,
        params: &NodeParams,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        let start = Instant::now();
        let url = format!("{}/images/generations", self.base_url);
        let mut body = serde_json::json!({
            "model": self.model,
            "prompt": prompt,
            "n": 1,
        });
        if params.size != "auto" {
            body["size"] = serde_json::Value::String(params.size.clone());
        }
        if params.quality != "auto" {
            body["quality"] = serde_json::Value::String(params.quality.clone());
        }

        let resp = self
            .http
            .post(&url)
            .bearer_auth(&self.api_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| UpstreamError::Network(e.to_string()))?;

        self.decode_response(resp, start).await
    }

    pub async fn edit_single(
        &self,
        images: Vec<(String, Vec<u8>)>,
        mask_png: Option<Vec<u8>>,
        prompt: &str,
        params: &NodeParams,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        const BACKOFF_SECS: [u64; 3] = [1, 3, 7];

        for delay in BACKOFF_SECS {
            match self
                .edit_single_once(&images, mask_png.as_deref(), prompt, params)
                .await
            {
                Ok(res) => return Ok(res),
                Err(err) if err.retryable() => {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
                Err(err) => return Err(err),
            }
        }

        self.edit_single_once(&images, mask_png.as_deref(), prompt, params)
            .await
    }

    async fn edit_single_once(
        &self,
        images: &[(String, Vec<u8>)],
        mask_png: Option<&[u8]>,
        prompt: &str,
        params: &NodeParams,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        let start = Instant::now();
        let url = format!("{}/images/edits", self.base_url);

        let mut form = Form::new()
            .text("model", self.model.clone())
            .text("prompt", prompt.to_string())
            .text("n", "1");

        if params.size != "auto" {
            form = form.text("size", params.size.clone());
        }
        if params.quality != "auto" {
            form = form.text("quality", params.quality.clone());
        }

        let field_name = if images.len() > 1 { "image[]" } else { "image" };
        for (idx, (filename, bytes)) in images.iter().enumerate() {
            let safe_name = if filename.is_empty() {
                format!("input_{idx}.png")
            } else {
                filename.clone()
            };
            let part = Part::bytes(bytes.clone())
                .file_name(safe_name)
                .mime_str("image/png")
                .map_err(|e| UpstreamError::InvalidResponse(e.to_string()))?;
            form = form.part(field_name.to_string(), part);
        }

        if let Some(mask_bytes) = mask_png {
            let part = Part::bytes(mask_bytes.to_vec())
                .file_name("mask.png")
                .mime_str("image/png")
                .map_err(|e| UpstreamError::InvalidResponse(e.to_string()))?;
            form = form.part("mask", part);
        }

        let resp = self
            .http
            .post(&url)
            .bearer_auth(&self.api_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| UpstreamError::Network(e.to_string()))?;

        self.decode_response(resp, start).await
    }

    async fn decode_response(
        &self,
        resp: reqwest::Response,
        start: Instant,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| UpstreamError::Network(e.to_string()))?;
        if !status.is_success() {
            return Err(UpstreamError::from_status(status.as_u16(), &text));
        }

        let parsed: ApiImageResponse = serde_json::from_str(&text)
            .map_err(|e| UpstreamError::InvalidResponse(e.to_string()))?;
        let first = parsed
            .data
            .into_iter()
            .next()
            .ok_or_else(|| UpstreamError::InvalidResponse("上游返回 data 为空".to_string()))?;

        let bytes = if let Some(b64) = first.b64_json {
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| UpstreamError::InvalidResponse(e.to_string()))?
        } else if let Some(img_url) = first.url {
            let dl = self
                .http
                .get(&img_url)
                .send()
                .await
                .map_err(|e| UpstreamError::Network(e.to_string()))?;
            if !dl.status().is_success() {
                return Err(UpstreamError::Upstream {
                    status: dl.status().as_u16(),
                    message: "下载生成结果图片失败".to_string(),
                });
            }
            dl.bytes()
                .await
                .map_err(|e| UpstreamError::Network(e.to_string()))?
                .to_vec()
        } else {
            return Err(UpstreamError::InvalidResponse(
                "响应既无 b64_json 也无 url".to_string(),
            ));
        };

        Ok(ImageOutputPayload {
            bytes,
            latency_ms: start.elapsed().as_millis() as i64,
            cost_usd: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_openai_base_url() {
        assert_eq!(
            normalize_api_base("https://api.openai.com/").unwrap(),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            normalize_api_base("https://relay.example.com/v1/").unwrap(),
            "https://relay.example.com/v1"
        );
        assert!(normalize_api_base("file:///etc/passwd").is_err());
    }
}
