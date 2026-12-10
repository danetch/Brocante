//! Texts shown outside the settings window (tray menu, login page, errors), in French or English.

use std::sync::OnceLock;

fn french() -> bool {
    static FRENCH: OnceLock<bool> = OnceLock::new();
    *FRENCH.get_or_init(|| sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("fr")))
}

pub fn t(key: &str) -> &'static str {
    let fr = french();
    match key {
        "status_starting" => if fr { "Démarrage…" } else { "Starting…" },
        "status_logged_out" => if fr { "Non connecté" } else { "Not logged in" },
        "status_no_wow" => if fr { "Dossier World of Warcraft introuvable" } else { "World of Warcraft folder not found" },
        "status_error" => if fr { "Erreur :" } else { "Error:" },
        "status_syncing" => if fr { "Synchronisation…" } else { "Synchronizing…" },
        "status_ok" => if fr { "À jour · {orders} commande(s) en cours" } else { "Up to date · {orders} order(s) in progress" },
        "menu_sync" => if fr { "Synchroniser maintenant" } else { "Synchronize now" },
        "menu_site" => if fr { "Ouvrir le site Brocante" } else { "Open the Brocante site" },
        "menu_settings" => if fr { "Réglages…" } else { "Settings…" },
        "menu_quit" => if fr { "Quitter" } else { "Quit" },
        "login_done" => if fr { "Connexion réussie. Vous pouvez fermer cet onglet." } else { "Logged in. You can close this tab." },
        "error_login_timeout" => if fr { "Connexion abandonnée (délai dépassé)." } else { "Login abandoned (timed out)." },
        "error_session_expired" => if fr { "Session expirée : reconnectez-vous." } else { "Session expired: please log in again." },
        "error_not_wow" => if fr { "Ce dossier ne contient pas World of Warcraft (_retail_)." } else { "This folder does not contain World of Warcraft (_retail_)." },
        "error_bad_url" => if fr { "Adresse de serveur invalide (https:// attendu)." } else { "Invalid server address (https:// expected)." },
        _ => "?",
    }
}
