# Brocante — serveur

API et (bientôt) site web de Brocante, sur **Cloudflare Workers** avec une base **D1** (SQLite).
Licence : AGPL-3.0.

## Développement

```sh
npm install
npm test             # tests dans le vrai runtime Workers, base D1 locale
npm run typecheck
cp .dev.vars.example .dev.vars   # puis renseigner les identifiants Battle.net
npm run db:migrate:local
npm run dev          # http://localhost:8787
```

## Mise en ligne

Par GitHub Actions (`.github/workflows/deploy.yml`), à chaque modification de `server/` ou à la
demande (onglet Actions > Deploy server > Run workflow). Il suffit de renseigner, dans
*Settings > Secrets and variables > Actions* du dépôt :

| Nom | Type | Valeur |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | secret | identifiant du compte Cloudflare |
| `CLOUDFLARE_API_TOKEN` | secret | jeton d'API Cloudflare : modèle « Edit Cloudflare Workers », plus la permission *D1 : Edit* |
| `BNET_CLIENT_ID`, `BNET_CLIENT_SECRET` | secrets | client créé sur <https://develop.battle.net/access/clients> |
| `HASH_SECRET` | secret | longue chaîne aléatoire, à ne jamais changer ensuite |
| `BROCANTE_SERVER` | variable (facultative) | adresse publique, si elle diffère de `PUBLIC_URL` dans `wrangler.jsonc` (actuellement `https://brocante.danetcherry.workers.dev`) |

Le premier déploiement crée la base D1 et applique les migrations. Dans le client Battle.net,
l'URL de redirection est `<BROCANTE_SERVER>/auth/callback`.

À la main, depuis un poste : `npx wrangler login`, `npx wrangler d1 create brocante-eu --location weur` (reporter
l'identifiant dans `wrangler.jsonc`), `wrangler secret put` pour chaque secret, puis
`npm run db:migrate:remote` et `npm run deploy`.

## Connexion

| Route | Rôle |
|---|---|
| `GET /auth/login` | Connexion depuis le site : Battle.net, puis cookie de session et retour sur `/` |
| `GET /auth/login?app=1&port=N` | Connexion de l'app compagnon : à la fin, redirection vers `http://127.0.0.1:N/callback?token=…` |
| `GET /auth/callback` | Retour de Battle.net |
| `POST /auth/logout` | Fin de session |

À chaque connexion, le serveur relit la liste des personnages du compte Battle.net (scope
`wow.profile`) : c'est ce qui prouve qu'un vendeur possède le personnage qu'il annonce.
L'identifiant Battle.net n'est conservé que sous forme de hachage avec clé.

Le site utilise un cookie (requêtes modifiantes acceptées seulement depuis son origine),
l'app un jeton `Authorization: Bearer`.

**Limitation de débit** (`src/ratelimit.ts`, limites dans `wrangler.jsonc`, compteurs gérés par Cloudflare, sans
écriture en base) : connexion (`/auth/login`, `/auth/callback`) 20 par minute et par adresse IP ; requêtes `GET /api/*`
300 par minute et par adresse IP ; écritures (`POST /api/*` : synchro, commandes, annulations) 30 par minute et par
compte. Au-delà : `429 {"error": "rate_limited"}` avec `Retry-After: 60`.

**Version de l'app** : l'app compagnon s'annonce avec le User-Agent `BrocanteCompanion/<version>`. Si cette version
est inférieure à `MIN_APP_VERSION` (`wrangler.jsonc`), toute route `/api/*` répond `426 {"error": "app_outdated",
"minVersion": "…"}` et l'app invite le joueur à la mettre à jour. Le site n'est pas concerné.

## API

| Route | Rôle |
|---|---|
| `GET /api/me` | BattleTag et personnages (avec groupe de royaumes connectés et faction) |
| `POST /api/sync` | Synchronisation de l'app compagnon (voir ci-dessous) |
| `GET /api/catalog?buyer=<id>&q=` | Annonces visibles par ce personnage (même groupe de royaumes et même faction), hors les siennes |
| `GET /api/catalog?realm=<id>&faction=HORDE&q=` | Consultation publique d'un marché |
| `POST /api/orders` `{listingId, buyerCharacterId}` | Commande : l'annonce est réservée, le vendeur a 72 h pour l'envoyer |
| `POST /api/orders/:id/cancel` | Annulation par l'acheteur ou le vendeur, tant que rien n'est envoyé |
| `GET /api/orders` | Mes 100 dernières commandes, comme acheteur ou vendeur |

### `POST /api/sync`

```json
{
  "version": 1,
  "source": "DANETCHERRY",
  "characters": [
    { "key": "Lofo-Ysondre", "listings": [
      { "key": "item:2589::…", "link": "|cff…|h[…]|h|r", "itemID": 2589,
        "quantity": 20, "price": 50000, "status": "active", "lastSeen": 1765200000 } ] }
  ],
  "events": [ { "id": 42, "ts": 1765200000, "type": "order_sent", "character": "Lofo-Ysondre", "orderId": "17" } ]
}
```

- `source` : dossier de compte WoW (`WTF/Account/<source>`), les numéros d'événements de
  l'addon étant propres à chaque dossier.
- Les annonces envoyées sont l'état **complet** de chaque personnage : une annonce absente a été
  retirée en jeu. Une annonce réservée ou expédiée reste figée jusqu'à la fin de sa commande.
- Les événements sont enregistrés une seule fois ; les événements de commande
  (`order_sent`, `order_paid`, `order_payment_received`, `order_returned`, `order_mismatch`)
  font avancer la commande s'ils viennent du bon personnage (vendeur ou acheteur).

Réponse :

```json
{ "lastEventId": 42, "unknownCharacters": [], "orders": [ { "id": "17", "seller": "Lofo-Ysondre",
  "buyer": "Grokk-Ysondre", "key": "…", "link": "…", "itemID": 2589, "quantity": 20, "price": 50000,
  "status": "reserved" } ] }
```

`orders` est écrit tel quel par l'app dans `BrocanteData.orders`. `unknownCharacters` liste les
personnages absents du compte Battle.net connu : nouveaux personnages, il faut se reconnecter.

## Cycle d'une commande

```
reserved ──► sent ──► paid ──► completed
   │           └──► returned (non payée)
   ├──► cancelled (annulée avant envoi)
   └──► expired   (pas envoyée sous 72 h)
```

Toutes les 15 minutes : expiration des commandes non envoyées (l'annonce revient en vente),
annonces masquées si le vendeur n'a pas synchronisé depuis 14 jours, nettoyage des sessions.

La réputation affichée dans le catalogue compte, pour chaque vendeur, les ventes menées à
terme et les commandes jamais envoyées.
