// Brocante web site: catalog, orders and listings, on top of the server's JSON API.
"use strict";

const TEXTS = {
  fr: {
    navCatalog: "Catalogue", navOrders: "Mes commandes", navListings: "Mes annonces",
    login: "Se connecter avec Battle.net", logout: "Déconnexion",
    introTitle: "Les objets qui dorment dans vos sacs, enfin vendus.",
    introLead: "Brocante met en relation les joueurs d'un même groupe de royaumes pour vendre et acheter par courrier contre remboursement les objets qui ne partent pas à l'hôtel des ventes.",
    step1Title: "Le vendeur met en vente dans le jeu", step1: "avec l'addon Brocante ; l'app compagnon publie ses annonces ici.",
    step2Title: "L'acheteur commande ici", step2: "avec un personnage sur le royaume et la faction du vendeur : un reroll suffit, sa banque de bataillon fera le reste.",
    step3Title: "Échange par courrier", step3: "le vendeur envoie l'objet contre remboursement, l'addon de l'acheteur vérifie avant de payer.",
    seenOld: "Ce vendeur ne s'est pas connecté depuis {d} jours : il risque de ne pas envoyer à temps (3 jours).",
    buyerRep: "{n} achat(s) payé(s)", buyerUnpaid: "{n} impayé(s)", newBuyer: "nouvel acheteur",
    rank: "Rang {n}", rankTitle: "Qualité d'artisanat : rang {n} sur {max}",
    bothFactions: "Toutes", allMarkets: "Tous les marchés", onlyReachable: "Seulement ce que je peux recevoir",
    statListings: "objet en vente|objets en vente", statSellers: "vendeur|vendeurs", statMarkets: "groupe de royaumes|groupes de royaumes",
    statSales: "vente conclue|ventes conclues",
    statGold: "or échangé",
    needCharacter: "Il vous faut un personnage {faction} sur {realms}.",
    loginToOrder: "Se connecter pour commander",
    relogHint: "Après avoir créé un personnage, reconnectez-vous pour que Brocante le voie.",
    buyAs: "Acheter avec", market: "Marché", alliance: "Alliance", horde: "Horde",
    search: "Rechercher un objet…",
    colItem: "Objet", colQty: "Qté", colPrice: "Prix", colSeller: "Vendeur", colSeen: "Vu", colRole: "Rôle",
    colOther: "Avec", colStatus: "Statut", colCharacter: "Personnage",
    order: "Commander", more: "Afficher plus", cancel: "Annuler", cancelOrder: "Annuler",
    emptyCatalog: "Aucune annonce pour l'instant sur ce marché.",
    emptyOrders: "Aucune commande pour l'instant.",
    emptyListings: "Aucune annonce publiée. Mettez des objets en vente dans le jeu avec /broc : l'app compagnon les publiera.",
    listingsNote: "Vos annonces telles que le serveur les a reçues de l'app compagnon.",
    publicNote: "Connectez-vous pour commander avec un de vos personnages.",
    sales: "{n} vente(s)", unsent: "{n} non envoyée(s)", newSeller: "nouveau vendeur",
    confirmTitle: "Confirmer la commande",
    confirmText: "{seller} aura 3 jours pour envoyer ce lot à votre personnage par courrier contre remboursement de {price}. Votre addon vérifiera que le courrier correspond avant que vous payiez. Vous aurez ensuite 2 jours pour le récupérer.",
    confirmOrder: "Commander",
    ordered: "Commande passée. Le vendeur la verra à sa prochaine synchronisation.",
    cancelled: "Commande annulée.",
    confirmCancel: "Annuler cette commande ?",
    buyer: "Achat", seller: "Vente",
    st_reserved: "Réservée", st_sent: "Expédiée", st_paid: "Payée", st_completed: "Terminée", st_returned: "Revenue impayée",
    st_cancelled: "Annulée", st_expired: "Non envoyée", st_active: "En vente", st_shipped: "Expédiée", st_missing: "Introuvable en jeu",
    st_stale: "Masquée (pas de synchro)",
    hintShipBy: "à envoyer avant le {date}", hintPayBy: "à récupérer avant le {date}", hintMismatch: "non conforme : {r}",
    err_listing_unavailable: "Cette annonce n'est plus disponible.",
    err_not_same_market: "Ce personnage ne peut pas recevoir de courrier de ce vendeur (autre royaume ou autre faction).",
    err_own_listing: "C'est votre propre annonce.",
    err_too_many_open_orders: "Vous avez déjà trop de commandes en cours.",
    err_not_logged_in: "Votre session a expiré : reconnectez-vous.",
    err_order_not_cancellable: "Cette commande ne peut plus être annulée.",
    err_rate_limited: "Trop de requêtes : patientez une minute avant de réessayer.",
    err_generic: "Une erreur est survenue ({code}).",
    footer: "Brocante n'est pas affilié à Blizzard Entertainment. Aucun argent réel : uniquement de l'or du jeu.",
    gold: "po", silver: "pa", copper: "pc",
  },
  en: {
    navCatalog: "Catalog", navOrders: "My orders", navListings: "My listings",
    login: "Log in with Battle.net", logout: "Log out",
    introTitle: "The items sleeping in your bags, finally sold.",
    introLead: "Brocante connects players of the same realm group to buy and sell by cash-on-delivery mail the items that never sell at the auction house.",
    step1Title: "The seller lists items in the game", step1: "with the Brocante addon; the companion app publishes the listings here.",
    step2Title: "The buyer orders here", step2: "with a character on the seller's realm and faction: an alt is enough, the warband bank does the rest.",
    step3Title: "Exchange by mail", step3: "the seller sends the item cash on delivery, the buyer's addon checks it before paying.",
    seenOld: "This seller has not logged in for {d} days: they may not send in time (3 days).",
    buyerRep: "{n} purchase(s) paid", buyerUnpaid: "{n} unpaid", newBuyer: "new buyer",
    rank: "Rank {n}", rankTitle: "Crafting quality: rank {n} of {max}",
    bothFactions: "Both", allMarkets: "All markets", onlyReachable: "Only what I can receive",
    statListings: "item on sale|items on sale", statSellers: "seller|sellers", statMarkets: "realm group|realm groups",
    statSales: "completed sale|completed sales",
    statGold: "gold exchanged",
    needCharacter: "You need a {faction} character on {realms}.",
    loginToOrder: "Log in to order",
    relogHint: "After creating a character, log in again so that Brocante sees it.",
    buyAs: "Buy with", market: "Market", alliance: "Alliance", horde: "Horde",
    search: "Search an item…",
    colItem: "Item", colQty: "Qty", colPrice: "Price", colSeller: "Seller", colSeen: "Seen", colRole: "Role",
    colOther: "With", colStatus: "Status", colCharacter: "Character",
    order: "Order", more: "Show more", cancel: "Cancel", cancelOrder: "Cancel",
    emptyCatalog: "No listing on this market yet.",
    emptyOrders: "No order yet.",
    emptyListings: "No published listing. List items in the game with /broc: the companion app will publish them.",
    listingsNote: "Your listings as the server received them from the companion app.",
    publicNote: "Log in to order with one of your characters.",
    sales: "{n} sale(s)", unsent: "{n} never sent", newSeller: "new seller",
    confirmTitle: "Confirm the order",
    confirmText: "{seller} will have 3 days to mail this lot to your character cash on delivery for {price}. Your addon will check the mail matches before you pay. You will then have 2 days to collect it.",
    confirmOrder: "Order",
    ordered: "Order placed. The seller will see it at their next synchronization.",
    cancelled: "Order cancelled.",
    confirmCancel: "Cancel this order?",
    buyer: "Purchase", seller: "Sale",
    st_reserved: "Reserved", st_sent: "Shipped", st_paid: "Paid", st_completed: "Completed", st_returned: "Returned unpaid",
    st_cancelled: "Cancelled", st_expired: "Never sent", st_active: "On sale", st_shipped: "Shipped", st_missing: "Missing in game",
    st_stale: "Hidden (no sync)",
    hintShipBy: "to send before {date}", hintPayBy: "to collect before {date}", hintMismatch: "mismatch: {r}",
    err_listing_unavailable: "This listing is no longer available.",
    err_not_same_market: "This character cannot receive mail from this seller (other realm or faction).",
    err_own_listing: "This is your own listing.",
    err_too_many_open_orders: "You already have too many open orders.",
    err_not_logged_in: "Your session has expired: please log in again.",
    err_order_not_cancellable: "This order can no longer be cancelled.",
    err_rate_limited: "Too many requests: please wait a minute and try again.",
    err_generic: "Something went wrong ({code}).",
    footer: "Brocante is not affiliated with Blizzard Entertainment. No real money: in-game gold only.",
    gold: "g", silver: "s", copper: "c",
  },
};
const LANG = navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
const t = (key, vars = {}) => (TEXTS[LANG][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

document.documentElement.lang = LANG;
document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
document.querySelectorAll("[data-t-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.tPlaceholder); });

const $ = (sel) => document.querySelector(sel);
const PAGE = 50;

const state = {
  me: null,             // { battletag, characters }
  markets: [],
  market: "",           // connected-realm id, "" for all
  faction: "",          // ALLIANCE | HORDE | "" for both
  reachable: false,     // only listings one of my characters can receive
  search: "",
  offset: 0,
  view: "catalog",
};

// --------------------------------------------------------------------------
// API
// --------------------------------------------------------------------------
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
    credentials: "same-origin",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `http_${res.status}`);
  return body;
}

function errorText(code) {
  return TEXTS[LANG][`err_${code}`] ?? t("err_generic", { code });
}

function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 4000);
}

// --------------------------------------------------------------------------
// Formatting
// --------------------------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function money(copper) {
  const g = Math.floor(copper / 10000), s = Math.floor(copper / 100) % 100, c = copper % 100;
  const parts = [];
  if (g) parts.push(el("span", { class: "g" }, `${g.toLocaleString(LANG)} ${t("gold")}`));
  if (s) parts.push(el("span", { class: "s" }, ` ${s} ${t("silver")}`));
  if (c || !parts.length) parts.push(el("span", { class: "c" }, ` ${c} ${t("copper")}`));
  return el("span", { class: "money" }, parts);
}

function moneyText(copper) {
  return money(copper).textContent.trim();
}

const QUALITY_COLORS = ["9d9d9d", "ffffff", "1eff00", "0070dd", "a335ee", "ff8000", "e6cc80", "00ccff", "00ccff"];

function itemColor(link) {
  const hex = /\|c(?:ff)?([0-9a-f]{6})/i.exec(link);
  if (hex) return `#${hex[1]}`;
  const quality = /\|cnIQ(\d)/.exec(link);
  return quality ? `#${QUALITY_COLORS[Number(quality[1])] ?? "ffffff"}` : "var(--text)";
}

// Wowhead page (with tooltip) for an item key: item:<id>:...:<numBonus>:<bonus...>
function wowheadUrl(itemKey, itemId) {
  const base = `https://www.wowhead.com/${LANG === "fr" ? "fr/" : ""}`;
  const fields = itemKey.split(":");
  if (fields[0] === "battlepet") return `${base}battle-pet/${fields[1]}`;
  const id = itemId ?? fields[1];
  const count = Number(fields[13]) || 0;
  const bonus = fields.slice(14, 14 + count).filter(Boolean);
  return `${base}item=${id}${bonus.length ? `?bonus=${bonus.join(":")}` : ""}`;
}

// Crafting quality badge: bronze / silver / gold for 3 ranks, silver / gold for 2.
function rankBadge(quality) {
  if (!quality) return null;
  const metal = quality.ranks === 2 ? ["silver", "gold"][quality.rank - 1] : ["bronze", "silver", "gold"][quality.rank - 1];
  return el("span", { class: `rank rank-${metal ?? "gold"}`, title: t("rankTitle", { n: quality.rank, max: quality.ranks }) },
    el("span", { class: "pips" }, "◆".repeat(quality.rank)), el("span", {}, t("rank", { n: quality.rank })));
}

function itemCell(entry) {
  return el("td", {},
    el("a", {
      class: "item-name", href: wowheadUrl(entry.itemKey, entry.itemId), target: "_blank", rel: "noopener",
      style: `color:${itemColor(entry.link)}`,
    }, entry.name),
    rankBadge(entry.quality));
}

function relative(ts) {
  const diff = ts - Date.now() / 1000;
  const fmt = new Intl.RelativeTimeFormat(LANG, { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 3600) return fmt.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return fmt.format(Math.round(diff / 3600), "hour");
  return fmt.format(Math.round(diff / 86400), "day");
}

function dateTime(ts) {
  return new Date(ts * 1000).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function refreshTooltips() {
  if (window.$WowheadPower) window.$WowheadPower.refreshLinks();
}

// --------------------------------------------------------------------------
// Home: statistics and search with suggestions
// --------------------------------------------------------------------------
async function loadStats() {
  try {
    const st = await api("/api/stats");
    const plural = new Intl.PluralRules(LANG);
    const label = (key, n) => t(key).split("|")[plural.select(n) === "one" ? 0 : 1];
    const items = [
      [st.listings.toLocaleString(LANG), label("statListings", st.listings)],
      [st.sellers.toLocaleString(LANG), label("statSellers", st.sellers)],
      [st.markets.toLocaleString(LANG), label("statMarkets", st.markets)],
      [st.sales.toLocaleString(LANG), label("statSales", st.sales)],
      [`${Math.floor(st.gold / 10000).toLocaleString(LANG)} ${t("gold")}`, t("statGold")],
    ];
    $("#stats").replaceChildren(...items.map(([value, label]) => el("div", {}, el("dd", {}, value), el("dt", {}, label))));
  } catch { /* statistics are optional */ }
}

const suggestBox = { items: [], index: -1, timer: null };

function highlight(name, query) {
  // Accent-insensitive match position, to underline what was typed.
  const plain = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const i = plain(name).indexOf(plain(query));
  if (!query || i < 0) return [name];
  return [name.slice(0, i), el("mark", {}, name.slice(i, i + query.length)), name.slice(i + query.length)];
}

function renderSuggestions() {
  const list = $("#suggestions");
  const open = suggestBox.items.length > 0;
  list.hidden = !open;
  $("#search").setAttribute("aria-expanded", String(open));
  list.replaceChildren(...suggestBox.items.map((s, i) => el("li", {
    role: "option", "aria-selected": String(i === suggestBox.index),
    onmousedown: (e) => { e.preventDefault(); pickSuggestion(i); },
  }, el("span", {}, highlight(s.name, $("#search").value.trim())), el("span", { class: "count" }, String(s.count)))));
}

function closeSuggestions() {
  suggestBox.items = [];
  suggestBox.index = -1;
  renderSuggestions();
}

function pickSuggestion(i) {
  $("#search").value = suggestBox.items[i].name;
  closeSuggestions();
  runSearch();
}

function runSearch() {
  state.search = $("#search").value.trim();
  loadCatalog();
}

$("#search").addEventListener("input", () => {
  clearTimeout(suggestBox.timer);
  const text = $("#search").value.trim();
  suggestBox.timer = setTimeout(async () => {
    if (text.length < 2) { closeSuggestions(); runSearch(); return; }
    try {
      suggestBox.items = (await api(`/api/suggest?q=${encodeURIComponent(text)}`)).suggestions;
    } catch { suggestBox.items = []; }
    suggestBox.index = -1;
    renderSuggestions();
    runSearch();
  }, 200);
});

$("#search").addEventListener("keydown", (e) => {
  const n = suggestBox.items.length;
  if (e.key === "ArrowDown" && n) { e.preventDefault(); suggestBox.index = (suggestBox.index + 1) % n; renderSuggestions(); }
  else if (e.key === "ArrowUp" && n) { e.preventDefault(); suggestBox.index = (suggestBox.index - 1 + n) % n; renderSuggestions(); }
  else if (e.key === "Enter") {
    e.preventDefault();
    clearTimeout(suggestBox.timer);
    if (suggestBox.index >= 0) pickSuggestion(suggestBox.index);
    else { closeSuggestions(); runSearch(); }
  } else if (e.key === "Escape") closeSuggestions();
});
$("#search").addEventListener("blur", () => setTimeout(closeSuggestions, 100));

// --------------------------------------------------------------------------
// Catalog
// --------------------------------------------------------------------------
function marketName(connectedRealmId) {
  const m = state.markets.find((x) => x.connectedRealmId === connectedRealmId);
  return m ? m.realms.join(", ") : "?";
}

// My characters that can receive mail from this listing's seller.
function receivers(entry) {
  return (state.me?.characters ?? []).filter((c) => c.connectedRealmId === entry.connectedRealmId && c.faction === entry.faction);
}

function setupCatalogControls() {
  const select = $("#market");
  select.replaceChildren(
    el("option", { value: "" }, t("allMarkets")),
    ...state.markets.filter((m) => m.alliance + m.horde > 0)
      .map((m) => el("option", { value: m.connectedRealmId }, `${m.realms.join(", ")} (${m.alliance + m.horde})`)));
  select.value = state.market;
  $("#reachable-wrap").hidden = !state.me;
  updateFactionButtons();
}

function updateFactionButtons() {
  document.querySelectorAll("#faction-wrap button").forEach((b) => b.classList.toggle("active", b.dataset.faction === state.faction));
}

function localStorageGet(key) {
  try { return localStorage.getItem(`brocante.${key}`); } catch { return null; }
}
function localStorageSet(key, value) {
  try { localStorage.setItem(`brocante.${key}`, value); } catch { /* private mode */ }
}

function catalogQuery() {
  const params = new URLSearchParams({ limit: PAGE, offset: state.offset });
  if (state.search) params.set("q", state.search);
  if (state.market) params.set("realm", state.market);
  if (state.faction) params.set("faction", state.faction);
  return `/api/catalog?${params}`;
}

async function loadCatalog(append = false) {
  if (!append) state.offset = 0;
  const tbody = $("#catalog-table tbody");
  $("#catalog-note").textContent = state.me ? "" : t("publicNote");
  try {
    const { entries } = await api(catalogQuery());
    const shown = state.me && state.reachable ? entries.filter((e) => receivers(e).length > 0) : entries;
    if (!append) tbody.replaceChildren();
    for (const e of shown) tbody.append(catalogRow(e));
    $("#catalog-empty").hidden = tbody.children.length > 0;
    $("#more").hidden = entries.length < PAGE;
    refreshTooltips();
  } catch (err) {
    toast(errorText(err.message));
  }
}

function reputation(e) {
  if (!e.sellerCompleted && !e.sellerExpired) return el("span", { class: "sub" }, t("newSeller"));
  const parts = [el("span", { class: "rep-good" }, t("sales", { n: e.sellerCompleted }))];
  if (e.sellerExpired) parts.push(" · ", el("span", { class: "rep-bad" }, t("unsent", { n: e.sellerExpired })));
  return el("span", { class: "sub" }, parts);
}

function actionCell(e) {
  if (!state.me) return el("td", {}, el("a", { class: "button", href: "/auth/login" }, t("loginToOrder")));
  if (receivers(e).length > 0) return el("td", {}, el("button", { class: "primary", onclick: () => confirmOrder(e) }, t("order")));
  return el("td", {}, el("div", { class: "unreachable", title: t("relogHint") },
    t("needCharacter", { faction: t(e.faction.toLowerCase()), realms: marketName(e.connectedRealmId) })));
}

const SEEN_WARNING_DAYS = 3;

function seenCell(lastSeen) {
  const days = Math.floor((Date.now() / 1000 - lastSeen) / 86400);
  const old = days >= SEEN_WARNING_DAYS;
  return el("td", { class: old ? "sub seen-old" : "sub", title: old ? t("seenOld", { d: days }) : null }, relative(lastSeen));
}

function buyerReputation(o) {
  if (!o.buyerCompleted && !o.buyerUnpaid) return el("div", { class: "sub" }, t("newBuyer"));
  const parts = [el("span", { class: "rep-good" }, t("buyerRep", { n: o.buyerCompleted }))];
  if (o.buyerUnpaid) parts.push(" · ", el("span", { class: "rep-bad" }, t("buyerUnpaid", { n: o.buyerUnpaid })));
  return el("div", { class: "sub" }, parts);
}

function catalogRow(e) {
  return el("tr", {},
    itemCell(e),
    el("td", { class: "num" }, String(e.quantity)),
    el("td", { class: "num" }, money(e.price)),
    el("td", {},
      el("div", {}, `${e.seller}-${e.sellerRealm}`, el("span", { class: `faction faction-${e.faction}` }, t(e.faction.toLowerCase()))),
      reputation(e)),
    seenCell(e.lastSeen),
    actionCell(e),
  );
}

let pendingOrder = null;

function confirmOrder(entry) {
  pendingOrder = entry;
  const chars = receivers(entry);
  const saved = Number(localStorageGet(`buyer.${entry.connectedRealmId}.${entry.faction}`));
  const select = $("#confirm-buyer");
  select.replaceChildren(...chars.map((c) => el("option", { value: c.id }, `${c.name}-${c.realm}${c.level ? ` (${c.level})` : ""}`)));
  if (chars.some((c) => c.id === saved)) select.value = saved;
  $("#confirm-item").replaceChildren(
    el("span", { style: `color:${itemColor(entry.link)};font-weight:600` }, entry.name), rankBadge(entry.quality), ` × ${entry.quantity}`);
  $("#confirm-text").textContent = t("confirmText", { seller: `${entry.seller}-${entry.sellerRealm}`, price: moneyText(entry.price) });
  $("#confirm-error").textContent = "";
  $("#confirm").showModal();
}

$("#confirm-ok").addEventListener("click", async (event) => {
  event.preventDefault();
  if (!pendingOrder) return;
  const buyerId = Number($("#confirm-buyer").value);
  $("#confirm-ok").disabled = true;
  try {
    await api("/api/orders", { method: "POST", body: JSON.stringify({ listingId: pendingOrder.id, buyerCharacterId: buyerId }) });
    localStorageSet(`buyer.${pendingOrder.connectedRealmId}.${pendingOrder.faction}`, buyerId);
    $("#confirm").close();
    toast(t("ordered"));
    loadCatalog();
    loadStats();
  } catch (err) {
    $("#confirm-error").textContent = errorText(err.message);
  } finally {
    $("#confirm-ok").disabled = false;
  }
});

// --------------------------------------------------------------------------
// Orders and listings
// --------------------------------------------------------------------------
function statusCell(status, hint) {
  return el("td", {}, el("div", { class: `status status-${status}` }, t(`st_${status}`)), hint ? el("div", { class: "sub" }, hint) : null);
}

async function loadOrders() {
  const tbody = $("#orders-table tbody");
  try {
    const { orders } = await api("/api/orders");
    tbody.replaceChildren(...orders.map((o) => {
      let hint = null;
      if (o.status === "reserved") hint = t("hintShipBy", { date: dateTime(o.shipBy) });
      if (o.status === "sent" && o.payBy) hint = t("hintPayBy", { date: dateTime(o.payBy) });
      if (o.mismatch) hint = t("hintMismatch", { r: o.mismatch });
      const cancel = o.status === "reserved"
        ? el("button", { onclick: () => cancelOrder(o.id) }, t("cancelOrder")) : null;
      return el("tr", {},
        itemCell({ ...o, itemKey: o.itemKey ?? "", itemId: o.itemId }),
        el("td", { class: "num" }, String(o.quantity)),
        el("td", { class: "num" }, money(o.price)),
        el("td", {}, t(o.role)),
        el("td", {}, o.role === "buyer" ? o.seller : [o.buyer, buyerReputation(o)]),
        statusCell(o.status, hint),
        el("td", {}, cancel));
    }));
    $("#orders-empty").hidden = orders.length > 0;
    refreshTooltips();
  } catch (err) {
    toast(errorText(err.message));
  }
}

async function cancelOrder(id) {
  if (!confirm(t("confirmCancel"))) return;
  try {
    await api(`/api/orders/${id}/cancel`, { method: "POST" });
    toast(t("cancelled"));
    loadOrders();
  } catch (err) {
    toast(errorText(err.message));
  }
}

async function loadListings() {
  const tbody = $("#listings-table tbody");
  try {
    const { listings } = await api("/api/my-listings");
    tbody.replaceChildren(...listings.map((l) => el("tr", {},
      itemCell(l),
      el("td", { class: "num" }, String(l.quantity)),
      el("td", { class: "num" }, money(l.price)),
      el("td", {}, l.character),
      statusCell(l.status, null))));
    $("#listings-empty").hidden = listings.length > 0;
    refreshTooltips();
  } catch (err) {
    toast(errorText(err.message));
  }
}

// --------------------------------------------------------------------------
// Navigation and start-up
// --------------------------------------------------------------------------
function show(view) {
  state.view = view;
  for (const v of ["catalog", "orders", "listings"]) $(`#view-${v}`).hidden = v !== view;
  document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  if (view === "catalog") loadCatalog();
  if (view === "orders") loadOrders();
  if (view === "listings") loadListings();
}

document.querySelectorAll("#nav button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
$("#market").addEventListener("change", (e) => { state.market = e.target.value; loadCatalog(); });
$("#reachable").addEventListener("change", (e) => { state.reachable = e.target.checked; loadCatalog(); });
document.querySelectorAll("#faction-wrap button").forEach((b) => b.addEventListener("click", () => {
  state.faction = b.dataset.faction;
  updateFactionButtons();
  loadCatalog();
}));
$("#more").addEventListener("click", () => { state.offset += PAGE; loadCatalog(true); });
$("#logout").addEventListener("click", async () => {
  await api("/auth/logout", { method: "POST" }).catch(() => {});
  location.href = "/";
});

async function start() {
  try {
    state.me = await api("/api/me");
  } catch {
    state.me = null;
  }
  const logged = !!state.me;
  $("#login").hidden = logged;
  $("#logout").hidden = !logged;
  $("#nav").hidden = !logged;
  $("#intro").hidden = logged;
  $("#steps").hidden = logged;
  $("#battletag").textContent = state.me?.battletag ?? "";
  state.markets = (await api("/api/markets").catch(() => ({ markets: [] }))).markets;
  setupCatalogControls();
  loadStats();
  show("catalog");
}

start();
