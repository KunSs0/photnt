use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::models::{AuthUser, PublicSiteSettings, SubServiceModelItem, SubServiceStatus};
use crate::upstream::openai_images::validate_base_url;

/// 日志安全脱敏：对服务密钥仅保留前 8 位与后 4 位
pub fn mask_secret_key(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 12 {
        return "****".to_string();
    }
    let head: String = chars[..8].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}...{tail}")
}

/// Sub2API 认证与面板客户端（严格区分面板前缀 `/api/v1` 与模型网关前缀 `/v1`）
#[derive(Debug, Error)]
pub enum Sub2ApiError {
    #[error("{message}")]
    Api {
        status: u16,
        reason: Option<String>,
        message: String,
        retry_after_secs: Option<u64>,
    },
    #[error("网络连接异常，请检查网络或稍后重试")]
    Network,
    #[error("服务配置无效，请联系管理员")]
    InvalidConfig,
    #[error("服务响应异常，请稍后重试")]
    Parse,
}

impl Sub2ApiError {
    pub fn is_token_expired(&self) -> bool {
        match self {
            Self::Api { status, reason, .. } => {
                *status == 401
                    && !matches!(
                        reason.as_deref(),
                        Some(
                            "REFRESH_TOKEN_INVALID"
                                | "REFRESH_TOKEN_EXPIRED"
                                | "REFRESH_TOKEN_REUSED"
                                | "TOKEN_REVOKED"
                        )
                    )
            }
            _ => false,
        }
    }

    pub fn is_refresh_fatal(&self) -> bool {
        match self {
            Self::Api { status, reason, .. } => {
                *status == 401
                    || matches!(
                        reason.as_deref(),
                        Some(
                            "REFRESH_TOKEN_INVALID"
                                | "REFRESH_TOKEN_EXPIRED"
                                | "REFRESH_TOKEN_REUSED"
                                | "TOKEN_REVOKED"
                                | "USER_NOT_ACTIVE"
                        )
                    )
            }
            _ => false,
        }
    }

    pub fn is_retryable_service_unavailable(&self) -> bool {
        match self {
            Self::Api { status, reason, .. } => {
                *status == 503 || matches!(reason.as_deref(), Some("SERVICE_UNAVAILABLE"))
            }
            Self::Network => true,
            _ => false,
        }
    }

    pub fn to_sub_service_status(&self) -> SubServiceStatus {
        match self {
            Self::Api { status, reason, .. } => match reason.as_deref() {
                Some("SUB_SERVICE_GROUP_REQUIRED") => SubServiceStatus::not_configured(),
                Some("SUB_SERVICE_DISABLED") => SubServiceStatus::disabled(),
                Some("SUB_SERVICE_NOT_FOUND") => {
                    SubServiceStatus::unavailable("服务未开通，请联系管理员")
                }
                Some("SUB_SERVICE_GROUP_INVALID") => {
                    SubServiceStatus::unavailable("服务暂不可用，请联系管理员")
                }
                Some("TOKEN_EXPIRED" | "INVALID_TOKEN")
                | Some(
                    "REFRESH_TOKEN_INVALID"
                    | "REFRESH_TOKEN_EXPIRED"
                    | "REFRESH_TOKEN_REUSED"
                    | "TOKEN_REVOKED",
                ) => SubServiceStatus::unauthenticated(),
                Some("SERVICE_UNAVAILABLE") => {
                    SubServiceStatus::unavailable("服务暂不可用，请稍后重试")
                }
                _ if *status == 401 => SubServiceStatus::unauthenticated(),
                _ if *status == 403 => SubServiceStatus::disabled(),
                _ if *status == 404 => SubServiceStatus::unavailable("服务未开通，请联系管理员"),
                _ => SubServiceStatus::unavailable("服务暂不可用，请稍后重试"),
            },
            Self::Network => SubServiceStatus::unavailable("网络连接异常，请检查网络或稍后重试"),
            Self::InvalidConfig => SubServiceStatus::unavailable("服务未配置，请联系管理员"),
            Self::Parse => SubServiceStatus::unavailable("服务暂不可用，请稍后重试"),
        }
    }

    pub fn user_message(&self) -> String {
        match self {
            Self::Api {
                status,
                reason,
                message,
                retry_after_secs,
            } => {
                if *status == 429 {
                    return match retry_after_secs {
                        Some(secs) => format!("请求过于频繁，请 {secs} 秒后再试"),
                        None => "请求过于频繁，请稍后再试".to_string(),
                    };
                }
                match reason.as_deref() {
                    Some("REGISTRATION_DISABLED") => "当前站点已关闭新用户注册".to_string(),
                    Some("EMAIL_EXISTS") => "该账号/邮箱已注册，请直接切换登录".to_string(),
                    Some("EMAIL_RESERVED") => "该邮箱为系统保留地址，请更换".to_string(),
                    Some("EMAIL_BLOCKED") => "不支持该邮箱，请更换其他邮箱".to_string(),
                    Some("EMAIL_SUFFIX_NOT_ALLOWED") => "该邮箱域名不在站点白名单内".to_string(),
                    Some("EMAIL_DOMAIN_REGISTRATION_LIMIT") => {
                        "该邮箱域名注册数已达上限，请更换主流邮箱".to_string()
                    }
                    Some("INVITATION_CODE_REQUIRED") => {
                        "当前站点需要填写邀请码才能注册".to_string()
                    }
                    Some("INVITATION_CODE_INVALID") => "邀请码无效或已被使用".to_string(),
                    Some("EMAIL_VERIFY_REQUIRED") => {
                        "当前暂不支持该注册方式，请联系管理员".to_string()
                    }
                    Some("INVALID_CREDENTIALS") => "邮箱或密码错误".to_string(),
                    Some("USER_NOT_ACTIVE") => "当前账号已被禁用，请联系管理员".to_string(),
                    Some("BACKEND_MODE_ADMIN_ONLY") => {
                        "站点处于后台模式，仅允许管理员登录".to_string()
                    }
                    Some("SUB_SERVICE_NOT_FOUND") => "服务未开通，请联系管理员".to_string(),
                    Some("SUB_SERVICE_DISABLED") => "服务暂停，请联系管理员".to_string(),
                    Some("SUB_SERVICE_GROUP_REQUIRED") => "服务未配置，请联系管理员".to_string(),
                    Some("SUB_SERVICE_GROUP_INVALID") => "服务暂不可用，请联系管理员".to_string(),
                    Some(
                        "TOKEN_EXPIRED"
                        | "INVALID_TOKEN"
                        | "REFRESH_TOKEN_INVALID"
                        | "REFRESH_TOKEN_EXPIRED"
                        | "REFRESH_TOKEN_REUSED"
                        | "TOKEN_REVOKED",
                    ) => "登录状态已失效，请重新登录".to_string(),
                    Some("SERVICE_UNAVAILABLE") => "服务暂不可用，请稍后重试".to_string(),
                    _ if *status >= 500 => "服务暂不可用，请稍后重试".to_string(),
                    _ => message.clone(),
                }
            }
            _ => self.to_string(),
        }
    }
}

/// 标准化 Sub2API 站点根地址（剥离尾部的 `/api/v1`、`/v1`、`/`）
pub fn normalize_server_origin(raw: &str) -> Result<String, Sub2ApiError> {
    let clean = validate_base_url(raw).map_err(|_| Sub2ApiError::InvalidConfig)?;
    let stripped = clean
        .strip_suffix("/api/v1")
        .or_else(|| clean.strip_suffix("/v1"))
        .unwrap_or(&clean)
        .trim_end_matches('/');
    Ok(stripped.to_string())
}

#[derive(Debug, Deserialize)]
struct ApiEnvelope<T> {
    code: i64,
    message: Option<String>,
    reason: Option<String>,
    data: Option<T>,
}

#[derive(Debug, Deserialize)]
struct ErrorBody {
    message: Option<String>,
    reason: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PublicSettingsDto {
    #[serde(default = "default_true")]
    registration_enabled: bool,
    #[serde(default)]
    email_verify_enabled: bool,
    #[serde(default)]
    invitation_code_enabled: bool,
    #[serde(default)]
    totp_enabled: bool,
    site_name: Option<String>,
    api_base_url: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
struct Sub2ApiUserDto {
    id: i64,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    balance: Option<f64>,
    #[serde(default)]
    frozen_balance: Option<f64>,
    #[serde(default)]
    concurrency: Option<i64>,
    #[serde(default)]
    status: Option<String>,
}

impl From<Sub2ApiUserDto> for AuthUser {
    fn from(dto: Sub2ApiUserDto) -> Self {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let email = dto.email.unwrap_or_default();
        let raw_username = dto.username.unwrap_or_default();
        let display_name = if !raw_username.trim().is_empty() {
            raw_username
        } else {
            email.clone()
        };
        AuthUser {
            id: dto.id.to_string(),
            email,
            username: display_name,
            role: dto.role.unwrap_or_else(|| "user".to_string()),
            balance: dto.balance.unwrap_or(0.0),
            frozen_balance: dto.frozen_balance.unwrap_or(0.0),
            concurrency: dto.concurrency.unwrap_or(2),
            status: dto.status.unwrap_or_else(|| "active".to_string()),
            created_at: now,
            auth_mode: "sub2api".to_string(),
        }
    }
}

#[derive(Debug, Deserialize)]
struct LoginOr2FaDto {
    #[serde(default)]
    requires_2fa: Option<bool>,
    temp_token: Option<String>,
    user_email_masked: Option<String>,
    #[serde(alias = "token")]
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    user: Option<Sub2ApiUserDto>,
}

#[derive(Debug, Deserialize)]
struct RefreshDto {
    access_token: String,
    refresh_token: String,
    #[allow(dead_code)]
    expires_in: Option<i64>,
}

fn deserialize_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    let opt = Option::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

#[derive(Debug, Clone, Deserialize)]
pub struct SubServiceKeyInfo {
    #[serde(default)]
    pub service_id: Option<String>,
    pub key_id: i64,
    pub key: String,
    #[allow(dead_code)]
    #[serde(default)]
    pub group_id: Option<i64>,
    #[allow(dead_code)]
    #[serde(default)]
    pub status: Option<String>,
    #[allow(dead_code)]
    #[serde(default)]
    pub created: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct SubServiceModelDto {
    id: String,
    #[serde(default)]
    platform: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SubServiceModelListDto {
    #[serde(default, deserialize_with = "deserialize_null_default")]
    models: Vec<SubServiceModelDto>,
}

#[derive(Debug, Clone)]
pub struct TokenPair {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: i64,
}

#[derive(Debug, Clone)]
pub enum LoginStep {
    Authenticated {
        tokens: TokenPair,
        user: AuthUser,
    },
    Requires2Fa {
        temp_token: String,
        user_email_masked: String,
    },
}

pub struct Sub2ApiClient {
    http: reqwest::Client,
    origin: String,
}

impl Sub2ApiClient {
    pub fn new(raw_origin: &str) -> Result<Self, Sub2ApiError> {
        let origin = normalize_server_origin(raw_origin)?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| Sub2ApiError::Network)?;
        Ok(Self { http, origin })
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn default_gateway_v1(&self) -> String {
        format!("{}/v1", self.origin)
    }

    fn panel_url(&self, path: &str) -> String {
        format!("{}/api/v1{path}", self.origin)
    }

    async fn parse_response<T: for<'de> Deserialize<'de>>(
        resp: reqwest::Response,
    ) -> Result<T, Sub2ApiError> {
        let status = resp.status().as_u16();
        let retry_after_secs = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok());

        let text = resp.text().await.map_err(|_| Sub2ApiError::Network)?;

        if status == 429 {
            let parsed = serde_json::from_str::<ErrorBody>(&text).ok();
            let msg = parsed
                .and_then(|p| p.message.or(p.error))
                .unwrap_or_else(|| "Too many requests".to_string());
            return Err(Sub2ApiError::Api {
                status: 429,
                reason: None,
                message: msg,
                retry_after_secs,
            });
        }

        if !(200..300).contains(&status) {
            let parsed = serde_json::from_str::<ErrorBody>(&text).ok();
            let reason = parsed.as_ref().and_then(|p| p.reason.clone());
            let message = parsed
                .and_then(|p| p.message.or(p.error))
                .unwrap_or_else(|| format!("请求失败 (HTTP {status})"));
            return Err(Sub2ApiError::Api {
                status,
                reason,
                message,
                retry_after_secs,
            });
        }

        let env: ApiEnvelope<T> = serde_json::from_str(&text).map_err(|_| Sub2ApiError::Parse)?;
        if env.code != 0 {
            return Err(Sub2ApiError::Api {
                status: env.code.try_into().unwrap_or(status),
                reason: env.reason,
                message: env.message.unwrap_or_else(|| "业务处理失败".to_string()),
                retry_after_secs,
            });
        }

        env.data.ok_or(Sub2ApiError::Parse)
    }

    pub async fn public_settings(&self) -> Result<PublicSiteSettings, Sub2ApiError> {
        let resp = self
            .http
            .get(self.panel_url("/settings/public"))
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;
        let dto: PublicSettingsDto = Self::parse_response(resp).await?;
        Ok(PublicSiteSettings {
            registration_enabled: dto.registration_enabled,
            email_verify_enabled: dto.email_verify_enabled,
            invitation_code_enabled: dto.invitation_code_enabled,
            totp_enabled: dto.totp_enabled,
            site_name: dto.site_name.filter(|s| !s.trim().is_empty()),
            api_base_url: dto.api_base_url.filter(|s| !s.trim().is_empty()),
        })
    }

    pub async fn register(
        &self,
        email: &str,
        password: &str,
        invitation_code: Option<&str>,
    ) -> Result<(TokenPair, AuthUser), Sub2ApiError> {
        #[derive(Serialize)]
        struct Body<'a> {
            email: &'a str,
            password: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            invitation_code: Option<&'a str>,
        }

        let resp = self
            .http
            .post(self.panel_url("/auth/register"))
            .json(&Body {
                email,
                password,
                invitation_code: invitation_code.filter(|s| !s.trim().is_empty()),
            })
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: LoginOr2FaDto = Self::parse_response(resp).await?;
        let access_token = dto.access_token.ok_or(Sub2ApiError::Parse)?;
        let refresh_token = dto.refresh_token.unwrap_or_default();
        let user: AuthUser = dto.user.ok_or(Sub2ApiError::Parse)?.into();

        Ok((
            TokenPair {
                access_token,
                refresh_token,
                expires_in: dto.expires_in.unwrap_or(86400),
            },
            user,
        ))
    }

    pub async fn login(&self, email: &str, password: &str) -> Result<LoginStep, Sub2ApiError> {
        let resp = self
            .http
            .post(self.panel_url("/auth/login"))
            .json(&serde_json::json!({
                "email": email,
                "password": password,
            }))
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: LoginOr2FaDto = Self::parse_response(resp).await?;
        if dto.requires_2fa.unwrap_or(false) {
            return Ok(LoginStep::Requires2Fa {
                temp_token: dto.temp_token.ok_or(Sub2ApiError::Parse)?,
                user_email_masked: dto.user_email_masked.unwrap_or_else(|| email.to_string()),
            });
        }

        let access_token = dto.access_token.ok_or(Sub2ApiError::Parse)?;
        let refresh_token = dto.refresh_token.unwrap_or_default();
        let user: AuthUser = dto.user.ok_or(Sub2ApiError::Parse)?.into();

        Ok(LoginStep::Authenticated {
            tokens: TokenPair {
                access_token,
                refresh_token,
                expires_in: dto.expires_in.unwrap_or(86400),
            },
            user,
        })
    }

    pub async fn login_2fa(
        &self,
        temp_token: &str,
        totp_code: &str,
    ) -> Result<(TokenPair, AuthUser), Sub2ApiError> {
        let resp = self
            .http
            .post(self.panel_url("/auth/login/2fa"))
            .json(&serde_json::json!({
                "temp_token": temp_token,
                "totp_code": totp_code,
            }))
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: LoginOr2FaDto = Self::parse_response(resp).await?;
        let access_token = dto.access_token.ok_or(Sub2ApiError::Parse)?;
        let refresh_token = dto.refresh_token.unwrap_or_default();
        let user: AuthUser = dto.user.ok_or(Sub2ApiError::Parse)?.into();

        Ok((
            TokenPair {
                access_token,
                refresh_token,
                expires_in: dto.expires_in.unwrap_or(86400),
            },
            user,
        ))
    }

    pub async fn refresh(&self, refresh_token: &str) -> Result<TokenPair, Sub2ApiError> {
        let resp = self
            .http
            .post(self.panel_url("/auth/refresh"))
            .json(&serde_json::json!({ "refresh_token": refresh_token }))
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: RefreshDto = Self::parse_response(resp).await?;
        Ok(TokenPair {
            access_token: dto.access_token,
            refresh_token: dto.refresh_token,
            expires_in: dto.expires_in.unwrap_or(86400),
        })
    }

    pub async fn logout(&self, refresh_token: Option<&str>) {
        let url = self.panel_url("/auth/logout");
        let req = match refresh_token {
            Some(rt) if !rt.trim().is_empty() => self
                .http
                .post(&url)
                .json(&serde_json::json!({ "refresh_token": rt })),
            _ => self.http.post(&url),
        };
        let _ = req.send().await;
    }

    pub async fn me(&self, access_token: &str) -> Result<AuthUser, Sub2ApiError> {
        let resp = self
            .http
            .get(self.panel_url("/auth/me"))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: Sub2ApiUserDto = Self::parse_response(resp).await?;
        Ok(dto.into())
    }

    /// 幂等开通 / 获取子服务 Key（POST /api/v1/sub-services/{service_id}/key）
    pub async fn ensure_sub_service_key(
        &self,
        access_token: &str,
        service_id: &str,
    ) -> Result<SubServiceKeyInfo, Sub2ApiError> {
        const BACKOFF_MS: [u64; 2] = [600, 1500];
        let url = self.panel_url(&format!("/sub-services/{service_id}/key"));

        for delay_ms in BACKOFF_MS {
            let resp = self
                .http
                .post(&url)
                .bearer_auth(access_token)
                .send()
                .await
                .map_err(|_| Sub2ApiError::Network);

            match resp {
                Ok(r) => match Self::parse_response::<SubServiceKeyInfo>(r).await {
                    Ok(info) => return Ok(info),
                    Err(err) if err.is_retryable_service_unavailable() => {
                        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    }
                    Err(err) => return Err(err),
                },
                Err(err) if err.is_retryable_service_unavailable() => {
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                }
                Err(err) => return Err(err),
            }
        }

        let resp = self
            .http
            .post(&url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        Self::parse_response(resp).await
    }

    /// 实时查询子服务可用模型列表（GET /api/v1/sub-services/{service_id}/models）
    pub async fn list_sub_service_models(
        &self,
        access_token: &str,
        service_id: &str,
    ) -> Result<Vec<SubServiceModelItem>, Sub2ApiError> {
        let resp = self
            .http
            .get(self.panel_url(&format!("/sub-services/{service_id}/models")))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| Sub2ApiError::Network)?;

        let dto: SubServiceModelListDto = Self::parse_response(resp).await?;
        Ok(dto
            .models
            .into_iter()
            .filter(|m| !m.id.trim().is_empty())
            .map(|m| SubServiceModelItem {
                id: m.id,
                platform: m.platform.filter(|p| !p.trim().is_empty()),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_sub2api_origin_cleanly() {
        assert_eq!(
            normalize_server_origin("https://api.example.com/api/v1/").unwrap(),
            "https://api.example.com"
        );
        assert_eq!(
            normalize_server_origin("https://api.example.com/v1").unwrap(),
            "https://api.example.com"
        );
        assert_eq!(
            normalize_server_origin("https://api.example.com/").unwrap(),
            "https://api.example.com"
        );
    }

    #[test]
    fn masks_secret_keys_for_safe_logging() {
        assert_eq!(
            mask_secret_key("sk-1234567890abcdef9876"),
            "sk-12345...9876"
        );
        assert_eq!(mask_secret_key("short"), "****");
    }

    #[test]
    fn maps_sub2api_error_reasons_and_rate_limit() {
        let err = Sub2ApiError::Api {
            status: 401,
            reason: Some("INVALID_CREDENTIALS".to_string()),
            message: "invalid".to_string(),
            retry_after_secs: None,
        };
        assert_eq!(err.user_message(), "邮箱或密码错误");
        assert!(err.is_token_expired());

        let rt = Sub2ApiError::Api {
            status: 401,
            reason: Some("REFRESH_TOKEN_REUSED".to_string()),
            message: "reused".to_string(),
            retry_after_secs: None,
        };
        assert!(rt.is_refresh_fatal());
        assert!(!rt.is_token_expired());

        let rl = Sub2ApiError::Api {
            status: 429,
            reason: None,
            message: "Too many requests".to_string(),
            retry_after_secs: Some(12),
        };
        assert_eq!(rl.user_message(), "请求过于频繁，请 12 秒后再试");

        let grp_req = Sub2ApiError::Api {
            status: 400,
            reason: Some("SUB_SERVICE_GROUP_REQUIRED".to_string()),
            message: "group required".to_string(),
            retry_after_secs: None,
        };
        assert_eq!(grp_req.user_message(), "服务未配置，请联系管理员");
        let st_req = grp_req.to_sub_service_status();
        assert!(!st_req.available);
        assert_eq!(st_req.state, "not_configured");

        let disabled = Sub2ApiError::Api {
            status: 403,
            reason: Some("SUB_SERVICE_DISABLED".to_string()),
            message: "disabled".to_string(),
            retry_after_secs: None,
        };
        let st_dis = disabled.to_sub_service_status();
        assert!(!st_dis.available);
        assert!(st_dis.read_only);
        assert_eq!(st_dis.state, "disabled");

        let invalid = Sub2ApiError::Api {
            status: 400,
            reason: Some("SUB_SERVICE_GROUP_INVALID".to_string()),
            message: "invalid group 99".to_string(),
            retry_after_secs: None,
        };
        assert_eq!(invalid.user_message(), "服务暂不可用，请联系管理员");
        assert!(!invalid.user_message().contains("99"));
    }
}
