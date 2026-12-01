use thiserror::Error;

#[derive(Debug, Error)]
pub enum UpstreamError {
    #[error("服务授权已失效，请稍后重试或重新登录")]
    Auth,
    #[error("账户余额不足，请充值后再试")]
    InsufficientBalance,
    #[error("服务暂不可用或权限受限，请联系管理员")]
    Forbidden,
    #[error("当前模型暂不可用，请切换其他模型")]
    ModelNotFound,
    #[error("请求体过大，请降低上传分辨率或减少参考图数量")]
    PayloadTooLarge,
    #[error("请求过于频繁，请稍后重试")]
    RateLimit,
    #[error("内容策略拦截，请调整提示词后重试")]
    ContentPolicy(String),
    #[error("生成服务暂不可用（HTTP {status}），请稍后重试")]
    Upstream { status: u16, message: String },
    #[error("网络请求失败: {0}")]
    Network(String),
    #[error("服务响应解析失败: {0}")]
    InvalidResponse(String),
}

impl UpstreamError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Auth => "AUTH",
            Self::InsufficientBalance => "INSUFFICIENT_BALANCE",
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

    pub fn is_auth_error(&self) -> bool {
        matches!(self, Self::Auth)
    }

    pub fn retryable(&self) -> bool {
        match self {
            Self::RateLimit | Self::Network(_) => true,
            Self::Upstream { status, .. } => *status >= 500 || *status == 408,
            _ => false,
        }
    }

    pub fn from_status(status: u16, body: &str) -> Self {
        let lower = body.to_ascii_lowercase();
        if lower.contains("moderation_blocked") || lower.contains("content_policy") {
            return Self::ContentPolicy(body.chars().take(240).collect());
        }
        if status == 402
            || lower.contains("insufficient_balance")
            || lower.contains("insufficient_quota")
            || lower.contains("insufficient_funds")
            || lower.contains("insufficient balance")
            || lower.contains("exceeded your current quota")
            || lower.contains("billing_hard_limit")
            || body.contains("余额不足")
            || body.contains("欠费")
        {
            return Self::InsufficientBalance;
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
        assert!(e401.is_auth_error());
        assert!(!e401.retryable());

        let e402 =
            UpstreamError::from_status(402, r#"{"error":{"message":"insufficient balance"}}"#);
        assert_eq!(e402.code(), "INSUFFICIENT_BALANCE");
        assert!(!e402.retryable());

        let e_quota = UpstreamError::from_status(
            429,
            r#"{"error":{"code":"insufficient_quota","message":"余额不足，请充值"}}"#,
        );
        assert_eq!(e_quota.code(), "INSUFFICIENT_BALANCE");
        assert!(!e_quota.retryable());

        let e429 = UpstreamError::from_status(429, "rate limit");
        assert_eq!(e429.code(), "RATE_LIMIT");
        assert!(e429.retryable());

        let policy = UpstreamError::from_status(400, r#"{"error":{"code":"moderation_blocked"}}"#);
        assert_eq!(policy.code(), "CONTENT_POLICY");
        assert!(!policy.retryable());

        let e400 = UpstreamError::from_status(400, "invalid size");
        assert!(!e400.retryable());

        let e502 = UpstreamError::from_status(502, "bad gateway");
        assert!(e502.retryable());
    }
}
