use std::time::{Duration, Instant};

use base64::Engine;
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};

use crate::models::NodeParams;
use crate::upstream::errors::UpstreamError;
use crate::upstream::retouch_skills::find_retouch_skill;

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

fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a.max(1)
}

fn round_to_multiple_of_16(val: f64) -> u32 {
    let rounded = ((val / 16.0).round() as i64 * 16).max(512);
    rounded as u32
}

/// 解析发送给上游 `/images/edits` 的 `(primary_size, fallback_size)`：
/// - 若用户主动指定了非 `auto` 尺寸，则原样使用，不做覆盖；
/// - 若为 `auto` 且有主参考图宽高：
///   1) `primary_size` 计算与原图一致的精确等比尺寸（长边 1536，宽/高对齐 16 的倍数，例如 3:4 -> `1152x1536`、16:9 -> `1536x864`）；
///   2) `fallback_size` 为同方向的 OpenAI 标准枚举尺寸（竖图 `1024x1536`、横图 `1536x1024`、方图 `1024x1024`），用于上游只认标准枚举时的 400/422 自动无缝降级。
pub fn resolve_request_sizes(
    params: &NodeParams,
    primary_ref_dims: Option<(u32, u32)>,
) -> (Option<String>, Option<String>) {
    let raw = params.size.trim();
    if !raw.eq_ignore_ascii_case("auto") {
        if raw.is_empty() {
            return (None, None);
        }
        return (Some(raw.to_string()), None);
    }

    let Some((w, h)) = primary_ref_dims else {
        return (None, None);
    };
    if w == 0 || h == 0 {
        return (None, None);
    }

    let ratio = w as f64 / h as f64;
    // 接近 1:1 的方形图直接使用标准 1024x1024
    if (0.94..=1.06).contains(&ratio) {
        return (Some("1024x1024".to_string()), None);
    }

    let (exact_w, exact_h, fallback) = if w > h {
        let ew = 1536_u32;
        let eh = round_to_multiple_of_16(1536.0 / ratio).min(1536);
        (ew, eh, "1536x1024")
    } else {
        let eh = 1536_u32;
        let ew = round_to_multiple_of_16(1536.0 * ratio).min(1536);
        (ew, eh, "1024x1536")
    };

    let primary = format!("{exact_w}x{exact_h}");
    if primary == fallback {
        (Some(primary), None)
    } else {
        (Some(primary), Some(fallback.to_string()))
    }
}

/// 构造实际发往上游模型的提示词（不污染数据库中展示给用户的原文）：
/// 1. 若选中内置修图 Skill，注入对应专业修图规范与约束；
/// 2. 若存在参考图：始终约束无明确要求时不得改变人物/生物/物件比例；
/// 3. 若存在参考图且输出尺寸为 `auto`：同时约束输出画幅宽高比与方向严格匹配主参考图。
pub fn build_effective_prompt(
    user_prompt: &str,
    params: &NodeParams,
    primary_ref_dims: Option<(u32, u32)>,
) -> String {
    let trimmed = user_prompt.trim();
    let mut sections: Vec<String> = Vec::with_capacity(3);
    if !trimmed.is_empty() {
        sections.push(trimmed.to_string());
    }

    if let Some(ref skill_id) = params.skill_id {
        if let Some(skill) = find_retouch_skill(skill_id) {
            sections.push(format!(
                "[Retouch Skill: {}] {}",
                skill.name, skill.system_instruction
            ));
        }
    }

    if let Some((w, h)) = primary_ref_dims {
        if w > 0 && h > 0 {
            let mut rules: Vec<String> = Vec::with_capacity(2);

            if params.size.trim().eq_ignore_ascii_case("auto") {
                let g = gcd(w, h);
                let rw = w / g;
                let rh = h / g;
                let ratio_desc = if rw <= 32 && rh <= 32 {
                    format!("{rw}:{rh}")
                } else {
                    format!("{w}:{h} (~{:.2}:1)", w as f64 / h as f64)
                };
                let orientation = if w > h {
                    "landscape"
                } else if h > w {
                    "portrait"
                } else {
                    "square"
                };
                rules.push(format!(
                    "The output image MUST strictly preserve the exact aspect ratio and orientation of the primary reference image ({w}x{h}, aspect ratio {ratio_desc}, {orientation}). Do not crop, pad, stretch, or alter the canvas proportions."
                ));
            }

            rules.push(
                "Unless explicitly requested by the user prompt, do NOT alter the scale, relative sizes, or proportions of any people, creatures, or objects in the reference image(s) (no unintended resizing, stretching, or distortion)."
                    .to_string(),
            );

            sections.push(format!("[System Requirement] {}", rules.join(" ")));
        }
    }

    sections.join("\n\n")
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
            .map_err(|_| UpstreamError::Network("网络客户端初始化失败".to_string()))?;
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
            .map_err(|_| UpstreamError::Network("服务连接超时或网络不可达".to_string()))?;

        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|_| UpstreamError::Network("读取服务响应失败".to_string()))?;
        let latency_ms = start.elapsed().as_millis() as i64;

        if !status.is_success() {
            return Err(UpstreamError::from_status(status.as_u16(), &text));
        }

        let model_available = serde_json::from_str::<ModelsListResponse>(&text)
            .ok()
            .and_then(|list| list.data)
            .map(|items| items.iter().any(|m| m.id == self.model));

        let message = match model_available {
            Some(true) => format!("服务连接正常，模型 {} 可用", self.model),
            Some(false) => format!("服务连接正常（当前模型：{}）", self.model),
            None => "服务连接正常".to_string(),
        };

        Ok(ProbeResult {
            ok: true,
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
            .map_err(|_| {
                UpstreamError::Network("服务连接失败，请检查网络或稍后重试".to_string())
            })?;

        self.decode_response(resp, start).await
    }

    pub async fn edit_single(
        &self,
        images: &[(String, Vec<u8>)],
        mask_png: Option<&[u8]>,
        prompt: &str,
        params: &NodeParams,
        primary_ref_dims: Option<(u32, u32)>,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        let (primary_size, fallback_size) = resolve_request_sizes(params, primary_ref_dims);

        match self
            .edit_single_with_retry(images, mask_png, prompt, params, primary_size.as_deref())
            .await
        {
            Ok(res) => Ok(res),
            Err(UpstreamError::Upstream {
                status: 400 | 422, ..
            }) if fallback_size.is_some() => {
                // 若上游不接受自定义等比分辨率（例如仅认 OpenAI 固定枚举），自动无缝降级为同方向标准枚举尺寸重试
                self.edit_single_with_retry(
                    images,
                    mask_png,
                    prompt,
                    params,
                    fallback_size.as_deref(),
                )
                .await
            }
            Err(err) => Err(err),
        }
    }

    async fn edit_single_with_retry(
        &self,
        images: &[(String, Vec<u8>)],
        mask_png: Option<&[u8]>,
        prompt: &str,
        params: &NodeParams,
        resolved_size: Option<&str>,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        const BACKOFF_SECS: [u64; 3] = [1, 3, 7];

        for delay in BACKOFF_SECS {
            match self
                .edit_single_once(images, mask_png, prompt, params, resolved_size)
                .await
            {
                Ok(res) => return Ok(res),
                Err(err) if err.retryable() => {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
                Err(err) => return Err(err),
            }
        }

        self.edit_single_once(images, mask_png, prompt, params, resolved_size)
            .await
    }

    async fn edit_single_once(
        &self,
        images: &[(String, Vec<u8>)],
        mask_png: Option<&[u8]>,
        prompt: &str,
        params: &NodeParams,
        resolved_size: Option<&str>,
    ) -> Result<ImageOutputPayload, UpstreamError> {
        let start = Instant::now();
        let url = format!("{}/images/edits", self.base_url);

        let mut form = Form::new()
            .text("model", self.model.clone())
            .text("prompt", prompt.to_string())
            .text("n", "1");

        if let Some(sz) = resolved_size {
            form = form.text("size", sz.to_string());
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
            .map_err(|_| {
                UpstreamError::Network("服务连接失败，请检查网络或稍后重试".to_string())
            })?;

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
            .map_err(|_| UpstreamError::Network("读取服务响应失败".to_string()))?;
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
                .map_err(|_| UpstreamError::Network("下载生成图片失败".to_string()))?;
            if !dl.status().is_success() {
                return Err(UpstreamError::Upstream {
                    status: dl.status().as_u16(),
                    message: "下载生成结果图片失败".to_string(),
                });
            }
            dl.bytes()
                .await
                .map_err(|_| UpstreamError::Network("读取生成图片数据失败".to_string()))?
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

    #[test]
    fn appends_aspect_ratio_system_prompt_only_when_auto_with_ref_image() {
        let auto_params = NodeParams {
            size: "auto".to_string(),
            ..NodeParams::default()
        };
        let prompt = build_effective_prompt("换成深灰影棚背景", &auto_params, Some((1200, 1600)));
        assert!(prompt.starts_with("换成深灰影棚背景"));
        assert!(prompt.contains("1200x1600"));
        assert!(prompt.contains("3:4"));
        assert!(prompt.contains("portrait"));
        assert!(prompt.contains("people, creatures, or objects"));

        let landscape = build_effective_prompt("增强质感", &auto_params, Some((1920, 1080)));
        assert!(landscape.contains("16:9"));
        assert!(landscape.contains("landscape"));
        assert!(landscape.contains("people, creatures, or objects"));

        // 无参考图不附加任何参考图约束
        let no_ref = build_effective_prompt("画一只猫", &auto_params, None);
        assert_eq!(no_ref, "画一只猫");

        // 主动指定尺寸（非 auto）时不附加画幅比例约束，但仍保留人物/生物/物件比例保护约束
        let fixed_params = NodeParams {
            size: "1024x1024".to_string(),
            ..NodeParams::default()
        };
        let fixed = build_effective_prompt("换成深灰影棚背景", &fixed_params, Some((1200, 1600)));
        assert!(fixed.starts_with("换成深灰影棚背景"));
        assert!(!fixed.contains("1200x1600"));
        assert!(!fixed.contains("aspect ratio 3:4"));
        assert!(fixed.contains("people, creatures, or objects"));

        // 选中内置修图 Skill 时自动注入专业规范
        let skill_params = NodeParams {
            size: "auto".to_string(),
            skill_id: Some("portrait-retouch".to_string()),
            ..NodeParams::default()
        };
        let with_skill = build_effective_prompt("轻轻提亮眼底", &skill_params, Some((1000, 1500)));
        assert!(with_skill.contains("[Retouch Skill: 自然人像精修]"));
        assert!(with_skill.contains("identity-preserving"));
        assert!(with_skill.contains("2:3"));
        assert!(with_skill.contains("people, creatures, or objects"));
    }

    #[test]
    fn resolves_exact_aspect_size_and_fallback_for_auto_mode() {
        let auto_params = NodeParams {
            size: "auto".to_string(),
            ..NodeParams::default()
        };
        // 3:4 竖图（如富士原片 8736x11648）-> 精确 1152x1536，降级 1024x1536
        assert_eq!(
            resolve_request_sizes(&auto_params, Some((8736, 11648))),
            (Some("1152x1536".to_string()), Some("1024x1536".to_string()))
        );
        // 16:9 横图 -> 精确 1536x864，降级 1536x1024
        assert_eq!(
            resolve_request_sizes(&auto_params, Some((1920, 1080))),
            (Some("1536x864".to_string()), Some("1536x1024".to_string()))
        );
        // 3:2 横图直接命中标准枚举，无需降级
        assert_eq!(
            resolve_request_sizes(&auto_params, Some((3000, 2000))),
            (Some("1536x1024".to_string()), None)
        );
        // 1:1 方形图 -> 1024x1024
        assert_eq!(
            resolve_request_sizes(&auto_params, Some((2000, 2000))),
            (Some("1024x1024".to_string()), None)
        );
        // 主动指定尺寸（非 auto）原样透传
        let fixed_params = NodeParams {
            size: "1024x1024".to_string(),
            ..NodeParams::default()
        };
        assert_eq!(
            resolve_request_sizes(&fixed_params, Some((8736, 11648))),
            (Some("1024x1024".to_string()), None)
        );
    }
}
