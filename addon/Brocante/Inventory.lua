local _, ns = ...

-- Inventory scanning.
--
-- Bags are always readable. Character bank tabs and warband bank tabs can only be read
-- while the bank is open, so their contents are cached in the saved variables and
-- refreshed each time the bank is opened.

local Inventory = {}
ns.Inventory = Inventory

local BI = Enum.BagIndex or {}

local BAG_IDS = {
    BI.Backpack or 0,
    BI.Bag_1 or 1, BI.Bag_2 or 2, BI.Bag_3 or 3, BI.Bag_4 or 4,
    BI.ReagentBag or 5,
}

local BANK_IDS = {}
for i = 1, 6 do
    BANK_IDS[i] = BI["CharacterBankTab_" .. i] or (5 + i)
end

local WARBAND_IDS = {}
for i = 1, 5 do
    WARBAND_IDS[i] = BI["AccountBankTab_" .. i] or (11 + i)
end

local bankOpen = false

-- Set by the first full scan after login. Until then, bag events are ignored so that
-- listings are not reconciled against bag contents the client has not loaded yet.
Inventory.ready = false

-- Reads a set of containers and returns { [itemKey] = { link, itemID, icon, count, quality } }.
local function ReadContainers(containerIDs)
    local items = {}
    for _, bag in ipairs(containerIDs) do
        local numSlots = C_Container.GetContainerNumSlots(bag) or 0
        for slot = 1, numSlots do
            local info = C_Container.GetContainerItemInfo(bag, slot)
            if ns.Items.IsSellable(info) then
                local key = ns.Items.KeyFromLink(info.hyperlink)
                if key then
                    local entry = items[key]
                    if not entry then
                        entry = {
                            link = info.hyperlink,
                            itemID = info.itemID,
                            icon = info.iconFileID,
                            quality = info.quality,
                            count = 0,
                        }
                        items[key] = entry
                    end
                    entry.count = entry.count + (info.stackCount or 1)
                end
            end
        end
    end
    return items
end

local function CountIn(items, key)
    local entry = items and items[key]
    return entry and entry.count or 0
end

-- Total quantity of an item available to the current character (bags + bank + warband bank).
function Inventory.Available(key)
    local char, db = ns.char, ns.db
    return CountIn(char.bags.items, key)
        + CountIn(char.bank.items, key)
        + CountIn(db.warband.items, key)
end

-- Where the item currently is, as a list of localized location names.
function Inventory.Locations(key)
    local L, char, db = ns.L, ns.char, ns.db
    local where = {}
    if CountIn(char.bags.items, key) > 0 then where[#where + 1] = L.LOCATION_BAGS end
    if CountIn(char.bank.items, key) > 0 then where[#where + 1] = L.LOCATION_BANK end
    if CountIn(db.warband.items, key) > 0 then where[#where + 1] = L.LOCATION_WARBAND end
    return where
end

-- Merged view of everything sellable the current character can reach.
-- Returns an array of { key, link, itemID, icon, quality, count }.
function Inventory.AllSellable()
    local merged = {}
    local sources = { ns.char.bags.items, ns.char.bank.items, ns.db.warband.items }
    for _, items in ipairs(sources) do
        for key, entry in pairs(items) do
            local m = merged[key]
            if not m then
                m = { key = key, link = entry.link, itemID = entry.itemID,
                      icon = entry.icon, quality = entry.quality, count = 0 }
                merged[key] = m
            end
            m.count = m.count + entry.count
        end
    end
    local list = {}
    for _, m in pairs(merged) do list[#list + 1] = m end
    table.sort(list, function(a, b)
        return ns.Items.NameFromLink(a.link) < ns.Items.NameFromLink(b.link)
    end)
    return list
end

function Inventory.BankScanned()
    return (ns.char.bank.scannedAt or 0) > 0
end

-- Rescans now. Returns the number of distinct sellable items reachable.
function Inventory.ScanNow()
    Inventory.ready = true
    local now = ns.Now()
    ns.char.bags.items = ReadContainers(BAG_IDS)
    ns.char.bags.scannedAt = now
    if bankOpen then
        ns.char.bank.items = ReadContainers(BANK_IDS)
        ns.char.bank.scannedAt = now
        ns.db.warband.items = ReadContainers(WARBAND_IDS)
        ns.db.warband.scannedAt = now
    end
    ns.Listings.Reconcile()
    if ns.UI then ns.UI.Refresh() end
    return #Inventory.AllSellable()
end

-- Bag events come in bursts: wait for things to settle before scanning.
local pending = false
function Inventory.RequestScan()
    if pending or not Inventory.ready then return end
    pending = true
    C_Timer.After(0.5, function()
        pending = false
        Inventory.ScanNow()
    end)
end

ns.RegisterEvent("BAG_UPDATE_DELAYED", function() Inventory.RequestScan() end)

ns.RegisterEvent("BANKFRAME_OPENED", function()
    bankOpen = true
    Inventory.RequestScan()
end)

ns.RegisterEvent("BANKFRAME_CLOSED", function()
    -- Final scan while the bank data is still readable, then stop reading it.
    if bankOpen then Inventory.ScanNow() end
    bankOpen = false
end)
