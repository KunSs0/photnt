use serde::{Deserialize, Serialize};

use crate::commands::secrets::{read_secret_internal, secret_set, DEFAULT_API_KEY_ACCOUNT};
use crate::models::{
    Auth2FaRequest, AuthCredentialsRequest, AuthLoginOutcome, AuthUser, PublicSiteSettings,
    SubServiceModelsResponse, SubServiceStatus, DEFAULT_SUB2API_ORIGIN, PHOTNT_SERVICE_ID,
};
use crate::runtime::JobRuntime;
use crate::storage::auth_repo::validate_credentials;
use crate::storage::Storage;
use crate::upstream::auth::{
    normalize_server_origin, LoginStep, Sub2ApiClient, Sub2ApiError, TokenPair,
};
use crate::upstream::openai_images::normalize_api_base;
use crate::AppState;

const AUTH_ACCESS_TOKEN_ACCOUNT: &str = "auth_access_token";
const AUTH_REFRESH_TOKEN_ACCOUNT: &str = "auth_refresh_token";
const SUB_SERVICE_META_ACCOUNT: &str = "sub_service_photnt_meta";
const DEFAULT_OPENAI_URL: &str = "https://api.openai.com/v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SubServiceKeyMeta {
    service_id: String,
    key_id: i64,
    user_id: String,
}

fn resolve_auth_server(storage: &Storage, override_url: Option<&str>) -> Result<String, String> {
    let mut settings = storage.get_settings().map_err(|e| e.to_string())?;

    if let Some(raw) = override_url.filter(|s| !s.trim().is_empty()) {
        let origin = normalize_server_origin(raw).map_err(|e| e.user_message())?;
        if settings.auth_base_url != origin {
            settings.auth_base_url = origin.clone();
            let _ = storage.save_settings(&settings);
        }
        return Ok(origin);
    }

    let existing = settings.auth_base_url.trim();
    if existing.is_empty() {
        let origin =
            normalize_server_origin(DEFAULT_SUB2API_ORIGIN).map_err(|e| e.user_message())?;
        settings.auth_base_url = origin.clone();
        let _ = storage.save_settings(&settings);
        Ok(origin)
    } else {
        normalize_server_origin(existing).map_err(|e| e.user_message())
    }
}

fn save_tokens_atomic(tokens: &TokenPair) -> Result<(), String> {
    secret_set(
        AUTH_ACCESS_TOKEN_ACCOUNT.to_string(),
        tokens.access_token.clone(),
    )?;
    if !tokens.refresh_token.is_empty() {
        secret_set(
            AUTH_REFRESH_TOKEN_ACCOUNT.to_string(),
            tokens.refresh_token.clone(),
        )?;
    }
    Ok(())
}

fn save_sub_service_key_to_keyring(
    key: &str,
    service_id: &str,
    key_id: i64,
    user_id: &str,
) -> Result<(), String> {
    secret_set(DEFAULT_API_KEY_ACCOUNT.to_string(), key.to_string())?;
    let meta = SubServiceKeyMeta {
        service_id: service_id.to_string(),
        key_id,
        user_id: user_id.to_string(),
    };
    if let Ok(json) = serde_json::to_string(&meta) {
        let _ = secret_set(SUB_SERVICE_META_ACCOUNT.to_string(), json);
    }
    Ok(())
}

fn has_valid_cached_service_key(expected_user_id: Option<&str>) -> bool {
    let Ok(Some(_)) = read_secret_internal(DEFAULT_API_KEY_ACCOUNT) else {
        return false;
    };
    let Ok(Some(meta_json)) = read_secret_internal(SUB_SERVICE_META_ACCOUNT) else {
        return false;
    };
    let Ok(meta) = serde_json::from_str::<SubServiceKeyMeta>(&meta_json) else {
        return false;
    };
    if meta.service_id != PHOTNT_SERVICE_ID || meta.key_id <= 0 {
        return false;
    }
    if let Some(uid) = expected_user_id {
        if !uid.is_empty() && meta.user_id != uid {
            return false;
        }
    }
    true
}

fn clear_all_auth_state(storage: &Storage, runtime: &JobRuntime) -> Result<(), String> {
    let _ = secret_set(AUTH_ACCESS_TOKEN_ACCOUNT.to_string(), String::new());
    let _ = secret_set(AUTH_REFRESH_TOKEN_ACCOUNT.to_string(), String::new());
    let _ = secret_set(DEFAULT_API_KEY_ACCOUNT.to_string(), String::new());
    let _ = secret_set(SUB_SERVICE_META_ACCOUNT.to_string(), String::new());
    runtime.set_service_status(SubServiceStatus::unauthenticated());
    storage.set_current_user(None).map_err(|e| e.to_string())
}

/// 单飞刷新（Single-Flight）：同一时间仅允许一个 refresh 请求在飞，防止轮换型 refresh_token 并发复用导致 401
async fn single_flight_refresh(
    storage: &Storage,
    runtime: &JobRuntime,
    client: &Sub2ApiClient,
    failed_access_token: &str,
) -> Result<String, Sub2ApiError> {
    let lock = runtime.auth_refresh_lock();
    let _guard = lock.lock().await;

    // Double-check：若等待锁期间已被其他协程刷新过，直接复用新 access_token
    if let Ok(Some(current_access)) = read_secret_internal(AUTH_ACCESS_TOKEN_ACCOUNT) {
        if current_access != failed_access_token && !current_access.is_empty() {
            return Ok(current_access);
        }
    }

    let refresh_token = read_secret_internal(AUTH_REFRESH_TOKEN_ACCOUNT)
        .ok()
        .flatten()
        .ok_or_else(|| Sub2ApiError::Api {
            status: 401,
            reason: Some("REFRESH_TOKEN_INVALID".to_string()),
            message: "缺少刷新凭据".to_string(),
            retry_after_secs: None,
        })?;

    match client.refresh(&refresh_token).await {
        Ok(new_tokens) => {
            let _ = save_tokens_atomic(&new_tokens);
            Ok(new_tokens.access_token)
        }
        Err(err) => {
            if err.is_refresh_fatal() {
                let _ = clear_all_auth_state(storage, runtime);
            }
            Err(err)
        }
    }
}

/// 同步网关 `/v1` 地址（优先取公开设置的 api_base_url，否则使用 {origin}/v1）
async fn sync_gateway_base_url(storage: &Storage, client: &Sub2ApiClient, force: bool) {
    if let Ok(mut settings) = storage.get_settings() {
        let gateway_v1 = match client.public_settings().await {
            Ok(pub_cfg) => pub_cfg
                .api_base_url
                .and_then(|u| normalize_api_base(&u).ok())
                .unwrap_or_else(|| client.default_gateway_v1()),
            Err(_) => client.default_gateway_v1(),
        };
        if force
            || settings.base_url.trim().is_empty()
            || settings.base_url.trim() == DEFAULT_OPENAI_URL
        {
            settings.base_url = gateway_v1;
            let _ = storage.save_settings(&settings);
        }
    }
}

/// 幂等开通 / 获取子服务 Key（POST /api/v1/sub-services/photnt/key），遇 401 自动单飞刷新重放一次
async fn ensure_sub_service_key_internal(
    storage: &Storage,
    runtime: &JobRuntime,
    client: &Sub2ApiClient,
    initial_access_token: &str,
    user_id: &str,
    force: bool,
) -> Result<String, SubServiceStatus> {
    let lock = runtime.key_ensure_lock();
    let _guard = lock.lock().await;

    sync_gateway_base_url(storage, client, force).await;

    if !force && has_valid_cached_service_key(Some(user_id)) {
        if let Ok(Some(cached_key)) = read_secret_internal(DEFAULT_API_KEY_ACCOUNT) {
            runtime.set_service_status(SubServiceStatus::ready());
            return Ok(cached_key);
        }
    }

    let first_res = client
        .ensure_sub_service_key(initial_access_token, PHOTNT_SERVICE_ID)
        .await;

    let final_res = match first_res {
        Ok(info) => Ok(info),
        Err(err) if err.is_token_expired() => {
            match single_flight_refresh(storage, runtime, client, initial_access_token).await {
                Ok(new_access) => {
                    client
                        .ensure_sub_service_key(&new_access, PHOTNT_SERVICE_ID)
                        .await
                }
                Err(refresh_err) => Err(refresh_err),
            }
        }
        Err(err) => Err(err),
    };

    match final_res {
        Ok(info) => {
            if info.key.trim().is_empty() {
                let st = SubServiceStatus::unavailable("服务暂不可用，请稍后重试");
                runtime.set_service_status(st.clone());
                return Err(st);
            }
            let sid = info
                .service_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(PHOTNT_SERVICE_ID);
            let _ = save_sub_service_key_to_keyring(&info.key, sid, info.key_id, user_id);
            runtime.set_service_status(SubServiceStatus::ready());
            Ok(info.key)
        }
        Err(err) => {
            let st = err.to_sub_service_status();
            // 仅当明确处于未配置/停用/未认证状态时清除本地旧 Key，防止误发请求
            if matches!(
                st.state.as_str(),
                "not_configured" | "disabled" | "unauthenticated"
            ) {
                let _ = secret_set(DEFAULT_API_KEY_ACCOUNT.to_string(), String::new());
                let _ = secret_set(SUB_SERVICE_META_ACCOUNT.to_string(), String::new());
            }
            runtime.set_service_status(st.clone());
            Err(st)
        }
    }
}

/// 生成/探测遇到 401（Key 被删除或失效）或本地缺 Key 时，自动重新调用开通接口恢复 Key
pub async fn recover_service_key_after_401(
    storage: &Storage,
    runtime: &JobRuntime,
) -> Result<String, String> {
    let origin = resolve_auth_server(storage, None)?;
    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;

    let access_token = match read_secret_internal(AUTH_ACCESS_TOKEN_ACCOUNT) {
        Ok(Some(tok)) if !tok.trim().is_empty() => tok,
        _ => single_flight_refresh(storage, runtime, &client, "")
            .await
            .map_err(|e| e.user_message())?,
    };

    let user_id = storage
        .get_current_user()
        .ok()
        .flatten()
        .map(|u| u.id)
        .unwrap_or_default();

    ensure_sub_service_key_internal(storage, runtime, &client, &access_token, &user_id, true)
        .await
        .map_err(|st| {
            st.message
                .unwrap_or_else(|| "服务暂不可用，请联系管理员".to_string())
        })
}

#[tauri::command]
pub async fn auth_public_settings(
    state: tauri::State<'_, AppState>,
    server_url: Option<String>,
) -> Result<PublicSiteSettings, String> {
    let origin = resolve_auth_server(&state.storage, server_url.as_deref())?;
    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;
    client.public_settings().await.map_err(|e| e.user_message())
}

#[tauri::command]
pub async fn auth_current_user(
    state: tauri::State<'_, AppState>,
) -> Result<Option<AuthUser>, String> {
    let origin = resolve_auth_server(&state.storage, None)?;

    let access_token = match read_secret_internal(AUTH_ACCESS_TOKEN_ACCOUNT) {
        Ok(Some(tok)) => tok,
        _ => {
            // 若旧版遗留了 local 模式缓存用户，强制清除回到登录页
            if let Ok(Some(cached)) = state.storage.get_current_user() {
                if cached.auth_mode == "local" {
                    let _ = state.storage.set_current_user(None);
                }
            }
            state
                .runtime
                .set_service_status(SubServiceStatus::unauthenticated());
            return Ok(None);
        }
    };

    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;

    let (resolved_user, active_token) = match client.me(&access_token).await {
        Ok(user) => {
            let _ = state.storage.set_current_user(Some(&user));
            (Some(user), access_token)
        }
        Err(err) if err.is_token_expired() => {
            match single_flight_refresh(&state.storage, &state.runtime, &client, &access_token)
                .await
            {
                Ok(new_access) => match client.me(&new_access).await {
                    Ok(user) => {
                        let _ = state.storage.set_current_user(Some(&user));
                        (Some(user), new_access)
                    }
                    Err(retry_err) if retry_err.is_token_expired() => {
                        let _ = clear_all_auth_state(&state.storage, &state.runtime);
                        return Ok(None);
                    }
                    Err(_) => {
                        let cached = state
                            .storage
                            .get_current_user()
                            .map_err(|e| e.to_string())?;
                        (cached, new_access)
                    }
                },
                Err(refresh_err) if refresh_err.is_refresh_fatal() => return Ok(None),
                Err(_) => {
                    let cached = state
                        .storage
                        .get_current_user()
                        .map_err(|e| e.to_string())?;
                    (cached, access_token)
                }
            }
        }
        Err(err) if err.is_refresh_fatal() => {
            let _ = clear_all_auth_state(&state.storage, &state.runtime);
            return Ok(None);
        }
        Err(_) => {
            let cached = state
                .storage
                .get_current_user()
                .map_err(|e| e.to_string())?;
            (cached, access_token)
        }
    };

    // 冷启动若无缓存 Key（或切换了用户），幂等调用一次开通接口
    if let Some(ref user) = resolved_user {
        if !has_valid_cached_service_key(Some(&user.id)) {
            let _ = ensure_sub_service_key_internal(
                &state.storage,
                &state.runtime,
                &client,
                &active_token,
                &user.id,
                true,
            )
            .await;
        }
    }

    Ok(resolved_user)
}

#[tauri::command]
pub async fn auth_register(
    state: tauri::State<'_, AppState>,
    req: AuthCredentialsRequest,
) -> Result<AuthLoginOutcome, String> {
    let (email, password) = validate_credentials(&req.email, &req.password)?;
    let origin = resolve_auth_server(&state.storage, req.server_url.as_deref())?;
    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;
    let (tokens, user) = client
        .register(&email, &password, req.invitation_code.as_deref())
        .await
        .map_err(|e| e.user_message())?;

    save_tokens_atomic(&tokens)?;
    state
        .storage
        .set_current_user(Some(&user))
        .map_err(|e| e.to_string())?;

    let (key_provisioned, service_status) = match ensure_sub_service_key_internal(
        &state.storage,
        &state.runtime,
        &client,
        &tokens.access_token,
        &user.id,
        true,
    )
    .await
    {
        Ok(_) => (true, SubServiceStatus::ready()),
        Err(st) => (false, st),
    };

    Ok(AuthLoginOutcome {
        requires_2fa: false,
        temp_token: None,
        user_email_masked: None,
        user: Some(user),
        key_provisioned,
        service_status,
    })
}

#[tauri::command]
pub async fn auth_login(
    state: tauri::State<'_, AppState>,
    req: AuthCredentialsRequest,
) -> Result<AuthLoginOutcome, String> {
    let (email, password) = validate_credentials(&req.email, &req.password)?;
    let origin = resolve_auth_server(&state.storage, req.server_url.as_deref())?;
    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;
    match client
        .login(&email, &password)
        .await
        .map_err(|e| e.user_message())?
    {
        LoginStep::Requires2Fa {
            temp_token,
            user_email_masked,
        } => Ok(AuthLoginOutcome {
            requires_2fa: true,
            temp_token: Some(temp_token),
            user_email_masked: Some(user_email_masked),
            user: None,
            key_provisioned: false,
            service_status: SubServiceStatus::unauthenticated(),
        }),
        LoginStep::Authenticated { tokens, user } => {
            save_tokens_atomic(&tokens)?;
            state
                .storage
                .set_current_user(Some(&user))
                .map_err(|e| e.to_string())?;

            let (key_provisioned, service_status) = match ensure_sub_service_key_internal(
                &state.storage,
                &state.runtime,
                &client,
                &tokens.access_token,
                &user.id,
                true,
            )
            .await
            {
                Ok(_) => (true, SubServiceStatus::ready()),
                Err(st) => (false, st),
            };

            Ok(AuthLoginOutcome {
                requires_2fa: false,
                temp_token: None,
                user_email_masked: None,
                user: Some(user),
                key_provisioned,
                service_status,
            })
        }
    }
}

#[tauri::command]
pub async fn auth_login_2fa(
    state: tauri::State<'_, AppState>,
    req: Auth2FaRequest,
) -> Result<AuthLoginOutcome, String> {
    let origin = resolve_auth_server(&state.storage, req.server_url.as_deref())?;
    let code = req.totp_code.trim();
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err("请输入 6 位动态验证码".to_string());
    }

    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;
    let (tokens, user) = client
        .login_2fa(&req.temp_token, code)
        .await
        .map_err(|e| e.user_message())?;

    save_tokens_atomic(&tokens)?;
    state
        .storage
        .set_current_user(Some(&user))
        .map_err(|e| e.to_string())?;

    let (key_provisioned, service_status) = match ensure_sub_service_key_internal(
        &state.storage,
        &state.runtime,
        &client,
        &tokens.access_token,
        &user.id,
        true,
    )
    .await
    {
        Ok(_) => (true, SubServiceStatus::ready()),
        Err(st) => (false, st),
    };

    Ok(AuthLoginOutcome {
        requires_2fa: false,
        temp_token: None,
        user_email_masked: None,
        user: Some(user),
        key_provisioned,
        service_status,
    })
}

#[tauri::command]
pub async fn auth_provision_key(
    state: tauri::State<'_, AppState>,
) -> Result<SubServiceStatus, String> {
    let origin = resolve_auth_server(&state.storage, None)?;
    let access_token = read_secret_internal(AUTH_ACCESS_TOKEN_ACCOUNT)?
        .ok_or_else(|| "当前未登录，请重新登录".to_string())?;
    let user_id = state
        .storage
        .get_current_user()
        .ok()
        .flatten()
        .map(|u| u.id)
        .unwrap_or_default();

    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;
    match ensure_sub_service_key_internal(
        &state.storage,
        &state.runtime,
        &client,
        &access_token,
        &user_id,
        true,
    )
    .await
    {
        Ok(_) => Ok(SubServiceStatus::ready()),
        Err(st) => Err(st
            .message
            .unwrap_or_else(|| "服务暂不可用，请联系管理员".to_string())),
    }
}

/// 实时拉取子服务可用模型列表（不持久化缓存，自动同步白名单默认模型与服务状态）
#[tauri::command]
pub async fn sub_service_models(
    state: tauri::State<'_, AppState>,
) -> Result<SubServiceModelsResponse, String> {
    let origin = resolve_auth_server(&state.storage, None)?;
    let client = Sub2ApiClient::new(&origin).map_err(|e| e.user_message())?;

    let access_token = match read_secret_internal(AUTH_ACCESS_TOKEN_ACCOUNT) {
        Ok(Some(tok)) if !tok.trim().is_empty() => tok,
        _ => {
            let st = SubServiceStatus::unauthenticated();
            state.runtime.set_service_status(st.clone());
            return Ok(SubServiceModelsResponse {
                status: st,
                models: Vec::new(),
            });
        }
    };

    let mut active_token = access_token.clone();
    let res = match client
        .list_sub_service_models(&access_token, PHOTNT_SERVICE_ID)
        .await
    {
        Ok(models) => Ok(models),
        Err(err) if err.is_token_expired() => {
            match single_flight_refresh(&state.storage, &state.runtime, &client, &access_token)
                .await
            {
                Ok(new_access) => {
                    active_token = new_access.clone();
                    client
                        .list_sub_service_models(&new_access, PHOTNT_SERVICE_ID)
                        .await
                }
                Err(refresh_err) => Err(refresh_err),
            }
        }
        Err(err) => Err(err),
    };

    match res {
        Ok(models) => {
            let user_id = state
                .storage
                .get_current_user()
                .ok()
                .flatten()
                .map(|u| u.id)
                .unwrap_or_default();

            // 若管理员刚配置好分组且本地尚无 Key，趁热幂等开通一次
            if !has_valid_cached_service_key(Some(&user_id)) {
                if let Err(st) = ensure_sub_service_key_internal(
                    &state.storage,
                    &state.runtime,
                    &client,
                    &active_token,
                    &user_id,
                    true,
                )
                .await
                {
                    return Ok(SubServiceModelsResponse { status: st, models });
                }
            } else {
                state.runtime.set_service_status(SubServiceStatus::ready());
            }

            // 若当前默认模型不在白名单内且白名单非空，自动对齐到首个可用模型
            if !models.is_empty() {
                if let Ok(mut settings) = state.storage.get_settings() {
                    if !models.iter().any(|m| m.id == settings.model) {
                        settings.model = models[0].id.clone();
                        let _ = state.storage.save_settings(&settings);
                    }
                }
            }

            Ok(SubServiceModelsResponse {
                status: SubServiceStatus::ready(),
                models,
            })
        }
        Err(err) => {
            let st = err.to_sub_service_status();
            state.runtime.set_service_status(st.clone());
            Ok(SubServiceModelsResponse {
                status: st,
                models: Vec::new(),
            })
        }
    }
}

#[tauri::command]
pub fn sub_service_status(state: tauri::State<'_, AppState>) -> SubServiceStatus {
    state.runtime.get_service_status()
}

#[tauri::command]
pub async fn auth_logout(state: tauri::State<'_, AppState>) -> Result<(), String> {
    if let Ok(origin) = resolve_auth_server(&state.storage, None) {
        if let Ok(client) = Sub2ApiClient::new(&origin) {
            let rt = read_secret_internal(AUTH_REFRESH_TOKEN_ACCOUNT)
                .ok()
                .flatten();
            client.logout(rt.as_deref()).await;
        }
    }
    clear_all_auth_state(&state.storage, &state.runtime)
}
