use thiserror::Error;

#[derive(Debug, Error)]
pub enum UpstreamError {
    #[error("认证失败，请检查 API Key")]
    Auth,
    #[error("权限不足或额度受限")]
    Forbidden,
    #[error("模型不存在或中转未开放该端点")]
    ModelNotFound,
    #[error("请求体过大，请降低上传分辨率或减少参考图数量")]
    PayloadTooLarge,
    #[error("触发上游限流，请稍后重试")]
    RateLimit,
    #[error("内容策略拦截: {0}")]
    ContentPolicy(String),
    #[error("上游服务异常 ({status}): {message}")]
    Upstream { status: u16, message: String },
    #[error("网络请求失败: {0}")]
    Network(String),
    #[error("响应解析失败: {0}")]
    InvalidResponse(String),
}

impl UpstreamError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Auth => "AUTH",
            Self::Forbidden => "FORBIDDEN",
            Self::ModelNotFound => "MODEL_NOT_FOUND",
            Self::PayloadTooLarge => "PAYLOAD_TOO_LARGE",
            Self::RateLimit => "RATE_LIMIT",
            Self::ContentPolicy(_) => "CONTENT_POLICY",
            Self::Upstream { .. } => "UPSTREAM",
            Self::Network(_) => "NETWORK",
            Self::InvalidResponse(_) => "INVALID_RESPONSE",
        }
    }

    pub fn retryable(&self) -> bool {
        matches!(
            self,
            Self::RateLimit | Self::Upstream { .. } | Self::Network(_)
        )
    }

    pub fn from_status(status: u16, body: &str) -> Self {
        let lower = body.to_ascii_lowercase();
        if lower.contains("moderation_blocked") || lower.contains("content_policy") {
            return Self::ContentPolicy(body.chars().take(240).collect());
        }
        match status {
            401 => Self::Auth,
            403 => Self::Forbidden,
            404 => Self::ModelNotFound,
            413 => Self::PayloadTooLarge,
            429 => Self::RateLimit,
            s if s >= 500 => Self::Upstream {
                status: s,
                message: body.chars().take(240).collect(),
            },
            s => Self::Upstream {
                status: s,
                message: body.chars().take(240).collect(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_http_status_and_retryable() {
        let e401 = UpstreamError::from_status(401, "unauthorized");
        assert_eq!(e401.code(), "AUTH");
        assert!(!e401.retryable());

        let e429 = UpstreamError::from_status(429, "rate limit");
        assert_eq!(e429.code(), "RATE_LIMIT");
        assert!(e429.retryable());

        let policy = UpstreamError::from_status(400, r#"{"error":{"code":"moderation_blocked"}}"#);
        assert_eq!(policy.code(), "CONTENT_POLICY");
        assert!(!policy.retryable());
    }
}
