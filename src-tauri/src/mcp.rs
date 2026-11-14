// Thin MCP HTTP bridge (the second custom Rust in the app). All MCP logic lives in TypeScript (src/lib/mcp/).
// This module only: (1) listens on 127.0.0.1:<port> with `tiny_http`, (2) checks the request (Host, Origin, bearer
// token from the OS credential store), (3) forwards the JSON-RPC body to the webview as the `mcp-request` event and
// waits for the TS answer, which comes back through the `mcp_reply` command. No SSE: every call returns one JSON body.
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tiny_http::{Header, Method, Request, Response, Server};

/// Credential-store name of the bearer token (src/lib/secrets.ts has the same name).
const TOKEN_NAME: &str = "mcp-token";
const MAX_BODY: u64 = 1024 * 1024;
const SHORT_WAIT: Duration = Duration::from_secs(30);
/// Tools that wait for a build (wait_for_run, request_build).
const LONG_WAIT: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
pub struct McpState {
    server: Mutex<Option<Arc<Server>>>,
    pending: Mutex<HashMap<u64, Sender<String>>>,
    next: AtomicU64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn rpc_error(id: &Value, code: i32, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }).to_string()
}

fn header<'a>(rq: &'a Request, name: &'static str) -> Option<&'a str> {
    rq.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// Status code and body for one request.
fn process(app: &AppHandle, rq: &mut Request) -> (u16, String) {
    let host = header(rq, "Host").unwrap_or("");
    let hostname = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
    if hostname != "127.0.0.1" && !hostname.eq_ignore_ascii_case("localhost") {
        return (403, rpc_error(&Value::Null, -32600, "Host not allowed"));
    }
    if let Some(origin) = header(rq, "Origin") {
        if origin != "null" {
            return (403, rpc_error(&Value::Null, -32600, "Origin not allowed"));
        }
    }
    let supplied = header(rq, "Authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    let expected = crate::entry(TOKEN_NAME).and_then(|e| e.get_password().map_err(|e| e.to_string())).unwrap_or_default();
    if expected.is_empty() || !same(supplied.as_bytes(), expected.as_bytes()) {
        return (401, rpc_error(&Value::Null, -32600, "Unauthorized"));
    }
    if rq.url().split('?').next() != Some("/mcp") {
        return (404, rpc_error(&Value::Null, -32600, "Not found"));
    }
    if rq.method() != &Method::Post {
        return (405, rpc_error(&Value::Null, -32600, "Use POST"));
    }

    let mut text = String::new();
    if rq.as_reader().take(MAX_BODY).read_to_string(&mut text).is_err() {
        return (400, rpc_error(&Value::Null, -32700, "Unreadable body"));
    }
    let Ok(msg) = serde_json::from_str::<Value>(&text) else {
        return (400, rpc_error(&Value::Null, -32700, "Parse error"));
    };
    if !msg.is_object() {
        return (400, rpc_error(&Value::Null, -32600, "Batches are not supported"));
    }
    // A notification (or a client response) has no id and needs no answer.
    let Some(id) = msg.get("id").cloned() else {
        return (202, String::new());
    };
    if app.get_webview_window("main").is_none() {
        return (200, rpc_error(&id, -32000, "OMS Forge UI not ready"));
    }

    let long = msg["method"] == "tools/call" && matches!(msg["params"]["name"].as_str(), Some("wait_for_run" | "request_build"));
    let state = app.state::<McpState>();
    let key = state.next.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    lock(&state.pending).insert(key, tx);
    if app.emit("mcp-request", json!({ "id": key, "body": msg })).is_err() {
        lock(&state.pending).remove(&key);
        return (200, rpc_error(&id, -32000, "OMS Forge UI not ready"));
    }
    match rx.recv_timeout(if long { LONG_WAIT } else { SHORT_WAIT }) {
        Ok(body) => (200, body),
        Err(_) => {
            lock(&state.pending).remove(&key);
            (200, rpc_error(&id, -32000, "OMS Forge UI did not answer in time"))
        }
    }
}

fn handle(app: AppHandle, mut rq: Request) {
    let (status, body) = process(&app, &mut rq);
    let mut resp = Response::from_string(body).with_status_code(status);
    if let Ok(h) = Header::from_bytes("Content-Type", "application/json") {
        resp.add_header(h);
    }
    let _ = rq.respond(resp);
}

/// Start (or restart) the server on 127.0.0.1:<port>. Fails with the bind error when the port is taken.
#[tauri::command]
pub fn mcp_start(app: AppHandle, state: State<'_, McpState>, port: u16) -> Result<(), String> {
    if let Some(old) = lock(&state.server).take() {
        old.unblock();
    }
    let mut last = String::new();
    // The old listener closes when its thread ends; retry briefly when restarting on the same port.
    for _ in 0..5 {
        match Server::http(("127.0.0.1", port)) {
            Ok(server) => {
                let server = Arc::new(server);
                *lock(&state.server) = Some(server.clone());
                std::thread::spawn(move || {
                    for rq in server.incoming_requests() {
                        let app = app.clone();
                        std::thread::spawn(move || handle(app, rq));
                    }
                });
                return Ok(());
            }
            Err(e) => last = e.to_string(),
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(last)
}

#[tauri::command]
pub fn mcp_stop(state: State<'_, McpState>) {
    if let Some(server) = lock(&state.server).take() {
        server.unblock();
    }
    // Dropping the senders makes every waiting request answer with an error.
    lock(&state.pending).clear();
}

/// The TS handler's JSON-RPC response for the request with this id.
#[tauri::command]
pub fn mcp_reply(state: State<'_, McpState>, id: u64, body: String) {
    if let Some(tx) = lock(&state.pending).remove(&id) {
        let _ = tx.send(body);
    }
}
