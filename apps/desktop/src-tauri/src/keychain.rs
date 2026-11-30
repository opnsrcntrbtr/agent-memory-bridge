const SERVICE_NAME: &str = "dev.agentmemorybridge.byok";

#[tauri::command]
pub fn store_api_key(provider: String, secret: String) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE_NAME, &provider).map_err(|e| e.to_string())?;
    entry.set_password(&secret).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn has_api_key(provider: String) -> bool {
    keyring::Entry::new(SERVICE_NAME, &provider)
        .and_then(|e| e.get_password())
        .is_ok()
}
