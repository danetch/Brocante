local _, ns = ...

----------------------------------------------------------------------
-- Localisation: client locale, with English fallback for missing keys
----------------------------------------------------------------------
local locale = GetLocale()
local strings = (locale == "frFR" and ns.L_frFR) or {}
ns.L = setmetatable(strings, { __index = ns.L_enUS })
local L = ns.L

ns.DB_VERSION = 1

-- Player options (Esc > Options > AddOns > Brocante, or /broc options).
ns.DEFAULTS = {
    priceRule = "max",        -- "max": higher of vendor x multiplier and AH x ratio; "ah": AH first; "vendor"
    vendorMultiplier = 2,     -- vendor price multiplier
    ahRatio = 50,             -- percentage of the auction-house price
    ahMaxAge = 14,            -- AH prices older than this (days) are ignored as stale
    autoList = true,          -- list items whose auction expired several times
    autoListThreshold = 2,    -- number of expirations before listing
    orderAlert = "screen",    -- "screen": centre of the screen and a sound; "chat": chat only
}

function ns.Setting(key)
    local value = ns.db and ns.db.settings[key]
    if value == nil then return ns.DEFAULTS[key] end
    return value
end

function ns.SetSetting(key, value)
    ns.db.settings[key] = value
end
ns.MAX_EVENTS = 500 -- journal size cap; the companion app consumes and acknowledges events

----------------------------------------------------------------------
-- Helpers
----------------------------------------------------------------------
function ns.Print(fmt, ...)
    local msg = select("#", ...) > 0 and fmt:format(...) or fmt
    print("|cffd9a441Brocante|r " .. msg)
end

function ns.Now()
    return GetServerTime()
end

-- "Name-Realm" with the normalized realm (no spaces), the format used for mail recipients.
-- GetNormalizedRealmName() can return nil early in the loading process, hence the fallback.
function ns.RealmName()
    return GetNormalizedRealmName() or (GetRealmName() or ""):gsub("[%s%-]", "")
end

function ns.CharacterKey()
    return UnitName("player") .. "-" .. ns.RealmName()
end

----------------------------------------------------------------------
-- Saved variables
----------------------------------------------------------------------
-- BrocanteDB = {
--   version    = 1,
--   characters = { ["Name-Realm"] = <character> },
--   warband    = { items = {...}, scannedAt = ts },   -- shared by all characters
--   settings   = { priceRule, vendorMultiplier, ahRatio, ahMaxAge, autoList, autoListThreshold, orderAlert },
--   expiredCounts = { [itemKey] = n },               -- expired auctions per item (automatic mode)
--   testOrders = { <order> },                         -- created with /broc test
--   orderState = { [orderId] = { status, sentAt, paidAt, ... } },
--   events     = { {id, ts, type, character, ...} },  -- journal read by the companion app
--   nextEventId = n,
-- }
-- <character> = {
--   name, realm, faction, class,
--   bags  = { items = {...}, scannedAt = ts },
--   bank  = { items = {...}, scannedAt = ts },
--   listings = { [itemKey] = <listing> },
-- }
local function InitDB()
    BrocanteDB = BrocanteDB or {}
    local db = BrocanteDB
    db.version = db.version or ns.DB_VERSION
    db.characters = db.characters or {}
    db.warband = db.warband or { items = {}, scannedAt = 0 }
    db.events = db.events or {}
    db.nextEventId = db.nextEventId or 1
    db.settings = db.settings or {}
    db.settings.vendorMarkup = nil -- replaced by vendorMultiplier (default 2)
    db.testOrders = db.testOrders or {}
    db.orderState = db.orderState or {}
    db.expiredCounts = db.expiredCounts or {}

    local key = ns.CharacterKey()
    local char = db.characters[key] or {}
    char.name = UnitName("player")
    char.realm = ns.RealmName()
    char.realmName = GetRealmName()
    char.faction = UnitFactionGroup("player")
    char.class = select(2, UnitClass("player"))
    char.bags = char.bags or { items = {}, scannedAt = 0 }
    char.bank = char.bank or { items = {}, scannedAt = 0 }
    char.listings = char.listings or {}
    db.characters[key] = char

    ns.db = db
    ns.char = char
    ns.charKey = key
end

-- Append an entry to the journal that the companion app uploads to the server.
function ns.LogEvent(eventType, data)
    local db = ns.db
    local entry = data or {}
    entry.id = db.nextEventId
    entry.ts = ns.Now()
    entry.type = eventType
    entry.character = ns.charKey
    db.nextEventId = db.nextEventId + 1
    table.insert(db.events, entry)
    while #db.events > ns.MAX_EVENTS do
        table.remove(db.events, 1)
    end
end

----------------------------------------------------------------------
-- Data from the server, written by the companion app (Brocante_Data addon)
----------------------------------------------------------------------
function ns.GetServerData()
    local data = BrocanteData
    if type(data) ~= "table" then return nil end
    return data
end

----------------------------------------------------------------------
-- Events
----------------------------------------------------------------------
local frame = CreateFrame("Frame")
ns.eventFrame = frame

local handlers = {}
ns.handlers = handlers

function ns.RegisterEvent(event, fn)
    handlers[event] = handlers[event] or {}
    table.insert(handlers[event], fn)
    frame:RegisterEvent(event)
end

frame:SetScript("OnEvent", function(_, event, ...)
    local list = handlers[event]
    if not list then return end
    for _, fn in ipairs(list) do
        fn(event, ...)
    end
end)

-- Character data (name, realm, faction) is only reliable once the player is in the world,
-- so the saved variables are initialized at PLAYER_LOGIN rather than ADDON_LOADED.
-- This handler is registered first, so it runs before any other PLAYER_LOGIN handler.
ns.RegisterEvent("PLAYER_LOGIN", function()
    InitDB()
    ns.Print(L.ADDON_LOADED)
    -- Give the client a moment to load bag contents, otherwise listings
    -- would briefly be seen as missing.
    C_Timer.After(3, function() ns.Inventory.ScanNow() end)
    if ns.Options then ns.Options.Register() end
    if ns.Alerts then C_Timer.After(5, ns.Alerts.OnLogin) end
end)

----------------------------------------------------------------------
-- Slash commands
----------------------------------------------------------------------
SLASH_BROCANTE1 = "/broc"
SLASH_BROCANTE2 = "/brocante"

SlashCmdList.BROCANTE = function(msg)
    if not ns.char then return end -- not logged in yet
    local cmd = strtrim(msg or ""):lower()
    if cmd == "" then
        ns.UI.Toggle()
    elseif cmd == "scan" then
        local count = ns.Inventory.ScanNow()
        ns.Print(L.SCAN_DONE, count)
    elseif cmd == "list" then
        ns.Listings.PrintActive()
    elseif cmd:match("^test") then
        local arg = strtrim(msg):match("^%S+%s+(%S+)")
        if arg and arg:lower() == "clear" then
            ns.Orders.ClearTests()
        else
            ns.Orders.CreateTest(arg)
        end
    elseif cmd:match("^auto") then
        local arg = cmd:match("^auto%s+(%S+)")
        if arg == "on" or arg == "off" then ns.Auto.SetEnabled(arg == "on") end
        ns.Print(ns.Auto.IsEnabled() and L.AUTO_ON or L.AUTO_OFF)
    elseif cmd == "options" or cmd == "config" then
        ns.Options.Open()
    elseif cmd:match("^markup") then
        local value = tonumber((cmd:match("^markup%s+([%d%.,]+)") or ""):gsub(",", "."), nil)
        if value and value > 0 then
            ns.Pricing.SetMarkup(value)
            ns.UI.Refresh()
        end
        ns.Print(L.MARKUP_CURRENT, ns.Pricing.GetMarkup())
    else
        ns.Print(L.HELP_HEADER)
        ns.Print(L.HELP_TOGGLE)
        ns.Print(L.HELP_SCAN)
        ns.Print(L.HELP_LIST)
        ns.Print(L.HELP_OPTIONS)
        ns.Print(L.HELP_MARKUP)
        ns.Print(L.HELP_AUTO)
        ns.Print(L.HELP_TEST)
        ns.Print(L.HELP_HELP)
    end
end
