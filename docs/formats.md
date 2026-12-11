# Formats de fichiers

Deux fichiers font le lien entre le jeu et l'app compagnon. Chacun porte un champ `version` :
toute évolution incompatible l'incrémente.

| Fichier | Écrit par | Lu par |
|---|---|---|
| `WTF/Account/<COMPTE>/SavedVariables/Brocante.lua` (`BrocanteDB`) | le jeu (déconnexion, `/reload`) | l'app |
| `Interface/AddOns/Brocante_Data/Data.lua` (`BrocanteData`) | l'app | le jeu (connexion, `/reload`) |

L'app n'écrit **jamais** dans `Brocante.lua` : le jeu l'écraserait à la déconnexion suivante.

## Clé d'objet (`key`)

Chaîne d'objet extraite du lien, dont on vide les champs propres à un exemplaire ou au personnage
qui regarde, pour que deux exemplaires identiques aient la même clé :

- `item:...` : champs 8 (identifiant unique), 9 (niveau du personnage), 10 (spécialisation) vidés.
  Bonus IDs, enchantement, gemmes et modificateurs sont conservés.
- `battlepet:...` : champ 7 (GUID de la mascotte) vidé. Espèce, niveau, qualité et caractéristiques conservés.

Exemple : `item:2589:0:0:0:0:0:0::::0:0:1:2:1234:5678:0`

Les prix sont toujours en **pièces de cuivre** (1 po = 10 000 pc).

## `BrocanteDB` (version 1)

```lua
BrocanteDB = {
  version = 1,
  nextEventId = 42,
  characters = {
    ["Danetch-Ysondre"] = {
      name = "Danetch", realm = "Ysondre", realmName = "Ysondre",
      faction = "Alliance", class = "MAGE",
      bags = { scannedAt = 1765200000, items = { [key] = { link, itemID, icon, quality, count } } },
      bank = { scannedAt = 1765200000, items = { ... } },   -- 0 si la banque n'a jamais été ouverte
      listings = {
        [key] = {
          key, link, itemID, icon,
          quantity = 5,          -- vendus ensemble dans un seul courrier
          price = 120000,        -- cuivre, pour le lot entier
          status = "active",     -- "active" | "missing" | "shipped" | "returned"
          orderId, buyer, shippedAt, payBy,  -- tant que l'annonce est "shipped"
          createdAt, updatedAt, lastSeen,   -- horodatages serveur (GetServerTime)
        },
      },
    },
  },
  warband = { scannedAt = 1765200000, items = { ... } },     -- banque de bataillon, commune au compte
  settings = { priceRule = "max", vendorMultiplier = 2, ahRatio = 50, ahMaxAge = 14,  -- options (/broc options),
               autoList = true, autoListThreshold = 2, orderAlert = "screen" },       -- absentes = valeur par défaut
  expiredCounts = { [key] = 1 },                             -- enchères expirées par objet (mode automatique)
  testOrders = { ... },                                      -- commandes de test (/broc test)
  orderState = { ["4821"] = { status = "sent", sentAt = 1765200000 } },                           -- multiplicateur du prix PNJ (/broc markup)
  events = {
    { id = 41, ts = 1765200000, type = "listing_created", character = "Danetch-Ysondre",
      key, link, itemID, quantity, price, status },
  },
}
```

### Types d'événements

| Type | Champs | Sens |
|---|---|---|
| `listing_created` | `key, link, itemID, quantity, price, status` | Nouvelle annonce |
| `listing_updated` | idem | Prix, quantité ou statut modifié (y compris quantité réduite automatiquement) |
| `listing_missing` | idem | L'objet n'est plus trouvé dans sacs, banque ni banque de bataillon |
| `listing_removed` | `key, link` | Annonce retirée par le joueur |
| `listing_shipped` | annonce + `orderId, buyer, payBy` | Lot expédié : indisponible jusqu'au paiement ou au retour (au plus 2 jours) |
| `listing_sold` | `key, link, orderId, buyer, quantity, amount` | Paiement reçu : l'annonce disparaît |
| `listing_returned` | annonce | Courrier revenu impayé ; l'annonce redevient `active` quand l'objet est repris de la boîte aux lettres |

Une annonce `shipped` ne peut être ni modifiée ni retirée, et n'est pas comparée au contenu
des sacs (l'objet est dans le courrier). Passé `payBy`, elle reste `shipped` jusqu'à la
détection du retour, affichée comme « retour attendu ».

Le journal est plafonné à 500 entrées. L'app retient le dernier `id` envoyé au serveur et
n'envoie que les suivants. Les événements liés aux commandes sont décrits plus bas.

L'état complet (`listings`) fait foi : le journal sert à l'historique et au rapprochement,
l'app peut toujours renvoyer l'état complet en cas de doute.

## `BrocanteData` (version 1)

```lua
BrocanteData = {
  version = 1,
  generatedAt = 1765200000,
  orders = {
    {
      id = "4821",                  -- apparaît dans le sujet du courrier : "[Broc] #4821 <nom de l'objet>"
      seller = "Lofo-Ysondre",      -- le personnage qui envoie
      buyer = "Lofocet-Ysondre",    -- le personnage qui reçoit et paie
      key, link, itemID,
      quantity = 2,
      price = 70000,                -- cuivre, montant du contre-remboursement pour le lot
    },
  },
}
```

Une même liste sert aux deux côtés : l'addon n'affiche à un personnage que les commandes
dont il est le vendeur (à envoyer) ou l'acheteur (à vérifier à la réception).

Les commandes de test (`/broc test Nom-Royaume`) ont le même format, avec `test = true`,
et sont stockées dans `BrocanteDB.testOrders`. Elles ne doivent pas être envoyées au serveur.

## Suivi des commandes

Ce qui arrive à une commande sur ce compte est conservé dans `BrocanteDB.orderState[id]`
(`status`, `<status>At`, champs éventuels) et journalisé :

| Événement | Côté | Déclencheur |
|---|---|---|
| `order_sent` | vendeur | envoi réussi d'un courrier dont le sujet porte `[Broc] #id` |
| `order_mismatch` | acheteur | courrier COD reçu qui ne correspond pas à la commande (`reasons`) |
| `order_paid` | acheteur | objet d'un courrier COD pris, donc payé (`amount`) |
| `order_payment_received` | vendeur | courrier de paiement reçu (`amount`) |
| `order_returned` | vendeur | courrier revenu impayé avec ses objets |

Chaque événement porte `orderId, seller, buyer`.
