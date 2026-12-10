local _, ns = ...

-- Listings of the current character.
--
-- <listing> = {
--   key, link, itemID, icon,
--   quantity,      -- number of items sold together in one cash-on-delivery mail
--   price,         -- price in copper for the whole lot
--   status,        -- "active"
--                  -- "missing"  : no longer found in bags, bank or warband bank
--                  -- "shipped"  : sent by cash-on-delivery mail, not available until paid or returned
--                  -- "returned" : came back unpaid, waiting in the mailbox
--   orderId, buyer, shippedAt, payBy,   -- while shipped (payBy = shippedAt + cash-on-delivery delay)
--   createdAt, updatedAt, lastSeen,
-- }
-- Every change is written to the event journal so that the companion app can mirror it on the server.

local Listings = {}
ns.Listings = Listings

local COPPER_PER_GOLD = 10000
Listings.COD_DELAY = 2 * 24 * 3600 -- unpaid cash-on-delivery mails go back to the sender after 2 days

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
        orderId = listing.orderId, buyer = listing.buyer, payBy = listing.payBy,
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
    if Listings.IsLocked(ns.char.listings[item.key]) then
        return false, L.LISTING_LOCKED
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
    listing.link = ns.Items.CompleteLink(item.link)
    listing.itemID = item.itemID
    listing.icon = item.icon
    listing.quantity = quantity
    listing.price = math.floor(priceGold) * COPPER_PER_GOLD
    listing.status = "active"
    listing.updatedAt = now
    listing.lastSeen = now
    if ns.Auto then ns.Auto.Reset(item.key) end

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

-- A shipped listing is tied to an order in progress: it cannot be edited or removed.
function Listings.IsLocked(listing)
    return listing ~= nil and listing.status == "shipped"
end

-- Number of listings the player can remove (shipped ones are kept until paid or returned).
function Listings.Count()
    local n = 0
    for _, listing in pairs(ns.char.listings) do
        if not Listings.IsLocked(listing) then n = n + 1 end
    end
    return n
end

-- Removes every listing of the current character, except shipped ones. Returns how many were removed.
function Listings.RemoveAll()
    local keys = {}
    for key, listing in pairs(ns.char.listings) do
        if not Listings.IsLocked(listing) then keys[#keys + 1] = key end
    end
    for _, key in ipairs(keys) do Listings.Remove(key, true) end
    return #keys
end

-- Compares listings with what the character can actually reach after a scan.
----------------------------------------------------------------------
-- Order lifecycle, seen from the seller's listing
----------------------------------------------------------------------
local function Transition(listing, status, eventType)
    listing.status = status
    listing.updatedAt = ns.Now()
    ns.LogEvent(eventType, Snapshot(listing))
end

-- The cash-on-delivery mail has left: the lot is in transit for up to 2 days.
function Listings.MarkShipped(order)
    local listing = ns.char.listings[order.key]
    if not listing then return end
    local now = ns.Now()
    listing.orderId = order.id
    listing.buyer = order.buyer
    listing.shippedAt = now
    listing.payBy = now + Listings.COD_DELAY
    Transition(listing, "shipped", "listing_shipped")
end

-- Paid: the lot is sold, the listing is gone.
function Listings.MarkSold(order, amount)
    local listing = ns.char.listings[order.key]
    if not listing or listing.orderId ~= order.id then return end
    ns.char.listings[order.key] = nil
    ns.LogEvent("listing_sold", { key = listing.key, link = listing.link, orderId = order.id,
        buyer = order.buyer, quantity = listing.quantity, amount = amount })
    ns.Print(ns.L.SOLD, listing.link, listing.quantity, order.buyer, GetMoneyString(amount or listing.price, true))
end

-- Came back unpaid: available again once taken out of the mailbox.
function Listings.MarkReturned(order)
    local listing = ns.char.listings[order.key]
    if not listing or listing.orderId ~= order.id then return end
    listing.orderId, listing.buyer, listing.shippedAt, listing.payBy = nil, nil, nil, nil
    Transition(listing, "returned", "listing_returned")
end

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
        listing.link = ns.Items.CompleteLink(listing.link) -- repair names saved empty
        local available = ns.Inventory.Available(key)
        if listing.status == "shipped" then
            -- In the mail: nothing to compare with the bags.
        elseif available > 0 then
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
            -- ("returned" listings wait in the mailbox: they are not missing)
            listing.status = "missing"
            listing.updatedAt = now
            ns.LogEvent("listing_missing", Snapshot(listing))
            ns.Print(ns.L.MISSING_WARNING, listing.link)
        end
    end
end

-- Short colored description of a listing's status, or nil for a plain active listing.
function Listings.StatusText(listing)
    local L = ns.L
    if listing.status == "missing" then
        return "|cffff4040" .. L.STATUS_MISSING .. "|r"
    elseif listing.status == "returned" then
        return "|cffff9900" .. L.STATUS_RETURNED .. "|r"
    elseif listing.status == "shipped" then
        if listing.payBy and ns.Now() > listing.payBy then
            return "|cffff9900" .. L.STATUS_RETURN_EXPECTED:format(listing.buyer or "?") .. "|r"
        end
        return "|cff66bbff" .. L.STATUS_SHIPPED:format(listing.buyer or "?",
            date("%d/%m %H:%M", listing.payBy or ns.Now())) .. "|r"
    end
    return nil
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
        local status = Listings.StatusText(listing)
        local suffix = status and (" (" .. status .. ")") or ""
        print(("  %s x%d - %s%s"):format(listing.link, listing.quantity,
            GetMoneyString(listing.price, true), suffix))
    end
end
