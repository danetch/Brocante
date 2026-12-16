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
        "notif_to_send_title" => if fr { "Nouvelle commande Brocante" } else { "New Brocante order" },
        "notif_to_send" => if fr { "{item} ×{qty} pour {buyer}, à envoyer depuis {seller}. En jeu : /reload pour la voir." } else { "{item} ×{qty} for {buyer}, to send from {seller}. In game: /reload to see it." },
        "notif_to_collect_title" => if fr { "Votre commande est expédiée" } else { "Your order has been shipped" },
        "notif_to_collect" => if fr { "{item} ×{qty} envoyé par {seller} : récupérez-le avec {buyer} à la boîte aux lettres (sous {hours} h)." } else { "{item} ×{qty} sent by {seller}: collect it with {buyer} at a mailbox (within {hours} h)." },
        "notif_summary" => if fr { "{send} commande(s) à envoyer, {collect} commande(s) à récupérer. En jeu : /reload." } else { "{send} order(s) to send, {collect} order(s) to collect. In game: /reload." },
        "notif_soon_title" => if fr { "Commande à récupérer" } else { "Order to collect" },
        "notif_soon" => if fr { "Plus que {hours} h pour récupérer {item} avec {buyer} : sinon il repart chez le vendeur." } else { "Only {hours} h left to collect {item} with {buyer}: otherwise it goes back to the seller." },
        "notif_addon_installed_title" => if fr { "Addon Brocante installé" } else { "Brocante addon installed" },
        "notif_addon_installed" => if fr { "Version {version}. Lancez le jeu, ou tapez /reload s'il est ouvert." } else { "Version {version}. Start the game, or type /reload if it is running." },
        "notif_addon_updated_title" => if fr { "Addon Brocante mis à jour" } else { "Brocante addon updated" },
        "notif_addon_updated" => if fr { "Version {version}. En jeu : /reload pour l'utiliser." } else { "Version {version}. In game: /reload to use it." },
        "status_outdated" => if fr { "Mise à jour de l'app nécessaire" } else { "App update required" },
        "error_outdated" => if fr { "Cette version de l'app ({version}) n'est plus acceptée par le serveur (minimum {min}) : mettez-la à jour." } else { "This version of the app ({version}) is no longer accepted by the server (minimum {min}): please update it." },
        "notif_outdated_title" => if fr { "Mettez à jour Brocante" } else { "Please update Brocante" },
        "notif_outdated" => if fr { "Cette version de l'app est trop ancienne : la synchronisation est arrêtée. Ouvrez les réglages pour la mettre à jour." } else { "This version of the app is too old: synchronization has stopped. Open the settings to update it." },
        _ => "?",
    }
}
