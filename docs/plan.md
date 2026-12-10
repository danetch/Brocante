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
- [ ] Vérifier que le nom est libre sur CurseForge / Wago
- [x] Créer le repo GitHub (`danetch/Brocante`)
- [x] Licence : GPL-3.0 (addon, app, site), AGPL-3.0 (serveur)
- [ ] Structure du repo :
  ```
  /addon          addon principal
  /addon-data     addon de données (gabarit, rempli par l'app)
  /companion      app compagnon
  /server         API (Workers + D1)
  /web            site de consultation
  /docs           ce plan, schémas, formats de fichiers
  ```
- [x] Rédiger `docs/formats.md` : format des SavedVariables et du fichier `Data.lua` (versionné)
- [ ] Tester en jeu le comportement d'un COD envoyé à un joueur hors guilde (délai, expiration, retour)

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
7. ✅ **Vérification côté acheteur** : à l'ouverture d'un COD, comparer l'objet joint à la commande attendue
   (itemID + bonus IDs + quantité + montant). Alerte bien visible en cas d'écart ou de COD inconnu.
8. ✅ **Journal d'événements** : envois, paiements reçus (courrier de paiement COD), retours, COD acceptés.
   C'est ce journal que l'app envoie au serveur.
9. Localisation FR / EN.

### Phase 2 — App compagnon
1. Choix technique (à trancher : Tauri, Electron ou Python packagé).
2. Localisation du dossier WoW et du dossier `WTF/Account/<COMPTE>/SavedVariables/`.
3. Parseur des SavedVariables (Lua → JSON).
4. Connexion Battle.net (OAuth) via le serveur, stockage sécurisé du jeton.
5. Synchronisation : détection de la modification du fichier (fermeture du jeu / `/reload`)
   → envoi des annonces et du journal → récupération des commandes → écriture de `Data.lua`.
6. Icône dans la barre des tâches, état de synchro, notifications (« nouvelle commande »).

### Phase 3 — Serveur (Cloudflare Workers + D1, à confirmer)
1. Schéma de données :
   - `users` (identifiant Battle.net haché)
   - `characters` (nom, royaume, `connected_realm_id`, faction, user)
   - `listings` (item, bonus IDs / lien, quantité, prix, vendeur, statut, `last_seen`)
   - `orders` (listing, acheteur, statut, horodatages)
   - `events` (journal brut reçu des apps, pour rapprochement)
   - `reputation` (transactions réussies / échouées)
   - `realms` (table des royaumes connectés, depuis l'API Game Data)
2. OAuth Battle.net, scope `wow.profile` : liste des personnages → preuve de propriété.
3. API : envoi annonces, envoi journal, liste commandes à envoyer, catalogue, passage de commande.
4. Verrouillage et réservation (un seul acheteur par annonce).
5. Tâches planifiées : expiration des réservations, des COD, des annonces non revues depuis N jours.
6. Rapprochement des événements vendeur / acheteur → statut final + réputation.
7. Limitation de débit, journalisation, sauvegardes.

### Phase 4 — Site web
1. Connexion Battle.net.
2. Catalogue filtré par groupe de royaumes × faction, recherche, tri, ancienneté de l'annonce.
3. Pour chaque annonce : personnages de l'utilisateur pouvant l'acheter, sinon raison affichée.
4. Passage de commande, suivi « mes achats » / « mes ventes », activité récente du vendeur.
5. Info-bulles d'objets (Wowhead) pour l'affichage.

### Phase 5 — Bêta fermée
- Test complet avec la guilde sur un seul groupe de royaumes.
- Scénarios : vente normale, COD non payé, objet vendu ailleurs entre-temps,
  mauvais objet envoyé, deux acheteurs simultanés, app non lancée.

### Phase 6 — Publication
- Publication de l'addon sur CurseForge / Wago, de l'app sur GitHub Releases.
- Documentation utilisateur FR / EN.

---

## Questions ouvertes
- Technologie de l'app compagnon.
- Délai d'expédition laissé au vendeur avant annulation.
- Prix de référence (API AH de Blizzard) affiché à côté des annonces : v1 ou plus tard ?
- Gestion des piles partielles (vendre 5 sur 20).
- Réputation : simple compteur ou note ?

## Nom
**Brocante** — slash `/broc` et `/brocante`. Repo : `danetch/Brocante`.
Reste à vérifier la disponibilité du nom sur CurseForge / Wago avant publication.
