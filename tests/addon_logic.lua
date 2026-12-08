-- Run from the repository root:  lua5.1 tests/addon_logic.lua
-- Minimal WoW API mocks to exercise the addon logic outside the game.
Enum = { BagIndex = { Backpack=0, Bag_1=1, Bag_2=2, Bag_3=3, Bag_4=4, ReagentBag=5 }, ItemClass = { Questitem = 12 } }
local t = 1000
function GetServerTime() return t end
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
UISpecialFrames = {}
local bags = { [0] = {} }
C_Container = {
  GetContainerNumSlots = function(b) return bags[b] and 4 or 0 end,
  GetContainerItemInfo = function(b, s) return bags[b] and bags[b][s] end,
}
C_Item = {
  GetItemInfoInstant = function(id) return id, "", "", "", 0, id == 999 and 12 or 4 end,
  GetItemInfo = function(link) if link:find("2589") then return "x",link,1,1,1,"","",20,"","",1500 end return nil end,
  RequestLoadItemDataByID = function() end,
}

local ns = {}
for _, f in ipairs({"Locales/enUS.lua","Locales/frFR.lua","Core.lua","Items.lua","Pricing.lua","Inventory.lua","Listings.lua"}) do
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

fire("PLAYER_LOGIN")
local all = ns.Inventory.AllSellable()
print("sellable", #all)
assert(#all == 2, "expected wool (merged) + pet, quest excluded")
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

-- Pricing: vendor x markup, then Auctionator when available
assert(ns.Pricing.Suggest(wool, 2) == 1)            -- 1500 * 3 * 2 = 9000 copper -> rounded up to 1 gold
ns.Pricing.SetMarkup(10)
assert(ns.Pricing.Suggest(wool, 2) == 3)            -- 30000 copper -> 3 gold
Auctionator = { API = { v1 = {
  GetAuctionPriceByItemLink = function(_, link) return link:find("2589") and 125000 or nil end,
  GetAuctionAgeByItemLink = function() return 2 end,
} } }
local gold, source = ns.Pricing.Suggest(wool, 2)
assert(gold == 25 and source == "ah")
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

local types = {}
for _, e in ipairs(BrocanteDB.events) do types[#types+1] = e.type end
print("events: " .. table.concat(types, ","))
SlashCmdList.BROCANTE("list")
for _, l in ipairs(printed) do io.write(l, "\n") end
io.write("ALL TESTS PASSED\n")
