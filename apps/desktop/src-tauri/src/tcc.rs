use serde::Serialize;
use std::fs;
use std::path::PathBuf;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TccAccessReport {
    pub claude_code_readable: bool,
    pub claude_desktop_readable: bool,
    pub antigravity_writable: bool,
}

fn is_readable(path: &PathBuf) -> bool {
    fs::read_dir(path).is_ok() || fs::metadata(path).is_ok()
}

#[tauri::command]
pub fn check_tcc_access() -> TccAccessReport {
    let home = std::env::var("AMB_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| dirs::home_dir().unwrap_or_default());
    let claude_code = home.join(".claude");
    let claude_desktop = home.join("Library/Application Support/Claude");
    let antigravity = home.join(".gemini/config");

    TccAccessReport {
        claude_code_readable: is_readable(&claude_code),
        claude_desktop_readable: is_readable(&claude_desktop),
        antigravity_writable: is_readable(&antigravity),
    }
}
