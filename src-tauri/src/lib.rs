// Secret store (for API tokens). These four commands, plus the MCP bridge in mcp.rs, are the only custom Rust in the app.
// The frontend calls them with `invoke("set_secret", { name, value })` and so on (see src/lib/secrets.ts).
// The `keyring` crate puts the value in the OS credential store (Windows Credential Manager, entry
// "OMS Forge" / <name>), so it never touches settings.json or any log. `Result<_, String>` just means
// "the error comes back to JS as a message". `has_secret` only says whether a value exists; the UI never reads it.
const SERVICE: &str = "OMS Forge";

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_secret(name: String, value: String) -> Result<(), String> {
    entry(&name)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn has_secret(name: String) -> Result<bool, String> {
    match entry(&name)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

/// Used only by the code that makes an authenticated request (src/lib/jira.ts), never by UI components.
#[tauri::command]
fn get_secret(name: String) -> Result<String, String> {
    entry(&name)?.get_password().map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_secret(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

mod mcp;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(mcp::McpState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Last: it restores the saved fs scope (folders picked with the dialog) into the fs plugin.
        .plugin(tauri_plugin_persisted_scope::init())
        .invoke_handler(tauri::generate_handler![set_secret, has_secret, get_secret, delete_secret, mcp::mcp_start, mcp::mcp_stop, mcp::mcp_reply])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
