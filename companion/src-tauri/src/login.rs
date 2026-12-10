//! Battle.net login through the player's browser.
//!
//! The app listens on a random local port, opens the server's login page in the browser,
//! and the server sends the browser back to http://127.0.0.1:<port>/callback?token=...
//! once the player has logged in with Battle.net.

use crate::text::t;
use brocante_core::api::Api;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const TIMEOUT: Duration = Duration::from_secs(5 * 60);

pub async fn browser_login(app: &AppHandle, api: &Api) -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    app.opener().open_url(api.login_url(port), None::<&str>).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || wait_for_token(listener))
        .await
        .map_err(|e| e.to_string())?
}

fn wait_for_token(listener: TcpListener) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + TIMEOUT;
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(token) = handle(stream) {
                    return Ok(token);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(200)),
            Err(e) => return Err(e.to_string()),
        }
    }
    Err(t("error_login_timeout").to_string())
}

// Answers one browser request; returns the token if it was the callback.
fn handle(mut stream: TcpStream) -> Option<String> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).ok()?;
    let request = String::from_utf8_lossy(&buf[..n]);
    let path = request.lines().next()?.split_whitespace().nth(1)?.to_string();
    let token = path
        .strip_prefix("/callback?")
        .and_then(|query| query.split('&').find_map(|kv| kv.strip_prefix("token=")))
        .map(percent_decode)
        .filter(|t| !t.is_empty());
    let (status, body) = match &token {
        Some(_) => ("200 OK", page(t("login_done"))),
        None => ("404 Not Found", String::new()),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    token
}

fn page(message: &str) -> String {
    format!(
        "<!doctype html><meta charset=utf-8><title>Brocante</title>\
         <body style=\"font-family:system-ui,sans-serif;background:#1b1712;color:#f3e6cf;display:grid;place-items:center;height:100vh;margin:0\">\
         <div style=\"text-align:center\"><h1 style=\"color:#d9a441\">Brocante</h1><p>{message}</p></div>"
    )
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_tokens() {
        assert_eq!(percent_decode("abc-_XYZ"), "abc-_XYZ");
        assert_eq!(percent_decode("a%2Fb%3d"), "a/b=");
    }

    #[test]
    fn answers_the_callback() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let client = std::thread::spawn(move || {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(b"GET /favicon.ico HTTP/1.1\r\n\r\n").unwrap();
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(b"GET /callback?token=tok_123 HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut answer = String::new();
            s.read_to_string(&mut answer).unwrap();
            answer
        });
        assert_eq!(wait_for_token(listener).unwrap(), "tok_123");
        assert!(client.join().unwrap().starts_with("HTTP/1.1 200"));
    }
}
