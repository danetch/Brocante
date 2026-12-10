-- Brocante: initial schema.
-- Times are Unix timestamps in seconds. Prices are in copper.

-- A Battle.net account. The Battle.net id is only stored as a keyed hash.
CREATE TABLE users (
    id             INTEGER PRIMARY KEY,
    bnet_hash      TEXT    NOT NULL UNIQUE,
    battletag      TEXT,
    created_at     INTEGER NOT NULL,
    last_login_at  INTEGER NOT NULL
);

-- Realms and the connected-realm group they belong to (mail works inside a group).
CREATE TABLE realms (
    region              TEXT    NOT NULL,
    slug                TEXT    NOT NULL,
    norm                TEXT    NOT NULL,   -- lowercase, no accents, letters and digits only
    name                TEXT    NOT NULL,
    connected_realm_id  INTEGER,
    updated_at          INTEGER NOT NULL,
    PRIMARY KEY (region, slug)
);
CREATE INDEX realms_norm ON realms (region, norm);

-- Characters, as returned by the Battle.net profile API at login.
CREATE TABLE characters (
    id                  INTEGER PRIMARY KEY,
    user_id             INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    region              TEXT    NOT NULL,
    name                TEXT    NOT NULL,
    name_norm           TEXT    NOT NULL,
    realm_slug          TEXT    NOT NULL,
    realm_norm          TEXT    NOT NULL,
    realm_name          TEXT    NOT NULL,
    connected_realm_id  INTEGER,
    faction             TEXT    NOT NULL,   -- ALLIANCE | HORDE | NEUTRAL
    level               INTEGER,
    updated_at          INTEGER NOT NULL,
    UNIQUE (region, realm_norm, name_norm)
);
CREATE INDEX characters_user ON characters (user_id);
CREATE INDEX characters_market ON characters (connected_realm_id, faction);

-- What a character offers. Mirrors the addon's listings, plus server-side states.
CREATE TABLE listings (
    id            INTEGER PRIMARY KEY,
    character_id  INTEGER NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
    item_key      TEXT    NOT NULL,
    item_id       INTEGER,
    link          TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    search_name   TEXT    NOT NULL,   -- name without accents, case or punctuation, for searching
    quantity      INTEGER NOT NULL,
    price         INTEGER NOT NULL,
    -- active   : visible in the catalog
    -- reserved : ordered, waiting for the seller to send it
    -- shipped  : sent by cash-on-delivery mail
    -- returned : came back unpaid
    -- missing  : no longer found in the seller's bags or bank
    -- stale    : not synchronized for too long
    -- removed  : withdrawn by the seller
    -- sold
    status        TEXT    NOT NULL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    last_seen     INTEGER NOT NULL,
    UNIQUE (character_id, item_key)
);
CREATE INDEX listings_status ON listings (status, last_seen);

CREATE TABLE orders (
    id                   INTEGER PRIMARY KEY,
    listing_id           INTEGER NOT NULL REFERENCES listings (id),
    seller_character_id  INTEGER NOT NULL REFERENCES characters (id),
    buyer_character_id   INTEGER NOT NULL REFERENCES characters (id),
    item_key             TEXT    NOT NULL,
    item_id              INTEGER,
    link                 TEXT    NOT NULL,
    name                 TEXT    NOT NULL,
    quantity             INTEGER NOT NULL,
    price                INTEGER NOT NULL,
    -- reserved -> sent -> paid -> completed
    --          \-> cancelled | expired (not sent in time)
    --                   sent -> returned (not paid in time)
    status               TEXT    NOT NULL,
    mismatch             TEXT,               -- reasons reported by the buyer's addon
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL,
    ship_by              INTEGER NOT NULL,
    sent_at              INTEGER,
    pay_by               INTEGER,
    paid_at              INTEGER,
    completed_at         INTEGER,
    returned_at          INTEGER,
    cancelled_at         INTEGER,
    expired_at           INTEGER
);
CREATE INDEX orders_seller ON orders (seller_character_id, status);
CREATE INDEX orders_buyer ON orders (buyer_character_id, status);
CREATE INDEX orders_status ON orders (status, ship_by);

-- Raw journal received from the companion app (one per WoW account folder: `source`).
CREATE TABLE events (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source       TEXT    NOT NULL,
    client_id    INTEGER NOT NULL,
    character    TEXT,
    type         TEXT    NOT NULL,
    payload      TEXT    NOT NULL,
    ts           INTEGER,
    received_at  INTEGER NOT NULL,
    UNIQUE (user_id, source, client_id)
);

-- Login sessions: web (cookie) and companion app (bearer token). Only hashes are stored.
CREATE TABLE sessions (
    token_hash    TEXT    PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind          TEXT    NOT NULL,   -- web | app
    created_at    INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL,
    last_used_at  INTEGER
);
CREATE INDEX sessions_user ON sessions (user_id);

-- Pending Battle.net logins (valid a few minutes).
CREATE TABLE oauth_states (
    state       TEXT    PRIMARY KEY,
    kind        TEXT    NOT NULL,   -- web | app
    port        INTEGER,            -- app: local port to send the token back to
    created_at  INTEGER NOT NULL
);
