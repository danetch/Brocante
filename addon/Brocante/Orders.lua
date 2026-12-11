local _, ns = ...

-- Orders.
--
-- Orders come from the server through BrocanteData.orders (written by the companion app),
-- plus test orders created in game with /broc test (stored in BrocanteDB.testOrders).
-- Both lists are read-only from the game's point of view: what happens to an order on this
-- account (sent, paid, returned...) is kept in BrocanteDB.orderState and written to the journal.
--
-- <order> = {
--   id,              -- string, appears in the mail subject as "[Broc] #<id>"
--   seller, buyer,   -- "Name-Realm"
--   key, link, itemID,
--   quantity,
--   price,           -- copper, cash-on-delivery amount for the whole lot
-- }

local Orders = {}
ns.Orders = Orders

Orders.TAG = "[Broc] #"

local function NormalizeRealm(realm)
    return (realm:lower():gsub("[%s%-']", ""))
end

-- Compares "Name-Realm" with "Name-Realm" or a bare "Name" (mail senders on the same realm
-- are shown without their realm).
function Orders.SameCharacter(a, b)
    if not a or not b then return false end
    local nameA, realmA = a:match("^([^-]+)-?(.*)$")
    local nameB, realmB = b:match("^([^-]+)-?(.*)$")
    if not nameA or not nameB or nameA:lower() ~= nameB:lower() then return false end
    if realmA == "" or realmB == "" then return true end
    return NormalizeRealm(realmA) == NormalizeRealm(realmB)
end

local function IsMe(character)
    return Orders.SameCharacter(character, ns.charKey)
end

function Orders.All()
    local list = {}
    local data = ns.GetServerData()
    if data and type(data.orders) == "table" then
        for _, order in ipairs(data.orders) do list[#list + 1] = order end
    end
    for _, order in ipairs(ns.db.testOrders) do list[#list + 1] = order end
    return list
end

function Orders.Get(id)
    for _, order in ipairs(Orders.All()) do
        if tostring(order.id) == tostring(id) then return order end
    end
    return nil
end

-- Finds the order referenced by a mail subject (also matches the game's
-- "COD Payment: <subject>" prefix, whatever the client language).
function Orders.FromSubject(subject)
    local id = subject and subject:match("%[Broc%] #(%S+)")
    return id and Orders.Get(id)
end

function Orders.SubjectFor(order)
    local subject = Orders.TAG .. order.id .. " " .. ns.Items.NameFromLink(order.link)
    return subject:sub(1, 60)
end

function Orders.State(id)
    return ns.db.orderState[tostring(id)]
end

-- Records a new status for an order and journals it as "order_<status>".
function Orders.SetState(order, status, extra)
    local state = ns.db.orderState[tostring(order.id)] or {}
    state.status = status
    state[status .. "At"] = ns.Now()
    if extra then
        for k, v in pairs(extra) do state[k] = v end
    end
    ns.db.orderState[tostring(order.id)] = state
    local entry = { orderId = order.id, seller = order.seller, buyer = order.buyer }
    if extra then
        for k, v in pairs(extra) do entry[k] = v end
    end
    ns.LogEvent("order_" .. status, entry)
end

-- Orders this character still has to send.
function Orders.ToSend()
    local list = {}
    for _, order in ipairs(Orders.All()) do
        if IsMe(order.seller) and not Orders.State(order.id) then
            list[#list + 1] = order
        end
    end
    return list
end

function Orders.IsBuyer(order) return IsMe(order.buyer) end

-- " · 3 paid · 1 unpaid" for the seller's panels (empty when the server sent nothing).
function Orders.BuyerReputation(order)
    local L = ns.L
    if order.buyerCompleted == nil and order.buyerUnpaid == nil then return "" end
    local completed, unpaid = order.buyerCompleted or 0, order.buyerUnpaid or 0
    if completed == 0 and unpaid == 0 then return " · " .. L.BUYER_NEW end
    local text = " · |cff40ff40" .. L.BUYER_PAID:format(completed) .. "|r"
    if unpaid > 0 then text = text .. " · |cffff4040" .. L.BUYER_UNPAID:format(unpaid) .. "|r" end
    return text
end
function Orders.IsSeller(order) return IsMe(order.seller) end

----------------------------------------------------------------------
-- Test orders (/broc test Name-Realm): exercise the whole mail flow without a server.
----------------------------------------------------------------------
function Orders.CreateTest(buyer)
    local L = ns.L
    if not buyer or not buyer:find("-") then
        ns.Print(L.TEST_USAGE)
        return
    end
    -- "lofocet-ysondre" -> "Lofocet-Ysondre"
    local name, realm = buyer:match("^([^-]+)-(.+)$")
    buyer = name:sub(1, 1):upper() .. name:sub(2):lower() .. "-" .. realm:sub(1, 1):upper() .. realm:sub(2)
    if IsMe(buyer) then
        ns.Print(L.TEST_SELF)
        return
    end
    local listing
    for _, l in ipairs(ns.Listings.All()) do
        if l.status == "active" then listing = l break end
    end
    if not listing then
        ns.Print(L.TEST_NO_LISTING)
        return
    end
    local db = ns.db
    db.nextTestId = (db.nextTestId or 0) + 1
    local order = {
        id = "T" .. db.nextTestId,
        seller = ns.charKey, buyer = buyer,
        key = listing.key, link = listing.link, itemID = listing.itemID,
        quantity = listing.quantity, price = listing.price,
        test = true,
    }
    table.insert(db.testOrders, order)
    ns.Print(L.TEST_CREATED, order.id, order.link, order.quantity, buyer, GetMoneyString(order.price, true))
end

function Orders.ClearTests()
    for _, order in ipairs(ns.db.testOrders) do
        ns.db.orderState[tostring(order.id)] = nil
    end
    wipe(ns.db.testOrders)
    ns.Print(ns.L.TEST_CLEARED)
end
