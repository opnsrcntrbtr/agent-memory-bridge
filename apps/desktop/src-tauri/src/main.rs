#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keychain;
mod sidecar;
mod tcc;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            tcc::check_tcc_access,
            keychain::store_api_key,
            keychain::has_api_key,
            sidecar::sidecar_rpc
        ])
        .run(tauri::generate_context!())
        .expect("error while running AgentMemoryBridge desktop app");
}
