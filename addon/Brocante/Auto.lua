local _, ns = ...

-- Automatic mode: an item whose auction has expired several times (2 by default) is listed in Brocante.
--
-- Expired auctions come back by mail (subject AUCTION_EXPIRED_MAIL_SUBJECT). When the player
-- takes the item out of such a mail, its key is counted (counts are kept per account, so
-- expirations on different characters add up). At the chosen number of expirations the item is listed
-- at the suggested price, for everything the character owns of it, once it is in the bags.
-- Can be turned off with /broc auto off.

local Auto = {}
ns.Auto = Auto

local MAX_RECEIVE = ATTACHMENTS_MAX_RECEIVE or 16

function Auto.IsEnabled()
    return ns.Setting("autoList")
end

function Auto.SetEnabled(enabled)
    ns.SetSetting("autoList", enabled)
end

-- "Auction expired: %s" -> "^Auction expired: .+$" (magic characters escaped).
local function SubjectPattern(format)
    if type(format) ~= "string" then return nil end
    local pattern = format:gsub("([%^%$%(%)%.%[%]%*%+%-%?])", "%%%1")
    pattern = pattern:gsub("%%s", ".+")
    return "^" .. pattern .. "$"
end

local expiredPattern

local function IsExpiredAuction(subject)
    expiredPattern = expiredPattern or SubjectPattern(AUCTION_EXPIRED_MAIL_SUBJECT)
    return expiredPattern ~= nil and type(subject) == "string" and subject:match(expiredPattern) ~= nil
end

local pending = {}      -- [key] = true: reached the threshold, waiting for the item to reach the bags
local countedMails = {} -- mails already counted this session (one mail can be taken attachment by attachment)

local function Count(key, mailID)
    if countedMails[mailID] then return end
    countedMails[mailID] = true
    local counts = ns.db.expiredCounts
    counts[key] = (counts[key] or 0) + 1
    if counts[key] >= ns.Setting("autoListThreshold") and not ns.Listings.Get(key) then
        pending[key] = true
    end
end

local function OnTake(index, attachIndex)
    if not Auto.IsEnabled() then return end
    local _, _, sender, subject, _, _, daysLeft = GetInboxHeaderInfo(index)
    if not IsExpiredAuction(subject) then return end
    local first, last = attachIndex or 1, attachIndex or MAX_RECEIVE
    for a = first, last do
        local key = ns.Items.KeyFromLink(GetInboxItemLink(index, a))
        if key then
            -- Identify the mail by its content, since inbox indexes shift as mails are emptied.
            local mailID = table.concat({ tostring(sender), subject, key, math.floor((daysLeft or 0) * 24) }, "|")
            Count(key, mailID)
        end
    end
end

if TakeInboxItem then hooksecurefunc("TakeInboxItem", OnTake) end
if AutoLootMailItem then hooksecurefunc("AutoLootMailItem", function(index) OnTake(index) end) end

-- Called after every inventory scan: lists the pending items that have reached the bags.
function Auto.ProcessPending()
    if not next(pending) then return end
    local L = ns.L
    local byKey = {}
    for _, item in ipairs(ns.Inventory.AllSellable()) do byKey[item.key] = item end
    for key in pairs(pending) do
        local item = byKey[key]
        if ns.Listings.Get(key) then
            pending[key] = nil
        elseif item then
            pending[key] = nil
            local gold = ns.Pricing.Suggest(item, item.count)
            if gold and ns.Listings.Set(item, item.count, gold, true) then
                ns.Print(L.AUTO_LISTED, ns.Setting("autoListThreshold"), item.link, item.count, GetMoneyString(gold * 10000, true))
            else
                ns.Print(L.AUTO_NO_PRICE, ns.Setting("autoListThreshold"), item.link)
            end
        end
        -- not in the bags yet: wait for the next scan
    end
end

-- Listing an item by hand (or automatically) restarts its count.
function Auto.Reset(key)
    ns.db.expiredCounts[key] = nil
    pending[key] = nil
end
