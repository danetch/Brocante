local _, ns = ...

-- Listings of the current character.
--
-- <listing> = {
--   key, link, itemID, icon,
--   quantity,      -- number of items sold together in one cash-on-delivery mail
--   price,         -- price in copper for the whole lot
--   status,        -- "active" | "missing" (no longer found in bags, bank or warband bank)
--   createdAt, updatedAt, lastSeen,
-- }
-- Every change is written to the event journal so that the companion app can mirror it on the server.

local Listings = {}
ns.Listings = Listings

local COPPER_PER_GOLD = 10000

function Listings.Get(key)
    return ns.char.listings[key]
end

-- Array of the current character's listings, sorted by name.
function Listings.All()
    local list = {}
    for _, listing in pairs(ns.char.listings) do list[#list + 1] = listing end
    table.sort(list, function(a, b)
        return ns.Items.NameFromLink(a.link) < ns.Items.NameFromLink(b.link)
    end)
    return list
end

local function Snapshot(listing)
    return {
        key = listing.key, link = listing.link, itemID = listing.itemID,
        quantity = listing.quantity, price = listing.price, status = listing.status,
    }
end

-- Creates or updates a listing. `item` comes from Inventory.AllSellable().
-- Returns true on success, or false and an error message.
function Listings.Set(item, quantity, priceGold, silent)
    local L = ns.L
    priceGold = tonumber(priceGold)
    quantity = tonumber(quantity) or item.count
    if not priceGold or priceGold <= 0 then
        return false, L.INVALID_PRICE
    end
    local available = ns.Inventory.Available(item.key)
    quantity = math.max(1, math.min(math.floor(quantity), available))

    local now = ns.Now()
    local listing = ns.char.listings[item.key]
    local isNew = listing == nil
    if isNew then
        listing = { key = item.key, createdAt = now }
        ns.char.listings[item.key] = listing
    end
    listing.link = item.link
    listing.itemID = item.itemID
    listing.icon = item.icon
    listing.quantity = quantity
    listing.price = math.floor(priceGold) * COPPER_PER_GOLD
    listing.status = "active"
    listing.updatedAt = now
    listing.lastSeen = now

    ns.LogEvent(isNew and "listing_created" or "listing_updated", Snapshot(listing))
    if not silent then
        ns.Print(L.LISTED, listing.link, listing.quantity, GetMoneyString(listing.price, true))
    end
    return true
end

-- Items of a container group that are not listed yet. `items` comes from Inventory.Read().
function Listings.Candidates(items)
    local candidates = {}
    for key, entry in pairs(items) do
        if not ns.char.listings[key] then
            candidates[#candidates + 1] = {
                key = key, link = entry.link, itemID = entry.itemID, icon = entry.icon,
                count = ns.Inventory.Available(key),
            }
        end
    end
    return candidates
end

-- Lists every candidate at its suggested price, for everything the character owns of it.
-- Items without any price reference are left out. Returns listed, skipped.
function Listings.ListMany(candidates)
    local listed, skipped = 0, 0
    for _, item in ipairs(candidates) do
        local gold = ns.Pricing.Suggest(item, item.count)
        if gold and ns.Listings.Set(item, item.count, gold, true) then
            listed = listed + 1
        else
            skipped = skipped + 1
        end
    end
    return listed, skipped
end

function Listings.Remove(key, silent)
    local listing = ns.char.listings[key]
    if not listing then return end
    ns.char.listings[key] = nil
    ns.LogEvent("listing_removed", { key = key, link = listing.link })
    if not silent then ns.Print(ns.L.UNLISTED, listing.link) end
end

function Listings.Count()
    local n = 0
    for _ in pairs(ns.char.listings) do n = n + 1 end
    return n
end

-- Removes every listing of the current character. Returns how many were removed.
function Listings.RemoveAll()
    local keys = {}
    for key in pairs(ns.char.listings) do keys[#keys + 1] = key end
    for _, key in ipairs(keys) do Listings.Remove(key, true) end
    return #keys
end

-- Compares listings with what the character can actually reach after a scan.
function Listings.Reconcile()
    local now = ns.Now()
    -- Listings created before account-bound items were filtered out.
    for key, listing in pairs(ns.char.listings) do
        if ns.Items.IsAccountBound(listing.itemID) then
            Listings.Remove(key, true)
            ns.Print(ns.L.REMOVED_ACCOUNT_BOUND, listing.link)
        end
    end
    for key, listing in pairs(ns.char.listings) do
        local available = ns.Inventory.Available(key)
        if available > 0 then
            listing.lastSeen = now
            local changed = false
            if listing.status ~= "active" then
                listing.status = "active"
                changed = true
            end
            if listing.quantity > available then
                listing.quantity = available
                changed = true
            end
            if changed then
                listing.updatedAt = now
                ns.LogEvent("listing_updated", Snapshot(listing))
            end
        elseif listing.status == "active" then
            listing.status = "missing"
            listing.updatedAt = now
            ns.LogEvent("listing_missing", Snapshot(listing))
            ns.Print(ns.L.MISSING_WARNING, listing.link)
        end
    end
end

function Listings.PrintActive()
    local L = ns.L
    local list = Listings.All()
    if #list == 0 then
        ns.Print(L.NO_LISTINGS)
        return
    end
    ns.Print(L.LISTINGS_HEADER, ns.charKey)
    for _, listing in ipairs(list) do
        local suffix = listing.status == "missing" and (" |cffff4040(" .. L.STATUS_MISSING .. ")|r") or ""
        print(("  %s x%d - %s%s"):format(listing.link, listing.quantity,
            GetMoneyString(listing.price, true), suffix))
    end
end
