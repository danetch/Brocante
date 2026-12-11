-- Run from the repository root:  lua5.1 tests/addon_logic.lua
-- Minimal WoW API mocks to exercise the addon logic outside the game.
Enum = { BagIndex = { Backpack=0, Bag_1=1, Bag_2=2, Bag_3=3, Bag_4=4, ReagentBag=5 }, ItemClass = { Questitem = 12 } }
local t = 1000
function GetServerTime() return t end
date = os.date
function GetLocale() return "frFR" end
function UnitName() return "Danetch" end
function GetNormalizedRealmName() return "Ysondre" end
function GetRealmName() return "Ysondre" end
function UnitFactionGroup() return "Alliance" end
function UnitClass() return "Mage", "MAGE" end
function GetMoneyString(c) return (c/10000).."po" end
function strtrim(s) return (s:gsub("^%s+",""):gsub("%s+$","")) end
C_Timer = { After = function(_, fn) fn() end }
local printed = {}
function print(...) printed[#printed+1] = table.concat({...}, " ") end
local events = {}
local frameMock = { RegisterEvent=function(self,e) end, SetScript=function(self,_,fn) self.fn=fn end }
function CreateFrame() return frameMock end
SlashCmdList = {}
local hooks = {}
function hooksecurefunc(name, fn)
  local prev = hooks[name]
  hooks[name] = prev and function(...) prev(...); fn(...) end or fn
end
function wipe(t) for k in pairs(t) do t[k] = nil end return t end
function InCombatLockdown() return false end
function SendMail() end
function TakeInboxItem() end
function AutoLootMailItem() end
AUCTION_EXPIRED_MAIL_SUBJECT = "Vente aux enchères expirée : %s"
local inbox = {}
function GetInboxNumItems() return #inbox end
function GetInboxHeaderInfo(i) local m = inbox[i]
  return nil, nil, m.sender, m.subject, m.money or 0, m.cod or 0, 3, m.items and #m.items > 0, false, m.returned end
function GetInboxItemLink(i, a) local it = inbox[i].items and inbox[i].items[a]; return it and it.link end
function GetInboxItem(i, a) local it = inbox[i].items[a]; return "n", 1, 1, it.count end
UISpecialFrames = {}
local bags = { [0] = {} }
local cursor
local function copy(t) local c = {} for k, v in pairs(t) do c[k] = v end return c end
C_Container = {
  GetContainerNumSlots = function(b) return bags[b] and 4 or 0 end,
  GetContainerItemInfo = function(b, s) return bags[b] and bags[b][s] end,
  PickupContainerItem = function(b, s)
    if cursor then assert(not bags[b][s], "target slot not empty"); bags[b][s] = cursor; cursor = nil
    else cursor = bags[b][s]; bags[b][s] = nil end
  end,
  SplitContainerItem = function(b, s, n)
    local it = bags[b][s]; assert(it.stackCount > n)
    it.stackCount = it.stackCount - n; cursor = copy(it); cursor.stackCount = n
  end,
}
function ClearCursor() assert(cursor == nil, "item left on cursor") end
C_Item = {
  GetItemInfoInstant = function(id) return id, "", "", "", 0, id == 999 and 12 or 4 end,
  GetItemInfo = function(x)
    x = tostring(x)
    if x:find("2589") then return "x","|cff0070dd|Hitem:2589::::::::70:62:::::::::|h[Tissu de laine]|h|r",1,1,1,"","",20,"","",1500,1,1,0 end
    if x:find("5555") then return "w",x,1,1,1,"","",1,"","",100,1,1,8 end  -- warbound
    return nil end,
  RequestLoadItemDataByID = function() end,
}

local ns = {}
for _, f in ipairs({"Locales/enUS.lua","Locales/frFR.lua","Core.lua","Items.lua","Pricing.lua","Inventory.lua","Listings.lua","Orders.lua","Mail.lua","Bank.lua","Auto.lua","Alerts.lua","Options.lua"}) do
  assert(loadfile((ROOT or "./") .. "addon/Brocante/"..f))("Brocante", ns)
end
ns.UI = { Refresh = function() end }
local function fire(e, ...) frameMock.fn(nil, e, ...) end

local link1 = "|cff0070dd|Hitem:2589:0:0:0:0:0:0:111:70:62:0:0:1:2:1234:5678:0|h[Tissu de laine]|h|r"
local link1b = "|cff0070dd|Hitem:2589:0:0:0:0:0:0:222:80:63:0:0:1:2:1234:5678:0|h[Tissu de laine]|h|r"
local pet = "|cff0070dd|Hbattlepet:39:25:3:1400:300:280:BattlePet-0-000012345678:0|h[Chat]|h|r"
bags[0][1] = { hyperlink = link1, itemID = 2589, stackCount = 3, isBound = false, iconFileID = 1 }
bags[0][2] = { hyperlink = link1b, itemID = 2589, stackCount = 2, isBound = false }
bags[0][3] = { hyperlink = pet, itemID = 82800, stackCount = 1, isBound = false }
bags[0][4] = { hyperlink = "|Hitem:999|h[Quête]|h", itemID = 999, stackCount = 1, isBound = false }
bags[1] = { { hyperlink = "|Hitem:5555::::::::::::|h[Lié au bataillon]|h", itemID = 5555, stackCount = 1, isBound = false } }

fire("PLAYER_LOGIN")
local all = ns.Inventory.AllSellable()
print("sellable", #all)
assert(#all == 2, "expected wool (merged) + pet; quest and warbound excluded")
local wool; for _, i in ipairs(all) do if i.itemID == 2589 then wool = i end end
assert(wool.count == 5, "two wool stacks should merge into one key")
assert(ns.Items.KeyFromLink(pet) == "battlepet:39:25:3:1400:300:280::0")

assert(ns.Listings.Set(wool, 10, 12))          -- quantity capped to 5
assert(ns.char.listings[wool.key].quantity == 5)
assert(ns.char.listings[wool.key].price == 120000)
assert(not ns.Listings.Set(wool, 1, 0))       -- invalid price

-- Sell 3 of them elsewhere: quantity reduced, then all gone: missing, then back: active
t = 2000; bags[0][1] = nil; ns.Inventory.ScanNow()
assert(ns.char.listings[wool.key].quantity == 2)
bags[0][2] = nil; ns.Inventory.ScanNow()
assert(ns.char.listings[wool.key].status == "missing")
bags[0][2] = { hyperlink = link1b, itemID = 2589, stackCount = 2, isBound = false }; ns.Inventory.ScanNow()
assert(ns.char.listings[wool.key].status == "active")
ns.Listings.Remove(wool.key)
assert(ns.char.listings[wool.key] == nil)

-- Pricing. Defaults: higher of vendor x2 and AH x50 %, AH ignored when older than 14 days.
assert(ns.Pricing.Suggest(wool, 2) == 1)            -- 1500 * 2 * 2 = 6000 copper -> rounded up to 1 gold
ns.Pricing.SetMarkup(10)
assert(ns.Pricing.Suggest(wool, 2) == 3)            -- 1500 * 10 * 2 = 30000 copper -> 3 gold
local ahAge = 2
Auctionator = { API = { v1 = {
  GetAuctionPriceByItemLink = function(_, link) return link:find("2589") and 125000 or nil end,
  GetAuctionAgeByItemLink = function() return ahAge end,
} } }
local gold, source = ns.Pricing.Suggest(wool, 2)
assert(gold == 13 and source == "ah", gold)          -- max(15000, 62500) * 2 = 125000 -> 12.5 -> 13 gold
ns.SetSetting("priceRule", "vendor")
gold, source = ns.Pricing.Suggest(wool, 2)
assert(gold == 3 and source == "vendor")
ns.SetSetting("priceRule", "ah"); ns.SetSetting("ahRatio", 20)
gold, source = ns.Pricing.Suggest(wool, 2)
assert(gold == 5 and source == "ah", gold)           -- 25000 * 2 = 50000 -> 5 gold, even if vendor is higher
ns.SetSetting("priceRule", "max"); ns.SetSetting("ahRatio", 10)
assert(select(2, ns.Pricing.Suggest(wool, 2)) == "vendor")  -- 12500 (AH x10 %) < 15000 (vendor x10)
ns.SetSetting("ahRatio", 50)
ahAge = 30                                            -- stale AH price: ignored
gold, source = ns.Pricing.Suggest(wool, 2)
assert(gold == 3 and source == "vendor")
assert(ns.Pricing.Describe(wool):find("trop ancien"), ns.Pricing.Describe(wool))
ahAge = 2
assert(ns.Pricing.Suggest({ link = pet, itemID = 82800, count = 1 }) == nil)  -- no data for the pet
print("describe: " .. ns.Pricing.Describe(wool))
SlashCmdList.BROCANTE("markup 4,5")
assert(ns.Pricing.GetMarkup() == 4.5)

-- Listing a whole group of containers: wool gets a price, the pet has no reference and is skipped
assert(#ns.Inventory.Groups() == 0)   -- bank closed: no tab to list
local candidates = ns.Listings.Candidates(ns.Inventory.Read({ 0 }))
assert(#candidates == 2)
local listed, skipped = ns.Listings.ListMany(candidates)
assert(listed == 1 and skipped == 1, listed .. "/" .. skipped)
assert(#ns.Listings.Candidates(ns.Inventory.Read({ 0 })) == 1)  -- wool now listed
assert(ns.Listings.Count() == 1)
assert(ns.Listings.RemoveAll() == 1 and ns.Listings.Count() == 0)

-- Orders: test order from the first active listing, then the inbox checks on both sides
local O = ns.Orders
assert(O.SameCharacter("Lofocet-ysondre", "Lofocet-Ysondre"))
assert(O.SameCharacter("Lofocet", "Lofocet-Ysondre"))
assert(not O.SameCharacter("Lofo", "Lofocet-Ysondre"))
assert(ns.Listings.Set(wool, 2, 7))
SlashCmdList.BROCANTE("test Lofocet-ysondre")
local order = ns.db.testOrders[1]
assert(order and order.id == "T1" and order.quantity == 2 and order.price == 70000)
assert(#O.ToSend() == 1)
assert(O.FromSubject("Paiement contre remboursement : " .. O.SubjectFor(order)) == order)

-- Seller sends: the SendMail hook records the subject, success marks the order as sent
hooks.SendMail("Lofocet-ysondre", O.SubjectFor(order))
fire("MAIL_SEND_SUCCESS")
assert(O.State("T1").status == "sent" and #O.ToSend() == 0)
local l = ns.char.listings[wool.key]
assert(l.status == "shipped" and l.orderId == "T1" and l.payBy == l.shippedAt + 2 * 24 * 3600)
assert(not ns.Listings.Set(wool, 2, 9))            -- shipped: locked
assert(ns.Listings.Count() == 0)                   -- not removable either
bags[0][2] = nil; ns.Inventory.ScanNow()           -- items left the bags with the mail
assert(l.status == "shipped", "shipped listing must not become missing")

-- Buyer side (switch character): matching mail, then a wrong one
ns.charKey = "Lofocet-Ysondre"
inbox[1] = { sender = "Danetch", subject = O.SubjectFor(order), cod = 70000,
             items = { { link = link1b, count = 2 } } }
local ok = ns.Mail.Verify(1, order); assert(ok)
inbox[1].cod = 7000; inbox[1].items[1].count = 1
local ok2, reasons = ns.Mail.Verify(1, order)
assert(not ok2 and #reasons == 2, #reasons)
fire("MAIL_INBOX_UPDATE")
assert(O.State("T1").status == "mismatch")
inbox[1].cod = 70000
hooks.TakeInboxItem(1, 1)
assert(O.State("T1").status == "paid")

-- Seller side again: payment mail arrives
ns.charKey = "Danetch-Ysondre"
inbox[1] = { sender = "Lofocet", subject = "Paiement contre remboursement : " .. O.SubjectFor(order), money = 70000 }
fire("MAIL_INBOX_UPDATE")
assert(O.State("T1").status == "payment_received" and O.State("T1").amount == 70000)
assert(ns.char.listings[wool.key] == nil, "sold listing must be gone")

-- A second shipment that comes back unpaid
bags[0][2] = { hyperlink = link1b, itemID = 2589, stackCount = 2, isBound = false }; ns.Inventory.ScanNow()
assert(ns.Listings.Set(wool, 2, 7))
SlashCmdList.BROCANTE("test Lofocet-Ysondre")
local order3 = ns.db.testOrders[#ns.db.testOrders]
hooks.SendMail("Lofocet-Ysondre", O.SubjectFor(order3)); fire("MAIL_SEND_SUCCESS")
assert(ns.char.listings[wool.key].status == "shipped")
bags[0][2] = nil; ns.Inventory.ScanNow()
inbox[1] = { sender = "Lofocet", subject = O.SubjectFor(order3), returned = true,
             items = { { link = link1b, count = 2 } } }
fire("MAIL_INBOX_UPDATE")
assert(ns.char.listings[wool.key].status == "returned")
ns.Inventory.ScanNow()
assert(ns.char.listings[wool.key].status == "returned", "returned listing waits in the mailbox")
bags[0][2] = { hyperlink = link1b, itemID = 2589, stackCount = 2, isBound = false }; ns.Inventory.ScanNow()
assert(ns.char.listings[wool.key].status == "active")
-- Bank: order of 6 wool with 2 in bags and 7 in a bank tab -> 4 taken out (split)
ns.charKey = "Danetch-Ysondre"
local order2 = { id = "T9", seller = "Danetch-Ysondre", buyer = "Lofocet-Ysondre",
                 key = wool.key, link = link1, quantity = 6, price = 1 }
table.insert(ns.db.testOrders, order2)
bags[6] = { { hyperlink = link1, itemID = 2589, stackCount = 7, isBound = false } }
-- Slow server: items placed in the bags only appear after 3 polls
local realPickup = C_Container.PickupContainerItem
local pending = {}
C_Container.PickupContainerItem = function(b, s)
  if cursor and b <= 4 then pending[#pending+1] = { b = b, s = s, item = cursor }; cursor = nil; return end
  realPickup(b, s)
end
local timers = {}
C_Timer.After = function(_, fn) timers[#timers+1] = fn end
local function runTimers()
  local polls = 0
  while #timers > 0 do
    local fn = table.remove(timers, 1); fn(); polls = polls + 1
    if polls == 3 then for _, p in ipairs(pending) do bags[p.b][p.s] = p.item end; pending = {} end
    assert(polls < 200, "endless loop")
  end
end
ns.Bank.RefreshPanel = function() end  -- no UI in tests
fire("BANKFRAME_OPENED")
ns.Bank.WithdrawAll({ order2 })
runTimers()
C_Container.PickupContainerItem = realPickup
C_Timer.After = function(_, fn) fn() end
local inBags = 0
for _, b in ipairs({0,1,2,3,4}) do for _, it in pairs(bags[b] or {}) do
  if it.itemID == 2589 then inBags = inBags + it.stackCount end end end
assert(inBags == 6, "bags: " .. inBags)
assert(bags[6][1].stackCount == 3, "bank left: " .. bags[6][1].stackCount)
fire("BANKFRAME_CLOSED")
bags[6] = nil

SlashCmdList.BROCANTE("test clear")
assert(#ns.db.testOrders == 0 and O.State("T1") == nil)
ns.Listings.RemoveAll()

-- Empty names in links ("[]") are completed once the item data is known
local empty = "|cff0070dd|Hitem:2589::::::::70:62:::::::::|h[]|h|r"
assert(ns.Items.CompleteLink(empty):find("Tissu", 1, true), ns.Items.CompleteLink(empty))
local unknown = "|cff0070dd|Hitem:7777::::::::70:62:::::::::|h[]|h|r"
assert(ns.Items.CompleteLink(unknown) == unknown)

-- Automatic mode: two expired auctions of the same item -> listed once it is in the bags
ns.Listings.RemoveAll()
for b = 0, 4 do for sl, it in pairs(bags[b] or {}) do if it.itemID == 2589 then bags[b][sl] = nil end end end
ns.char.bank.items = {}; ns.db.warband.items = {}
ns.Inventory.ScanNow()
local function expired(i) inbox[i] = { sender = "Hôtel des ventes", subject = "Vente aux enchères expirée : Tissu de laine",
                                       items = { { link = link1b, count = 2 } } } end
expired(1); hooks.TakeInboxItem(1, 1); hooks.AutoLootMailItem(1)   -- same mail twice: counted once
assert(ns.db.expiredCounts[wool.key] == 1)
inbox[1].items[1].count = 2; inbox[1].sender = "Hôtel des ventes "  -- another mail
hooks.AutoLootMailItem(1)
assert(ns.db.expiredCounts[wool.key] == 2)
ns.Inventory.ScanNow()
assert(not ns.Listings.Get(wool.key), "not in the bags yet")
bags[0][2] = { hyperlink = link1b, itemID = 2589, stackCount = 2, isBound = false }; ns.Inventory.ScanNow()
assert(ns.Listings.Get(wool.key) and ns.Listings.Get(wool.key).status == "active", "auto-listed")
assert(ns.db.expiredCounts[wool.key] == nil, "count reset once listed")
SlashCmdList.BROCANTE("auto off"); assert(not ns.Auto.IsEnabled())
SlashCmdList.BROCANTE("auto on"); assert(ns.Auto.IsEnabled())
ns.Listings.RemoveAll()

-- Threshold from the options: 1 expiration is enough
ns.SetSetting("autoListThreshold", 1)
inbox[1].sender = "Hôtel des ventes  "
hooks.AutoLootMailItem(1)
ns.Inventory.ScanNow()
assert(ns.Listings.Get(wool.key), "listed after one expiration")
ns.SetSetting("autoListThreshold", 2)
ns.Listings.RemoveAll()

-- Login alerts: an order to send (seller) and one to collect (buyer)
local notices, sounds = {}, 0
RaidWarningFrame = {}
ChatTypeInfo = { RAID_WARNING = {} }
function RaidNotice_AddMessage(_, text) notices[#notices + 1] = text end
SOUNDKIT = { RAID_WARNING = 8959 }
function PlaySound() sounds = sounds + 1 end
BrocanteData = { version = 1, orders = {
  { id = "41", seller = "Danetch-Ysondre", buyer = "Grokk-Ysondre", key = wool.key, link = link1, quantity = 1, price = 10000, status = "reserved" },
  { id = "42", seller = "Grokk-Ysondre", buyer = "Danetch-Ysondre", key = wool.key, link = link1, quantity = 1, price = 10000, status = "sent" },
  { id = "43", seller = "Grokk-Ysondre", buyer = "Danetch-Ysondre", key = wool.key, link = link1, quantity = 1, price = 10000, status = "reserved" },
} }
assert(ns.Orders.BuyerReputation(BrocanteData.orders[1]) == "")
BrocanteData.orders[1].buyerCompleted = 3; BrocanteData.orders[1].buyerUnpaid = 1
assert(ns.Orders.BuyerReputation(BrocanteData.orders[1]):find("3 payé") and ns.Orders.BuyerReputation(BrocanteData.orders[1]):find("1 impayé"))
ns.Alerts.OnLogin()
assert(#notices == 2 and sounds == 1, #notices)
assert(notices[1]:find("1 commande") and notices[2]:find("arrivée"), notices[1])
ns.SetSetting("orderAlert", "chat"); notices = {}
ns.Alerts.OnLogin()
assert(#notices == 0)
BrocanteData = nil

local types = {}
for _, e in ipairs(BrocanteDB.events) do types[#types+1] = e.type end
print("events: " .. table.concat(types, ","))
SlashCmdList.BROCANTE("list")
for _, l in ipairs(printed) do io.write(l, "\n") end
io.write("ALL TESTS PASSED\n")
