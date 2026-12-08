local _, ns = ...

-- Price suggestions.
--
-- 1. Auctionator's last seen auction-house price, if Auctionator is installed and knows the item.
-- 2. Otherwise the vendor sell price multiplied by a configurable markup.
-- The suggestion only pre-fills the price box: the player always decides.

local Pricing = {}
ns.Pricing = Pricing

local CALLER_ID = "Brocante"
local COPPER_PER_GOLD = 10000
Pricing.DEFAULT_MARKUP = 3

function Pricing.GetMarkup()
    return ns.db.settings.vendorMarkup or Pricing.DEFAULT_MARKUP
end

function Pricing.SetMarkup(value)
    ns.db.settings.vendorMarkup = value
end

local function AuctionatorAPI()
    return Auctionator and Auctionator.API and Auctionator.API.v1
end

-- Unit price in copper last seen at the auction house, and its age in days (nil if older than 21 days).
function Pricing.AuctionPrice(link)
    local api = AuctionatorAPI()
    if not api or not api.GetAuctionPriceByItemLink then return nil end
    local ok, price = pcall(api.GetAuctionPriceByItemLink, CALLER_ID, link)
    if not ok or not price or price <= 0 then return nil end
    local age
    if api.GetAuctionAgeByItemLink then
        local okAge, days = pcall(api.GetAuctionAgeByItemLink, CALLER_ID, link)
        if okAge then age = days end
    end
    return price, age
end

local requested = {} -- item data requested once per session, to avoid refresh loops

-- Unit vendor sell price in copper. May be nil the first time an item is seen
-- (item data not cached yet): the client then fires GET_ITEM_INFO_RECEIVED.
function Pricing.VendorPrice(link, itemID)
    local price = select(11, C_Item.GetItemInfo(link))
    if price == nil and itemID then
        if not requested[itemID] then
            requested[itemID] = true
            C_Item.RequestLoadItemDataByID(itemID)
        end
        local api = AuctionatorAPI()
        if api and api.GetVendorPriceByItemLink then
            local ok, cached = pcall(api.GetVendorPriceByItemLink, CALLER_ID, link)
            if ok then price = cached end
        end
    end
    if price and price > 0 then return price end
    return nil
end

-- Suggested price for `quantity` items, in whole gold (at least 1), and where it comes from.
-- Returns nil when there is nothing to base a suggestion on (e.g. caged pets without AH data).
function Pricing.Suggest(item, quantity)
    quantity = quantity or item.count or 1
    local unit, source = Pricing.AuctionPrice(item.link), "ah"
    if not unit then
        local vendor = Pricing.VendorPrice(item.link, item.itemID)
        if not vendor then return nil end
        unit, source = vendor * Pricing.GetMarkup(), "vendor"
    end
    local gold = math.max(1, math.ceil(unit * quantity / COPPER_PER_GOLD))
    return gold, source
end

-- Short text describing the reference prices of one unit, for the item row.
function Pricing.Describe(item)
    local L = ns.L
    local parts = {}
    local ah, age = Pricing.AuctionPrice(item.link)
    if ah then
        local text = L.PRICE_AH:format(GetMoneyString(ah - ah % 100, true))
        if age and age > 0 then text = text .. " " .. L.PRICE_AGE:format(age) end
        parts[#parts + 1] = text
    end
    local vendor = Pricing.VendorPrice(item.link, item.itemID)
    if vendor then
        parts[#parts + 1] = L.PRICE_VENDOR:format(GetMoneyString(vendor, true))
    end
    return table.concat(parts, " · ")
end

-- Item data arriving from the server can complete vendor prices: refresh the window, at most twice a second.
local refreshPending = false
ns.RegisterEvent("GET_ITEM_INFO_RECEIVED", function()
    if refreshPending or not ns.UI then return end
    refreshPending = true
    C_Timer.After(0.5, function()
        refreshPending = false
        ns.UI.Refresh()
    end)
end)
