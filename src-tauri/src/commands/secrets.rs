const KEYRING_SERVICE: &str = "dev.photnt.desktop";
pub const DEFAULT_API_KEY_ACCOUNT: &str = "provider_api_key";

pub fn read_secret_internal(account: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(val) if !val.trim().is_empty() => Ok(Some(val)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secret_set(account: String, secret: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account).map_err(|e| e.to_string())?;
    if secret.trim().is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    } else {
        entry.set_password(secret.trim()).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn secret_has(account: String) -> Result<bool, String> {
    Ok(read_secret_internal(&account)?.is_some())
}
