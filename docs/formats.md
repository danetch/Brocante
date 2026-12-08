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
          status = "active",     -- "active" | "missing"
          createdAt, updatedAt, lastSeen,   -- horodatages serveur (GetServerTime)
        },
      },
    },
  },
  warband = { scannedAt = 1765200000, items = { ... } },     -- banque de bataillon, commune au compte
  settings = { vendorMarkup = 3 },                           -- multiplicateur du prix PNJ (/broc markup)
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

Le journal est plafonné à 500 entrées. L'app retient le dernier `id` envoyé au serveur et
n'envoie que les suivants. Les événements liés aux commandes (envoi, paiement, retour) seront
ajoutés en phase 1, étapes 6 à 8.

L'état complet (`listings`) fait foi : le journal sert à l'historique et au rapprochement,
l'app peut toujours renvoyer l'état complet en cas de doute.

## `BrocanteData` (version 1)

```lua
BrocanteData = {
  version = 1,
  generatedAt = 1765200000,
  ordersToSend = {
    -- à définir en phase 1, étape 5 :
    -- { orderId, character, key, link, quantity, price, buyer = "Nom-Royaume", reservedUntil },
  },
}
```
