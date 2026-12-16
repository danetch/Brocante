// Settings window of the Brocante companion app.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { open } = window.__TAURI__.dialog;

const TEXTS = {
  fr: {
    account: "Compte Battle.net",
    login: "Se connecter",
    logout: "Se déconnecter",
    loggedIn: "Connecté : {tag}",
    loggedInNoTag: "Connecté",
    loggedOut: "Connectez-vous pour publier vos annonces et recevoir vos commandes.",
    loggingIn: "Terminez la connexion dans votre navigateur…",
    game: "World of Warcraft",
    change: "Changer…",
    pickTitle: "Dossier World of Warcraft",
    noWow: "Dossier introuvable : indiquez le dossier « World of Warcraft ».",
    noAddon: "L'addon Brocante n'est pas installé dans ce dossier.",
    noAddonManual: "L'addon Brocante n'est pas installé : cochez « Installer et mettre à jour l'addon » ci-dessous.",
    addonVersion: "Addon Brocante {version} installé.",
    addonNewer: "Addon Brocante {version} installé, plus récent que celui de l'app ({app}) : laissé tel quel.",
    addonError: "Impossible d'installer l'addon : {error}",
    installAddon: "Installer et mettre à jour l'addon Brocante automatiquement",
    appVersion: "Version {version}",
    outdated: "Cette version de l'app ({version}) n'est plus acceptée par le serveur (minimum {min}). Installez la nouvelle version pour reprendre la synchronisation.",
    update: "Mettre à jour",
    accounts: "Comptes avec des données Brocante : {list}",
    noAccounts: "Pas encore de données Brocante : lancez le jeu avec l'addon, puis déconnectez-vous ou tapez /reload.",
    sync: "Synchronisation",
    syncNow: "Synchroniser",
    syncing: "Synchronisation en cours…",
    never: "Pas encore synchronisé.",
    lastSync: "Dernière synchronisation : {time} · {orders} commande(s) en cours",
    unknown: "Personnages inconnus de votre compte Battle.net : {list}. Reconnectez-vous s'ils sont nouveaux.",
    autostart: "Lancer Brocante au démarrage de Windows",
    notifications: "Me prévenir des nouvelles commandes et des envois (notifications Windows)",
    background: "Brocante reste dans la zone de notification (près de l'horloge) : fermer cette fenêtre ne l'arrête pas.",
    advanced: "Avancé",
    save: "Enregistrer",
    openSite: "Ouvrir le site Brocante",
    summaryOk: "Tout est prêt. Vos annonces sont publiées à chaque déconnexion du jeu.",
    summaryTodo: "Encore une étape pour commencer.",
  },
  en: {
    account: "Battle.net account",
    login: "Log in",
    logout: "Log out",
    loggedIn: "Logged in: {tag}",
    loggedInNoTag: "Logged in",
    loggedOut: "Log in to publish your listings and receive your orders.",
    loggingIn: "Finish logging in in your browser…",
    game: "World of Warcraft",
    change: "Change…",
    pickTitle: "World of Warcraft folder",
    noWow: "Folder not found: choose the \"World of Warcraft\" folder.",
    noAddon: "The Brocante addon is not installed in this folder.",
    noAddonManual: "The Brocante addon is not installed: tick \"Install and update the addon\" below.",
    addonVersion: "Brocante addon {version} installed.",
    addonNewer: "Brocante addon {version} installed, newer than the app's ({app}): left as it is.",
    addonError: "Could not install the addon: {error}",
    installAddon: "Install and update the Brocante addon automatically",
    appVersion: "Version {version}",
    outdated: "This version of the app ({version}) is no longer accepted by the server (minimum {min}). Install the new version to resume synchronization.",
    update: "Update",
    accounts: "Accounts with Brocante data: {list}",
    noAccounts: "No Brocante data yet: start the game with the addon, then log out or type /reload.",
    sync: "Synchronization",
    syncNow: "Synchronize",
    syncing: "Synchronizing…",
    never: "Not synchronized yet.",
    lastSync: "Last synchronization: {time} · {orders} order(s) in progress",
    unknown: "Characters unknown to your Battle.net account: {list}. Log in again if they are new.",
    autostart: "Start Brocante with Windows",
    notifications: "Tell me about new orders and shipments (Windows notifications)",
    background: "Brocante stays in the notification area (next to the clock): closing this window does not stop it.",
    advanced: "Advanced",
    save: "Save",
    openSite: "Open the Brocante site",
    summaryOk: "All set. Your listings are published each time you log out of the game.",
    summaryTodo: "One more step to get started.",
  },
};
const lang = navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
const tr = (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
document.documentElement.lang = lang;
document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = tr(el.dataset.t); });

const $ = (id) => document.getElementById(id);
let loggingIn = false;

function render(s) {
  $("account-text").textContent = loggingIn ? tr("loggingIn")
    : s.loggedIn ? (s.battletag ? tr("loggedIn", { tag: s.battletag }) : tr("loggedInNoTag"))
    : tr("loggedOut");
  $("login").hidden = s.loggedIn;
  $("login").disabled = loggingIn;
  $("logout").hidden = !s.loggedIn;

  $("wow-dir").textContent = s.wowDir ?? "—";
  const notes = [];
  if (!s.wowDirValid) notes.push(tr("noWow"));
  else if (s.addonError) notes.push(tr("addonError", { error: s.addonError }));
  else if (!s.addonInstalled) notes.push(tr(s.installAddon ? "noAddon" : "noAddonManual"));
  else if (s.addonNewer) notes.push(tr("addonNewer", { version: s.addonVersion ?? "?", app: s.appVersion }));
  else if (s.addonVersion) notes.push(tr("addonVersion", { version: s.addonVersion }));
  if (s.wowDirValid) notes.push(s.accounts.length ? tr("accounts", { list: s.accounts.join(", ") }) : tr("noAccounts"));
  $("wow-notes").textContent = notes.join(" ");

  $("sync-text").textContent = s.syncing ? tr("syncing")
    : s.lastSync ? tr("lastSync", { time: new Date(s.lastSync * 1000).toLocaleString(lang), orders: s.orders })
    : tr("never");
  $("sync-now").disabled = !s.loggedIn || s.syncing;
  $("sync-error").textContent = s.outdated ? "" : (s.lastError ?? "");
  $("outdated").hidden = !s.outdated;
  $("outdated-text").textContent = s.outdated ? tr("outdated", { version: s.appVersion, min: s.outdated }) : "";
  $("unknown").textContent = s.unknownCharacters.length ? tr("unknown", { list: s.unknownCharacters.join(", ") }) : "";

  $("autostart").checked = s.autostart;
  $("notifications").checked = s.notifications;
  $("install-addon").checked = s.installAddon;
  $("app-version").textContent = tr("appVersion", { version: s.appVersion });
  if (document.activeElement !== $("server-url")) $("server-url").value = s.serverUrl;

  const ready = s.loggedIn && s.wowDirValid && s.addonInstalled;
  $("summary").textContent = ready ? tr("summaryOk") : tr("summaryTodo");
  $("summary").className = "summary" + (ready ? " ok" : "");
}

async function call(command, args) {
  try {
    render(await invoke(command, args));
  } catch (err) {
    $("sync-error").textContent = String(err);
  }
}

$("login").addEventListener("click", async () => {
  loggingIn = true;
  render(await invoke("get_status"));
  try {
    render(await invoke("login"));
  } catch (err) {
    $("sync-error").textContent = String(err);
  } finally {
    loggingIn = false;
    render(await invoke("get_status"));
  }
});
$("logout").addEventListener("click", () => call("logout"));
$("sync-now").addEventListener("click", () => invoke("sync_now"));
$("open-site").addEventListener("click", () => invoke("open_site"));
$("update").addEventListener("click", () => invoke("open_update"));
$("autostart").addEventListener("change", (e) => call("set_autostart", { enabled: e.target.checked }));
$("notifications").addEventListener("change", (e) => call("set_notifications", { enabled: e.target.checked }));
$("install-addon").addEventListener("change", (e) => call("set_install_addon", { enabled: e.target.checked }));
$("pick-dir").addEventListener("click", async () => {
  const path = await open({ directory: true, title: tr("pickTitle") });
  if (path) call("set_wow_dir", { path });
});
$("save-server").addEventListener("click", async () => {
  try {
    $("server-error").textContent = "";
    render(await invoke("set_server_url", { url: $("server-url").value }));
  } catch (err) {
    $("server-error").textContent = String(err);
  }
});

listen("status", (event) => render(event.payload));
invoke("get_status").then(render);
