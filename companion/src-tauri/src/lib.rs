//! Brocante companion app: an icon in the notification area that keeps the addon and the
//! server in sync, and a small settings window.

mod login;
mod text;

/// The addon files, embedded at build time by build.rs.
mod embedded {
    include!(concat!(env!("OUT_DIR"), "/addon_files.rs"));
}

use brocante_core::addon::{self, Outcome};
use brocante_core::api::{Api, ApiError};
use brocante_core::engine::{self, SyncError, SyncState};
use brocante_core::wow;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use text::t;

/// Server used unless the player changes it (set at build time with BROCANTE_SERVER).
const DEFAULT_SERVER: &str = match option_env!("BROCANTE_SERVER") {
    Some(url) => url,
    None => "https://brocante.danetcherry.workers.dev",
};
const CHECK_EVERY: Duration = Duration::from_secs(15);
const POLL_EVERY_SECS: i64 = 5 * 60;
const KEYRING_SERVICE: &str = "Brocante";
const BACKGROUND_FLAG: &str = "--background";
/// Version of the app, and of the addon it carries.
const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Where to get a newer app when the server refuses this one (the Microsoft Store page, later).
const UPDATE_URL: &str = "https://github.com/danetch/Brocante/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    server_url: String,
    wow_dir: Option<PathBuf>,
    /// Windows notifications for new orders and shipped purchases.
    #[serde(default = "yes")]
    notifications: bool,
    /// Install the embedded addon and keep it up to date.
    #[serde(default = "yes")]
    install_addon: bool,
}

fn yes() -> bool {
    true
}

impl Default for Config {
    fn default() -> Self {
        Config { server_url: DEFAULT_SERVER.to_string(), wow_dir: None, notifications: true, install_addon: true }
    }
}

/// What the settings window shows.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    logged_in: bool,
    battletag: Option<String>,
    server_url: String,
    wow_dir: Option<String>,
    wow_dir_valid: bool,
    addon_installed: bool,
    /// Version of the addon in the game folder, if any.
    addon_version: Option<String>,
    app_version: String,
    install_addon: bool,
    /// Set when the installed addon is newer than the app's and was left alone.
    addon_newer: bool,
    addon_error: Option<String>,
    /// Set when the server refuses this version: the minimum version it accepts.
    outdated: Option<String>,
    accounts: Vec<String>,
    syncing: bool,
    last_sync: Option<i64>,
    last_error: Option<String>,
    orders: usize,
    unknown_characters: Vec<String>,
    autostart: bool,
    notifications: bool,
}

struct Inner {
    config: Config,
    state: SyncState,
    token: Option<String>,
    battletag: Option<String>,
    syncing: bool,
    last_sync: Option<i64>,
    last_error: Option<String>,
    orders: usize,
    unknown_characters: Vec<String>,
    addon_newer: bool,
    addon_error: Option<String>,
    outdated: Option<String>,
}

struct Shared {
    inner: Mutex<Inner>,
    wake: tokio::sync::Notify,
    config_dir: PathBuf,
}

fn now_secs() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Persistence: settings and sync state as JSON files, the session token in the
// operating system's credential store (Windows Credential Manager).
// ---------------------------------------------------------------------------
fn load_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save_json<T: Serialize>(path: &Path, value: &T) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_vec_pretty(value) {
        let _ = std::fs::write(path, text);
    }
}

fn keyring_entry(server: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, server).ok()
}

fn load_token(server: &str) -> Option<String> {
    keyring_entry(server)?.get_password().ok()
}

fn store_token(server: &str, token: Option<&str>) {
    if let Some(entry) = keyring_entry(server) {
        let _ = match token {
            Some(t) => entry.set_password(t),
            None => entry.delete_credential(),
        };
    }
}

impl Shared {
    fn save_config(&self, config: &Config) {
        save_json(&self.config_dir.join("config.json"), config);
    }

    fn save_state(&self, state: &SyncState) {
        save_json(&self.config_dir.join("state.json"), state);
    }

    fn status(&self, app: &AppHandle) -> Status {
        let inner = self.inner.lock().unwrap();
        let retail = inner.config.wow_dir.as_deref().and_then(wow::retail_dir);
        Status {
            logged_in: inner.token.is_some(),
            battletag: inner.battletag.clone(),
            server_url: inner.config.server_url.clone(),
            wow_dir: inner.config.wow_dir.as_ref().map(|p| p.display().to_string()),
            wow_dir_valid: retail.is_some(),
            addon_installed: retail.as_deref().is_some_and(wow::addon_installed),
            addon_version: retail.as_deref().and_then(|r| addon::installed_version(&addon::addons_dir(r), addon::MAIN)),
            app_version: VERSION.to_string(),
            install_addon: inner.config.install_addon,
            addon_newer: inner.addon_newer,
            addon_error: inner.addon_error.clone(),
            outdated: inner.outdated.clone(),
            accounts: retail.as_deref().map(wow::accounts).unwrap_or_default().into_iter().map(|a| a.name).collect(),
            syncing: inner.syncing,
            last_sync: inner.last_sync,
            last_error: inner.last_error.clone(),
            orders: inner.orders,
            unknown_characters: inner.unknown_characters.clone(),
            autostart: app.autolaunch().is_enabled().unwrap_or(false),
            notifications: inner.config.notifications,
        }
    }
}

/// Sends the new status to the window and updates the tray tooltip and menu.
fn publish(app: &AppHandle) {
    let shared = app.state::<Arc<Shared>>();
    let status = shared.status(app);
    let _ = app.emit("status", &status);
    let line = status_line(&status);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(format!("Brocante — {line}")));
    }
    if let Some(item) = app.try_state::<MenuItem<tauri::Wry>>() {
        let _ = item.set_text(line);
    }
}

fn status_line(s: &Status) -> String {
    if s.outdated.is_some() {
        t("status_outdated").to_string()
    } else if !s.logged_in {
        t("status_logged_out").to_string()
    } else if !s.wow_dir_valid {
        t("status_no_wow").to_string()
    } else if let Some(err) = &s.last_error {
        format!("{} {err}", t("status_error"))
    } else if s.syncing {
        t("status_syncing").to_string()
    } else {
        t("status_ok").replace("{orders}", &s.orders.to_string())
    }
}

// ---------------------------------------------------------------------------
// Windows notifications: the game only reads new orders at login or /reload,
// so the player is told outside the game.
// ---------------------------------------------------------------------------
fn item_name(link: &str) -> String {
    let name = link.split("|h[").nth(1).and_then(|s| s.split("]|h").next()).unwrap_or("?");
    // Remove embedded icons such as the crafting-quality atlas ("|A:...|a").
    let mut out = String::new();
    let mut rest = name;
    while let Some(start) = rest.find("|A:") {
        out.push_str(&rest[..start]);
        rest = rest[start..].find("|a").map(|end| &rest[start + end + 2..]).unwrap_or("");
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn character_name(key: &str) -> &str {
    key.split('-').next().unwrap_or(key)
}

fn notify_changes(app: &AppHandle, report: &engine::Report) {
    let mut messages: Vec<(String, String)> = Vec::new();
    for o in &report.new_to_send {
        messages.push((
            t("notif_to_send_title").to_string(),
            t("notif_to_send")
                .replace("{item}", &item_name(&o.link))
                .replace("{qty}", &o.quantity.to_string())
                .replace("{buyer}", character_name(&o.buyer))
                .replace("{seller}", character_name(&o.seller)),
        ));
    }
    for o in &report.new_to_collect {
        let hours = o.pay_by.map(|p| ((p - now_secs()).max(0) + 1799) / 3600).unwrap_or(48);
        messages.push((
            t("notif_to_collect_title").to_string(),
            t("notif_to_collect")
                .replace("{item}", &item_name(&o.link))
                .replace("{qty}", &o.quantity.to_string())
                .replace("{seller}", character_name(&o.seller))
                .replace("{buyer}", character_name(&o.buyer))
                .replace("{hours}", &hours.to_string()),
        ));
    }
    for o in &report.collect_soon {
        let hours = o.pay_by.map(|p| ((p - now_secs()).max(0) + 1799) / 3600).unwrap_or(24);
        messages.push((
            t("notif_soon_title").to_string(),
            t("notif_soon")
                .replace("{item}", &item_name(&o.link))
                .replace("{buyer}", character_name(&o.buyer))
                .replace("{hours}", &hours.to_string()),
        ));
    }
    // Several changes at once: one summary rather than a burst of notifications.
    if messages.len() > 3 {
        messages = vec![(
            "Brocante".to_string(),
            t("notif_summary")
                .replace("{send}", &report.new_to_send.len().to_string())
                .replace("{collect}", &report.new_to_collect.len().to_string()),
        )];
    }
    for (title, body) in messages {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

// ---------------------------------------------------------------------------
// Installing and updating the addon
// ---------------------------------------------------------------------------
/// Installs the embedded addon, or updates it, if the setting allows it.
fn check_addon(app: &AppHandle, shared: &Shared) {
    let (enabled, wow_dir, notifications) = {
        let inner = shared.inner.lock().unwrap();
        (inner.config.install_addon, inner.config.wow_dir.clone(), inner.config.notifications)
    };
    let retail = wow_dir.as_deref().and_then(wow::retail_dir);
    let result = match (&retail, enabled) {
        (Some(retail), true) => Some(addon::ensure_installed(retail, embedded::ADDON_FILES, VERSION)),
        _ => None,
    };
    let mut message = None;
    {
        let mut inner = shared.inner.lock().unwrap();
        inner.addon_newer = false;
        inner.addon_error = None;
        match result {
            None | Some(Ok(Outcome::UpToDate)) => {}
            Some(Ok(Outcome::Installed)) => message = Some((t("notif_addon_installed_title"), t("notif_addon_installed"))),
            Some(Ok(Outcome::Updated { .. })) => message = Some((t("notif_addon_updated_title"), t("notif_addon_updated"))),
            Some(Ok(Outcome::NewerInstalled { .. })) => inner.addon_newer = true,
            Some(Err(e)) => inner.addon_error = Some(e.to_string()),
        }
    }
    if let (Some((title, body)), true) = (message, notifications) {
        let _ = app.notification().builder().title(title).body(body.replace("{version}", VERSION)).show();
    }
}

// ---------------------------------------------------------------------------
// Background synchronization
// ---------------------------------------------------------------------------
async fn worker(app: AppHandle, shared: Arc<Shared>) {
    let mut last_poll = 0i64;
    let mut last_addon_check = 0i64;
    loop {
        let forced = tokio::select! {
            _ = shared.wake.notified() => true,
            _ = tokio::time::sleep(CHECK_EVERY) => false,
        };
        // The addon is checked at start-up, on demand, and every few minutes (cheap: one .toc read).
        if forced || now_secs() - last_addon_check >= POLL_EVERY_SECS {
            last_addon_check = now_secs();
            check_addon(&app, &shared);
            publish(&app);
        }
        let (token, wow_dir, server, mut state) = {
            let inner = shared.inner.lock().unwrap();
            (inner.token.clone(), inner.config.wow_dir.clone(), inner.config.server_url.clone(), inner.state.clone())
        };
        let Some(token) = token else {
            if forced {
                publish(&app);
            }
            continue;
        };
        let changed = wow_dir.as_deref().is_some_and(|d| engine::has_changes(d, &state));
        if !(forced || changed || now_secs() - last_poll >= POLL_EVERY_SECS) {
            continue;
        }

        shared.inner.lock().unwrap().syncing = true;
        publish(&app);
        let result = engine::sync_once(&Api::new(&server), &token, wow_dir.as_deref(), &mut state, false).await;
        last_poll = now_secs();
        let mut tell_outdated = false;
        {
            let mut inner = shared.inner.lock().unwrap();
            inner.syncing = false;
            if !matches!(result, Err(SyncError::Api(ApiError::Outdated { .. }))) {
                inner.outdated = None;
            }
            match result {
                Ok(report) => {
                    if inner.config.notifications {
                        notify_changes(&app, &report);
                    }
                    inner.last_sync = Some(now_secs());
                    inner.orders = report.orders;
                    inner.unknown_characters = report.unknown_characters;
                    inner.last_error = report.warnings.first().cloned();
                    inner.state = state.clone();
                    shared.save_state(&state);
                }
                Err(SyncError::Api(ApiError::Unauthorized)) => {
                    // Session expired or revoked: the player must log in again.
                    inner.token = None;
                    inner.battletag = None;
                    store_token(&server, None);
                    inner.last_error = Some(t("error_session_expired").to_string());
                }
                Err(SyncError::Api(ApiError::Outdated { min_version })) => {
                    // Told once; the window and the tray say it until the app is updated.
                    tell_outdated = inner.outdated.is_none();
                    inner.last_error = Some(outdated_message(&min_version));
                    inner.outdated = Some(min_version);
                }
                Err(SyncError::NoWowDir) => inner.last_error = Some(t("status_no_wow").to_string()),
                Err(e) => inner.last_error = Some(e.to_string()),
            }
        }
        if tell_outdated {
            let _ = app.notification().builder().title(t("notif_outdated_title")).body(t("notif_outdated")).show();
        }
        publish(&app);
    }
}

fn outdated_message(min_version: &str) -> String {
    t("error_outdated").replace("{version}", VERSION).replace("{min}", min_version)
}

// ---------------------------------------------------------------------------
// Commands called by the settings window
// ---------------------------------------------------------------------------
type SharedState<'a> = State<'a, Arc<Shared>>;

#[tauri::command]
fn get_status(app: AppHandle, shared: SharedState) -> Status {
    shared.status(&app)
}

#[tauri::command]
fn set_wow_dir(app: AppHandle, shared: SharedState, path: String) -> Result<Status, String> {
    let picked = PathBuf::from(path);
    let retail = wow::retail_dir(&picked).ok_or_else(|| t("error_not_wow").to_string())?;
    let root = retail.parent().map(Path::to_path_buf).unwrap_or(retail);
    {
        let mut inner = shared.inner.lock().unwrap();
        inner.config.wow_dir = Some(root);
        inner.last_error = None;
        shared.save_config(&inner.config);
    }
    shared.wake.notify_one();
    Ok(shared.status(&app))
}

#[tauri::command]
fn set_server_url(app: AppHandle, shared: SharedState, url: String) -> Result<Status, String> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !(url.starts_with("https://") || url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1")) {
        return Err(t("error_bad_url").to_string());
    }
    {
        let mut inner = shared.inner.lock().unwrap();
        if inner.config.server_url != url {
            // Another server: another account, and nothing synchronized there yet.
            inner.config.server_url = url.clone();
            inner.token = load_token(&url);
            inner.battletag = None;
            inner.state = SyncState::default();
            shared.save_state(&inner.state);
            shared.save_config(&inner.config);
        }
    }
    shared.wake.notify_one();
    Ok(shared.status(&app))
}

#[tauri::command]
async fn login(app: AppHandle, shared: SharedState<'_>) -> Result<Status, String> {
    let server = shared.inner.lock().unwrap().config.server_url.clone();
    let api = Api::new(&server);
    let token = login::browser_login(&app, &api).await?;
    let me = api.me(&token).await.map_err(|e| match e {
        ApiError::Outdated { min_version } => outdated_message(&min_version),
        e => e.to_string(),
    })?;
    store_token(&server, Some(&token));
    {
        let mut inner = shared.inner.lock().unwrap();
        inner.token = Some(token);
        inner.battletag = me.battletag;
        inner.last_error = None;
        // Upload everything to this account.
        inner.state.uploaded_mtimes.clear();
    }
    shared.wake.notify_one();
    Ok(shared.status(&app))
}

#[tauri::command]
async fn logout(app: AppHandle, shared: SharedState<'_>) -> Result<Status, String> {
    let (server, token) = {
        let mut inner = shared.inner.lock().unwrap();
        inner.battletag = None;
        (inner.config.server_url.clone(), inner.token.take())
    };
    if let Some(token) = token {
        let _ = Api::new(&server).logout(&token).await;
    }
    store_token(&server, None);
    publish(&app);
    Ok(shared.status(&app))
}

#[tauri::command]
fn sync_now(shared: SharedState) {
    shared.wake.notify_one();
}

#[tauri::command]
fn set_autostart(app: AppHandle, shared: SharedState, enabled: bool) -> Status {
    let manager = app.autolaunch();
    let _ = if enabled { manager.enable() } else { manager.disable() };
    shared.status(&app)
}

#[tauri::command]
fn set_notifications(app: AppHandle, shared: SharedState, enabled: bool) -> Status {
    {
        let mut inner = shared.inner.lock().unwrap();
        inner.config.notifications = enabled;
        shared.save_config(&inner.config);
    }
    shared.status(&app)
}

#[tauri::command]
fn set_install_addon(app: AppHandle, shared: SharedState, enabled: bool) -> Status {
    {
        let mut inner = shared.inner.lock().unwrap();
        inner.config.install_addon = enabled;
        shared.save_config(&inner.config);
    }
    if enabled {
        shared.wake.notify_one();
    }
    shared.status(&app)
}

#[tauri::command]
fn open_update(app: AppHandle) {
    let _ = app.opener().open_url(UPDATE_URL, None::<&str>);
}

#[tauri::command]
fn open_site(app: AppHandle, shared: SharedState) {
    let url = shared.inner.lock().unwrap().config.server_url.clone();
    let _ = app.opener().open_url(url, None::<&str>);
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------
#[cfg(windows)]
fn registry_wow_dir() -> Option<PathBuf> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    for key in [r"SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft", r"SOFTWARE\Blizzard Entertainment\World of Warcraft"] {
        if let Ok(path) = hklm.open_subkey(key).and_then(|k| k.get_value::<String, _>("InstallPath")) {
            return Some(PathBuf::from(path));
        }
    }
    None
}

#[cfg(not(windows))]
fn registry_wow_dir() -> Option<PathBuf> {
    None
}

fn detect_wow_dir() -> Option<PathBuf> {
    let retail = wow::detect(registry_wow_dir().into_iter().chain(wow::candidate_dirs()))?;
    Some(retail.parent().map(Path::to_path_buf).unwrap_or(retail))
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", t("status_starting"), false, None::<&str>)?;
    let sync = MenuItem::with_id(app, "sync", t("menu_sync"), true, None::<&str>)?;
    let site = MenuItem::with_id(app, "site", t("menu_site"), true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", t("menu_settings"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", t("menu_quit"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[
        &status,
        &PredefinedMenuItem::separator(app)?,
        &sync,
        &site,
        &settings,
        &PredefinedMenuItem::separator(app)?,
        &quit,
    ])?;
    app.manage(status);
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("Brocante")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "sync" => app.state::<Arc<Shared>>().wake.notify_one(),
            "site" => {
                let url = app.state::<Arc<Shared>>().inner.lock().unwrap().config.server_url.clone();
                let _ = app.opener().open_url(url, None::<&str>);
            }
            "settings" => show_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // A second launch (e.g. from the Start menu) just shows the window of the running one.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![BACKGROUND_FLAG])))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            get_status, set_wow_dir, set_server_url, login, logout, sync_now, set_autostart, set_notifications, set_install_addon, open_update, open_site
        ])
        .on_window_event(|window, event| {
            // Closing the window keeps the app running in the notification area.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let config_dir = app.path().app_config_dir()?;
            let first_run = !config_dir.join("config.json").is_file();
            let mut config: Config = load_json(&config_dir.join("config.json"));
            if config.server_url.is_empty() {
                config.server_url = DEFAULT_SERVER.to_string();
            }
            if config.wow_dir.as_deref().and_then(wow::retail_dir).is_none() {
                config.wow_dir = detect_wow_dir();
            }
            let state: SyncState = load_json(&config_dir.join("state.json"));
            let token = load_token(&config.server_url);
            let shared = Arc::new(Shared {
                inner: Mutex::new(Inner {
                    config: config.clone(),
                    state,
                    token,
                    battletag: None,
                    syncing: false,
                    last_sync: None,
                    last_error: None,
                    orders: 0,
                    unknown_characters: vec![],
                    addon_newer: false,
                    addon_error: None,
                    outdated: None,
                }),
                wake: tokio::sync::Notify::new(),
                config_dir,
            });
            shared.save_config(&config);
            app.manage(shared.clone());

            if first_run {
                let _ = handle.autolaunch().enable();
            }
            build_tray(&handle)?;

            // Started with Windows: stay in the notification area once set up.
            let background = std::env::args().any(|a| a == BACKGROUND_FLAG);
            let ready = shared.inner.lock().unwrap().token.is_some() && config.wow_dir.is_some();
            if !(background && ready) {
                show_window(&handle);
            }

            tauri::async_runtime::spawn(worker(handle.clone(), shared.clone()));
            shared.wake.notify_one();
            // Name of the logged-in account, for the window.
            tauri::async_runtime::spawn(async move {
                let (server, token) = {
                    let inner = shared.inner.lock().unwrap();
                    (inner.config.server_url.clone(), inner.token.clone())
                };
                if let Some(token) = token {
                    if let Ok(me) = Api::new(&server).me(&token).await {
                        shared.inner.lock().unwrap().battletag = me.battletag;
                        publish(&handle);
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Brocante companion app");

    app.run(|_app, event| {
        // No window open is not a reason to quit: only the "Quit" menu item is.
        if let RunEvent::ExitRequested { api, code, .. } = event {
            if code.is_none() {
                api.prevent_exit();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{embedded::ADDON_FILES, item_name, VERSION};
    use brocante_core::addon;

    #[test]
    fn embeds_every_file_listed_in_the_tocs() {
        for name in [addon::MAIN, addon::DATA] {
            let toc_path = format!("{name}/{name}.toc");
            let toc = ADDON_FILES.iter().find(|f| f.path == toc_path).expect("toc embedded");
            let text = String::from_utf8_lossy(toc.bytes);
            assert_eq!(addon::toc_version(&text).as_deref(), Some(VERSION));
            for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
                let path = format!("{name}/{}", line.replace('\\', "/"));
                assert!(ADDON_FILES.iter().any(|f| f.path == path), "{path} is not embedded");
            }
        }
    }

    #[test]
    fn item_names_without_icons() {
        assert_eq!(item_name("|cff0070dd|Hitem:1|h[Lys de mana |A:Professions-ChatIcon-Quality-12-Tier1:17:15::1|a]|h|r"), "Lys de mana");
        assert_eq!(item_name("|cff0070dd|Hitem:1|h[Épée]|h|r"), "Épée");
    }
}
