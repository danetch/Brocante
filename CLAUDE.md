# Brocante — notes pour reprendre le travail

Lire d'abord `docs/plan.md` (état de chaque phase et **prochaines étapes**), puis `docs/formats.md`
(formats échangés entre addon, app et serveur). Le propriétaire (danetch) parle français : répondre en français.

## Le projet
Système d'échange d'objets World of Warcraft (Retail, Midnight, `## Interface: 120107`) à faible rotation, par
courrier contre remboursement (COD). Uniquement de l'or du jeu, jamais d'argent réel.
- `addon/Brocante` : addon Lua (annonces, préparation à la banque, courrier COD, vérification, options, alertes).
- `addon-data/Brocante_Data` : addon de données ; `Data.lua` est écrit par l'app, lu par le jeu au chargement.
- `companion/` : app Tauri 2 (Windows, zone de notification). `core/` = logique testable (lecteur SavedVariables,
  détection WoW, synchro), `src-tauri/` = app. Fait le pont SavedVariables ↔ serveur.
- `server/` : Cloudflare Workers (Hono) + D1, API et site (`server/public`, FR/EN).
  En ligne : https://brocante.danetcherry.workers.dev
- `tests/addon_logic.lua` : tests de l'addon avec des simulacres de l'API WoW (Lua 5.1).

## Contraintes du jeu à garder en tête
- Pas de courrier vers un royaume non connecté ni vers la faction adverse ; un marché = groupe de royaumes connectés × faction.
- COD : 2 jours pour payer ; un courrier avec objet entre deux comptes met 1 h.
- Les addons n'ont pas de réseau ; les SavedVariables ne sont écrites qu'à la déconnexion ou au `/reload`.
- Aucune automatisation du jeu (CGU Blizzard) : chaque envoi est validé par le joueur.
- Pas de traitement spécial des marchandises (commodities) : le joueur ne doit pas avoir de règles à apprendre.
- Objets liés au bataillon exclus des annonces.

## Décisions prises (ne pas remettre en cause sans demander)
- Distribution de l'app par le Microsoft Store (pas de SmartScreen, mises à jour automatiques).
- **L'app installe et met à jour l'addon** ; pas de CurseForge / Wago.
- Le catalogue montre toutes les annonces, tous royaumes et factions ; il indique seulement quel personnage il faudrait.
- Règle de prix par défaut : max(PNJ × 2, 50 % du prix HV), prix HV ignoré s'il est trop ancien ; réglable.
- Sanctions automatiques : à décider pendant la bêta (voir le plan).

## Commandes
- Addon : `lua5.1 tests/addon_logic.lua` (doit afficher « ALL TESTS PASSED »).
- Serveur : `cd server && npm ci && npm run typecheck && npm test` (`.npmrc` met `legacy-peer-deps`).
  En local : `npx wrangler dev`, ouvrir `http://localhost:8787` (pas 127.0.0.1 : contrôle d'Origin).
- App : `cd companion && cargo test -p brocante-core` ; la compilation Windows se fait dans la CI.

## CI et déploiement
- `ci.yml` : tests addon, serveur, cœur de l'app, compilation Windows (artefact NSIS).
- `deploy.yml` : **tout push touchant `server/**` déploie en production**. Ne pousser sur `server/` que si la demande
  couvre un déploiement.
- `release.yml` : Actions > Release > Run workflow (ou tag `v*`) publie l'installateur et un zip de l'addon.
- Secrets dans les secrets du dépôt GitHub (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, BNET_CLIENT_ID,
  BNET_CLIENT_SECRET, HASH_SECRET). Ne jamais demander un secret dans la conversation.

## Travailler sur le PC de danetch (si la session est reliée à son ordinateur)
- Dossier de l'addon, en écriture : `F:\World of Warcraft\_retail_\Interface\AddOns`
  (y copier `Brocante` et `Brocante_Data` pour tester en jeu ; ne pas écraser un `Data.lua` écrit par l'app).
- En **lecture seule**, jamais modifiés : `F:\World of Warcraft\_retail_\WTF\Account\DANETCHERRY\SavedVariables`
  (`Brocante.lua`, `!BugGrabber.lua`) et `F:\World of Warcraft\_retail_\Logs` (`taint.log`).
- Personnages de test : Lofo-Ysondre et Lofocet-Ysondre ; commandes de test : `/broc test Nom-Royaume`.

## Version
Une seule version pour l'app et l'addon : `companion/Cargo.toml` et `## Version` des deux `.toc` (vérifié par
`companion/src-tauri/build.rs`). Le tag de release doit être `v<version>` ou `v<version>-suffixe` (ex. `v0.1.0-beta2`).
L'app installe l'addon embarqué si celui en place est plus ancien ; une copie de même version n'est pas écrasée.
Pour obliger les joueurs à mettre l'app à jour : `MIN_APP_VERSION` dans `server/wrangler.jsonc` (le push déploie) ;
le serveur répond 426 aux apps plus anciennes (version lue dans le User-Agent `BrocanteCompanion/<version>`).

## Commits
Auteur `danetch <danetch@users.noreply.github.com>`, messages en français, terminés par la ligne
`Co-Authored-By:` du modèle utilisé.
