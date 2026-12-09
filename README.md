# Brocante

Addon World of Warcraft + app compagnon + serveur pour vendre, par courrier en contre-remboursement,
les objets qui dorment dans vos sacs et votre banque — sans les reposter des dizaines de fois à l'hôtel des ventes.

Projet en cours de développement : voir [docs/plan.md](docs/plan.md).

## Tester l'addon

Copier (ou lier) les deux dossiers dans `World of Warcraft/_retail_/Interface/AddOns/` :

- `addon/Brocante`
- `addon-data/Brocante_Data`

En jeu : `/broc` ouvre la fenêtre, `/broc help` liste les commandes.
Ouvrir la banque une fois pour que son contenu (et celui de la banque de bataillon) soit pris en compte.

Pour tester le circuit d'une commande sans serveur, avec deux personnages du même compte
(même groupe de royaumes, même faction) :

1. Sur le vendeur, mettre un objet en vente puis `/broc test Acheteur-Royaume`.
2. Ouvrir la boîte aux lettres : « Préparer », vérifier, « Envoyer ».
3. Sur l'acheteur, ouvrir la boîte aux lettres : le courrier est vérifié, puis payé en prenant l'objet.
4. Revenir sur le vendeur pour recevoir le paiement. `/broc test clear` efface les commandes de test.

Tests de la logique hors jeu (Lua 5.1) : `lua5.1 tests/addon_logic.lua`

## Licence

- Addon, app compagnon, site web et documentation : [GPL-3.0](LICENSE)
- Serveur (`/server`) : [AGPL-3.0](server/LICENSE)
