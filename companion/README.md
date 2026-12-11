# Brocante — app compagnon

Petite app Windows qui vit dans la zone de notification (près de l'horloge) et fait le lien
entre l'addon et le serveur. Licence : GPL-3.0.

- À chaque fois que le jeu écrit les données de l'addon (déconnexion, `/reload`), elle envoie
  les annonces et le journal au serveur.
- Toutes les 5 minutes, elle récupère les commandes en cours et les écrit dans
  `Interface/AddOns/Brocante_Data/Data.lua`, que l'addon lit à la connexion ou au `/reload`.
- Connexion Battle.net par le navigateur ; le jeton de session est rangé dans le gestionnaire
  d'identifiants de Windows.
- Elle installe l'addon (`Brocante` et `Brocante_Data`, embarqués dans l'app) dans `Interface/AddOns`
  et le met à jour quand l'app change de version (réglage désactivable). Une version plus récente
  installée à la main n'est pas touchée ; `Data.lua` n'est jamais écrasé par l'installation.
- Le dossier World of Warcraft est trouvé tout seul (registre de Windows, emplacements
  courants) ou choisi dans la fenêtre de réglages.

## Organisation

| Dossier | Contenu |
|---|---|
| `core/` | Partie indépendante de Windows, testée : installation de l'addon (`addon.rs`), lecture des SavedVariables (`lua.rs`), requête de synchronisation et `Data.lua` (`protocol.rs`), fichiers du jeu (`wow.rs`), client HTTP (`api.rs`), passe de synchronisation (`engine.rs`) |
| `src-tauri/` | App Tauri : icône et menu de la zone de notification, synchronisation en tâche de fond, connexion, réglages |
| `ui/` | Fenêtre de réglages (HTML/CSS/JS sans dépendance) |

## Développement

**Version** : l'app et l'addon ont un seul numéro de version, à changer en même temps dans
`companion/Cargo.toml` et dans `## Version` des deux `.toc` (`src-tauri/build.rs` refuse de compiler sinon).
Les fichiers de l'addon sont embarqués à la compilation : recompiler l'app après toute modification de l'addon.

```sh
npm install
cargo test --workspace
npm run dev                      # lance l'app (serveur local par défaut : http://localhost:8787)
BROCANTE_SERVER=https://… npm run build
```

Test contre un serveur, sans interface :

```sh
cargo run -p brocante-core --example sync_once -- <url du serveur> <jeton> "<dossier World of Warcraft>"
```

Les versions Windows sont compilées par GitHub Actions (`.github/workflows/ci.yml`) ;
l'adresse du serveur est `https://brocante.danetcherry.workers.dev` par défaut (variable de dépôt `BROCANTE_SERVER` pour en changer).
La distribution passera par le Microsoft Store (paquet MSIX signé par Microsoft, sans alerte
SmartScreen).
