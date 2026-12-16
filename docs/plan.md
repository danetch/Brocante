# Brocante — plan de mise en place


## Objectif

Permettre aux joueurs de proposer les objets qu'ils possèdent sans s'en servir
(objets à faible rotation : BoE, recettes, mascottes en cage, jouets échangeables…)
et de les vendre **par courrier en contre-remboursement (COD)**, sans avoir à les
reposter des dizaines de fois à l'hôtel des ventes.

Trois composants :

| Composant | Rôle |
|---|---|
| **Addon** (Lua, en jeu) | Inventorier, marquer les objets à vendre, préparer les envois COD, vérifier les COD reçus, détecter paiements et retours |
| **App compagnon** (desktop) | Faire le pont entre les fichiers de l'addon et le serveur (l'addon n'a pas d'accès réseau) |
| **Serveur + site web** | Stocker annonces et commandes, authentifier via Battle.net, afficher le catalogue, gérer réservations et expirations |

Pour la v1, **la recherche et la consultation du catalogue se font uniquement sur le site web.**
L'addon ne contient pas de catalogue.

---

## Contraintes retenues

### Jeu (Retail)
- **Royaume** : courrier avec or ou objets non liés au compte impossible entre royaumes non connectés
  → le marché est partitionné par **groupe de royaumes connectés** (`connected_realm_id`).
- **Faction** : impossible d'envoyer un courrier à une cible inamicale (testé en jeu)
  → partition supplémentaire par **faction**.
  → Un acheteur peut commander avec n'importe lequel de ses personnages compatibles
  (même groupe de royaumes + même faction que le vendeur).
- **Délai** : 1 h de livraison entre comptes différents quand le courrier contient objet ou or
  (immédiat entre membres d'une même guilde).
- **Expiration COD** : 2 jours (affiché en jeu), puis retour automatique à l'expéditeur.
  Ne pas coder en dur : lire la durée restante dans la boîte de réception.
- **Plafond de destinataires uniques** ayant du courrier en attente : à garder en tête pour les gros vendeurs.
- **v1 : un objet (ou une pile) par courrier**, pour simplifier le rapprochement commande ↔ courrier.

### Addon
- Aucun accès réseau : échanges uniquement par fichiers.
- Les SavedVariables ne sont écrites qu'à la déconnexion ou au `/reload`.
- Le retour serveur → jeu passe par un **addon de données séparé** (`Brocante_Data/Data.lua`)
  écrit par l'app et chargé à la connexion / au `/reload` (même principe que TSM).
  L'app n'écrit jamais dans les SavedVariables de l'addon principal.
- Chaque envoi de courrier est déclenché par un clic du joueur. Pas d'envoi en lot automatique.

### CGU / politique des addons
- Addon gratuit, code lisible (pas d'obfuscation), aucune sollicitation de dons ni publicité en jeu.
- Aucune transaction en argent réel, sous aucune forme. Or contre objets uniquement.
- L'addon ne diffuse jamais d'annonces (canaux, chuchotements, inconnus).
- Pas d'impact négatif sur les serveurs (pas de spam de courrier).
- Lire les conditions d'utilisation de l'API développeur Blizzard avant la phase 3.

---

## Flux d'une vente

```
Vendeur (jeu)            App vendeur        Serveur / site         App acheteur     Acheteur (jeu)
     |                        |                   |                      |                |
 1. marque objets à vendre    |                   |                      |                |
 2. déconnexion  ───────────► upload annonces ──► catalogue                               |
     |                        |                   | ◄── 3. commande sur le site (perso compatible)
     |                        | ◄── commandes ─── | réservation (objet verrouillé)        |
 4. connexion : « 1 commande à envoyer »          |                      |                |
 5. clic → courrier COD préparé, joueur valide    |                      |                |
 6. déconnexion ────────────► statut "sent" ────► |                      |                |
     |                        |                   | ── commande envoyée ►| Data.lua       |
     |                        |                   |                      |     7. à l'ouverture du COD :
     |                        |                   |                      |        vérification objet attendu
     |                        |                   |                      |     8. paie le COD
 9. reçoit le paiement        |                   | ◄── "paid" (acheteur) ── déconnexion  |
10. déconnexion ────────────► "paid" (vendeur) ─► rapprochement → transaction close, réputation
```

### Statuts d'une commande

```
requested ──► reserved ──► sent ──► paid
    │             │          │
    └► cancelled  └► expired └► returned (COD non payé sous 2 jours)
```

- `reserved → expired` : le vendeur n'a pas expédié dans le délai (ex. 72 h).
- `sent → returned` : l'addon du vendeur voit l'objet revenir.
- `paid` n'est définitif qu'après confirmation des deux côtés (ou d'un seul côté + délai).

---

## Étapes

### Phase 0 — Cadrage
- [x] Confirmer les contraintes de courrier (royaume, faction, délai COD 2 jours)
- [x] Vérifier la compatibilité avec les CGU et la politique des addons
- [x] Choisir le nom : **Brocante**
- [x] Créer le repo GitHub (`danetch/Brocante`)
- [x] Licence : GPL-3.0 (addon, app, site), AGPL-3.0 (serveur)
- [x] Structure du repo :
  ```
  /addon          addon principal
  /addon-data     addon de données (gabarit, rempli par l'app)
  /companion      app compagnon
  /server         API (Workers + D1) et site (server/public)
  /tests          tests de la logique de l'addon (Lua 5.1)
  /docs           ce plan, formats de fichiers
  ```
- [x] Rédiger `docs/formats.md` : format des SavedVariables et du fichier `Data.lua` (versionné)
- [ ] Tester en jeu un COD entre deux comptes différents (délai d'1 h, expiration, retour) : test prévu avec un membre de la guilde

### Phase 1 — Addon (hors ligne, testable seul)
1. ✅ **Squelette** : `.toc`, chargement, commande `/broc` (et `/brocante`), SavedVariables par compte et par personnage.
2. ✅ **Inventaire** : scan des sacs, banque, banque de bataillon ; identification fine des objets
   (lien complet avec bonus IDs, lien de mascotte pour les mascottes en cage).
3. ✅ **Mise en vente** : interface pour cocher un objet, fixer un prix (suggestion Auctionator ou prix PNJ × multiplicateur), retirer une annonce ; mise en vente de l'onglet de banque affiché (bouton « Brocante : tout mettre en vente », à gauche de « Tout déposer »), retrait de toutes les annonces.
   Stocker `personnage`, `royaume`, `faction`, `itemLink`, `quantité`, `prix`, `last_seen`.
4. ✅ **Détection de disparition** : si un objet mis en vente n'est plus dans l'inventaire
   (vendu à l'AH, détruit…), le marquer comme retiré.
5. ✅ **Lecture des commandes** depuis `Brocante_Data` : liste « commandes à envoyer » à l'ouverture de la boîte aux lettres.
6. ✅ **Préparation du courrier COD** : un clic remplit destinataire, objet, montant COD et sujet normalisé
   (ex. `[Broc] #<id commande>`). Le joueur valide l'envoi.
6b. ✅ **Préparation à la banque** : panneau à côté de la banque listant les commandes à envoyer ; « Sortir » / « Tout sortir » déplace les quantités commandées de la banque et de la banque de bataillon vers les sacs.
6c. ✅ **Mode automatique** : un objet dont l'enchère a expiré deux fois (comptées sur tout le compte, à la reprise de l'objet dans le courrier d'expiration) est mis en vente au prix suggéré ; `/broc auto on|off`.
6d. ✅ **Options** (Échap > Options > AddOns > Brocante, `/broc options`) : règle de prix (par défaut le plus haut entre
   PNJ ×2 et 50 % du prix HV), multiplicateur, part du prix HV, âge maximal d'un prix HV (les objets invendus gardent
   des prix irréalistes), mode automatique et nombre d'expirations, style d'alerte.
6e. ✅ **Alertes à la connexion** : commandes à envoyer (vendeur) et commandes arrivées (acheteur), au centre de l'écran
   avec un son ou dans la discussion.
7. ✅ **Vérification côté acheteur** : à l'ouverture d'un COD, comparer l'objet joint à la commande attendue
   (itemID + bonus IDs + quantité + montant). Alerte bien visible en cas d'écart ou de COD inconnu.
8. ✅ **Journal d'événements** : envois, paiements reçus (courrier de paiement COD), retours, COD acceptés.
   C'est ce journal que l'app envoie au serveur.
9. ✅ Localisation FR / EN.

### Phase 2 — App compagnon (Tauri, Windows) — voir `companion/README.md`
1. ✅ Choix technique : Tauri (Rust + petite fenêtre web), distribution par le Microsoft Store.
2. ✅ Localisation du dossier WoW (registre, emplacements courants, choix manuel) et des comptes `WTF/Account/*`.
3. ✅ Lecteur de SavedVariables (Lua → JSON), testé sur un vrai fichier (9 personnages, 175 annonces, 189 événements).
4. ✅ Connexion Battle.net par le navigateur (retour sur 127.0.0.1), jeton dans le gestionnaire d'identifiants Windows.
5. ✅ Synchronisation : envoi à chaque écriture de Brocante.lua, commandes récupérées toutes les 5 min,
   `Data.lua` réécrit seulement s'il change (écriture atomique).
6. ✅ Icône dans la zone de notification (état, synchroniser, site, réglages, quitter), démarrage avec Windows.
7. [ ] Paquet MSIX et publication sur le Microsoft Store (mises à jour de l'app automatiques par le Store).
8. ✅ Contrôle de version : l'app envoie sa version dans son User-Agent (`BrocanteCompanion/<version>`) ; le serveur
   refuse les versions inférieures à `MIN_APP_VERSION` (`server/wrangler.jsonc`) avec un code 426 ; l'app arrête
   de synchroniser, prévient une fois (notification), affiche un bandeau « Mettre à jour » (page des releases GitHub
   en attendant le Store) et réessaie toutes les 5 min.
9. ✅ L'app installe et met à jour l'addon elle-même (pas de CurseForge / Wago) : les fichiers des deux addons
   sont embarqués dans l'app à la compilation, une seule version pour les deux (`companion/Cargo.toml` = `## Version`
   des `.toc`, vérifié à la compilation et par le workflow Release). Installation dans `Interface/AddOns` via un dossier
   temporaire puis renommage ; une version plus récente installée à la main est laissée telle quelle ; dans
   `Brocante_Data`, seul le `.toc` est mis à jour (`Data.lua` n'est créé que s'il manque). Vérification au démarrage,
   puis toutes les 5 min ; notification « /reload » après une mise à jour ; case à cocher pour la désactiver.
10. ✅ Release GitHub de bêta : workflow `release.yml` (Actions > Release > Run workflow, ou tag `v*`) qui publie
   l'installateur NSIS non signé et un zip de l'addon. En attendant le Store et l'installation de l'addon par l'app.

### Phase 3 — Serveur (Cloudflare Workers + D1) — voir `server/README.md`
1. ✅ Schéma de données (`server/migrations/0001_init.sql`) : utilisateurs, royaumes, personnages,
   annonces, commandes, événements, sessions.
2. ✅ Connexion Battle.net (scope `wow.profile`) : personnages du compte, groupes de royaumes connectés
   (API Game Data, en cache), sessions web (cookie) et app (jeton).
3. ✅ API : synchronisation de l'app, catalogue par marché (groupe de royaumes × faction),
   commandes avec réservation atomique, annulation, historique.
4. ✅ Réservation : un seul acheteur par annonce, 72 h pour envoyer, 20 commandes ouvertes max par acheteur.
5. ✅ Tâches planifiées : commandes non envoyées expirées, annonces périmées masquées, nettoyage.
6. ✅ Rapprochement des événements vendeur / acheteur → statut final ; réputation (ventes réussies,
   commandes jamais envoyées).
7. ✅ Mise en ligne : https://brocante.danetcherry.workers.dev, base D1 `brocante-eu` (Europe de l'Ouest),
   déploiement automatique (`deploy.yml`) à chaque push sur `server/**`. Domaine personnalisé : plus tard.
8. ✅ Limitation de débit : liaisons « rate limiting » de Cloudflare (pas d'écriture D1) ; connexion 20/min par IP,
   lectures `/api/*` 300/min par IP, écritures 30/min par compte ; 429 `rate_limited` + `Retry-After`.

### Phase 4 — Site web (servi par le même Worker, `server/public/`)
1. ✅ Connexion Battle.net (cookie de session, requêtes modifiantes limitées à l'origine du site).
2. ✅ Catalogue par marché : public (groupe de royaumes × faction, le plus actif par défaut) ou, connecté,
   pour le personnage choisi (celui du marché le plus fourni par défaut) ; recherche sans accents, pagination.
3. ✅ Chaque annonce : couleur de qualité, info-bulle Wowhead (bonus IDs compris), vendeur et réputation, ancienneté.
4. ✅ Commande avec confirmation (délais d'envoi et de paiement expliqués), « Mes commandes » (statut, échéance,
   annulation), « Mes annonces » telles que publiées par l'app.
5. ✅ Français / anglais selon le navigateur.
6. ✅ Catalogue de tous les marchés (filtres marché / faction facultatifs) : chaque annonce indique si l'un de mes
   personnages peut la recevoir, sinon quel personnage créer (un reroll + la banque de bataillon suffisent).
7. ✅ Page d'accueil : grande barre de recherche avec suggestions, statistiques (objets en vente, vendeurs,
   groupes de royaumes, ventes conclues, or échangé).

### Phase 5 — Bêta fermée
- Test complet avec la guilde sur un seul groupe de royaumes.
- Scénarios : vente normale, COD non payé, objet vendu ailleurs entre-temps,
  mauvais objet envoyé, deux acheteurs simultanés, app non lancée.

### Phase 6 — Publication
- Publication de l'app sur le Microsoft Store ; l'addon est installé et mis à jour par l'app
  (pas de CurseForge / Wago, décision prise).
- Documentation utilisateur FR / EN.

### Plus tard, seulement quand ce sera nécessaire — Version macOS
Pas de joueur Mac pour la bêta : à faire seulement si des joueurs Mac le demandent. Le Microsoft Store ne
couvre que Windows ; le Mac demande sa propre compilation et son propre canal.
- Compilation Mac par Tauri sur un runner macOS de GitHub Actions (`.dmg` universel Intel + Apple Silicon) ;
  la détection de WoW connaît déjà `/Applications/World of Warcraft`. À vérifier : démarrage avec la session,
  icône dans la barre des menus, notifications, test réel avec un joueur Mac.
- Canal retenu : **téléchargement direct signé « Developer ID » et notarisé** (Apple Developer Program, 99 USD/an ;
  la notarisation est un contrôle automatique de quelques minutes, intégrable au workflow Release). Mises à jour
  par le module de mise à jour de Tauri (clé de signature à part). Sans signature, macOS Sequoia oblige à passer
  par Réglages > Confidentialité et sécurité > « Ouvrir quand même » : tolérable pour quelques testeurs, pas plus.
- Mac App Store écarté : relecture humaine, app en sandbox (choix du dossier WoW par le joueur), risque de refus
  parce que l'app installe l'addon dans le dossier d'une autre application.

---

## Prochaines étapes (dans l'ordre)
1. Test réel à deux comptes avec un membre de la guilde (release `v0.1.0-beta2`), puis relire les SavedVariables
   pour vérifier l'enchaînement commande → envoi → paiement.
2. Phase 2.7 : paquet MSIX et Microsoft Store (compte Partner Center individuel gratuit à créer par danetch).
3. Phase 5 : bêta avec la guilde, puis décisions ci-dessous.

## À décider pendant la bêta
- Sanctions automatiques : limiter les acheteurs aux impayés répétés (par ex. 2 en 30 jours → une seule commande
  en cours pendant 2 semaines) et masquer les vendeurs qui n'envoient pas (2 en 30 jours → annonces masquées
  une semaine). Pour l'instant, seule la réputation est affichée.
- Relance entre addons (acheteur et vendeur connectés en même temps) si des commandes traînent.

## Questions ouvertes
- Prix de référence (API AH de Blizzard) affiché à côté des annonces : v1 ou plus tard ?
- Gestion des piles partielles (vendre 5 sur 20).
- Réputation : simple compteur ou note ?

## Nom
**Brocante** — slash `/broc` et `/brocante`. Repo : `danetch/Brocante`.
