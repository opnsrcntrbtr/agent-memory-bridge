use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};

fn spawn_sidecar() -> Result<Child, String> {
    if let Ok(child) = Command::new("amb")
        .arg("sidecar")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
    {
        return Ok(child);
    }

    let dev_cli = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/cli/dist/index.js");
    Command::new("node")
        .arg(&dev_cli)
        .arg("sidecar")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn amb sidecar (PATH or {}): {e}", dev_cli.display()))
}

#[tauri::command]
pub fn sidecar_rpc(method: String, params: Value) -> Result<Value, String> {
    let mut child = spawn_sidecar()?;

    let req = json!({
        "id": 1,
        "method": method,
        "params": params
    });

    if let Some(mut stdin) = child.stdin.take() {
        let line = format!("{req}\n");
        stdin
            .write_all(line.as_bytes())
            .map_err(|e| format!("Failed writing to sidecar: {e}"))?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Missing sidecar stdout".to_string())?;
    let mut reader = BufReader::new(stdout);
    let mut resp_line = String::new();
    reader
        .read_line(&mut resp_line)
        .map_err(|e| format!("Failed reading sidecar response: {e}"))?;

    let _ = child.wait();
    serde_json::from_str(&resp_line).map_err(|e| format!("Invalid sidecar JSON: {e}"))
}
