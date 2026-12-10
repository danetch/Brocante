local _, ns = ...

-- Item identity.
--
-- Two copies of "the same" item must get the same key, whichever character holds them,
-- so that listings survive moves between bags, bank and warband bank.
-- Item strings carry per-instance or per-viewer fields (unique id, viewer level and
-- specialization, caged pet GUID) that we blank out. Everything that changes what the
-- buyer receives (bonus IDs, enchant, gems, modifiers, pet stats) is kept.

local Items = {}
ns.Items = Items

-- Split "a:b::d" into {"a","b","","d"} keeping empty fields.
local function SplitFields(s)
    local fields = {}
    for field in (s .. ":"):gmatch("([^:]*):") do
        fields[#fields + 1] = field
    end
    return fields
end

-- item:itemID:enchant:gem1:gem2:gem3:gem4:suffix:uniqueID:linkLevel:specID:...
-- After splitting, fields[1] = "item", so uniqueID is fields[9], linkLevel fields[10], specID fields[11].
local ITEM_VOLATILE = { 9, 10, 11 }

-- battlepet:speciesID:level:breedQuality:maxHealth:power:speed:battlePetGUID:displayID
local PET_VOLATILE = { 8 }

local function Normalize(itemString, volatile)
    local fields = SplitFields(itemString)
    for _, i in ipairs(volatile) do
        if fields[i] then fields[i] = "" end
    end
    return table.concat(fields, ":")
end

-- Returns a stable key for a hyperlink, or nil if the link is not an item or a caged pet.
function Items.KeyFromLink(link)
    if type(link) ~= "string" then return nil end
    local itemString = link:match("|H(item:[^|]+)|h")
    if itemString then
        return Normalize(itemString, ITEM_VOLATILE)
    end
    local petString = link:match("|H(battlepet:[^|]+)|h")
    if petString then
        return Normalize(petString, PET_VOLATILE)
    end
    return nil
end

-- Links read from containers before the item data is loaded have an empty name ("[]").
-- Returns the same link with its name once the client knows the item, and asks the client
-- to load it otherwise (GET_ITEM_INFO_RECEIVED then refreshes the window).
local requested = {}
function Items.CompleteLink(link)
    if type(link) ~= "string" or not link:find("|h%[%]|h") then return link end
    local full = select(2, C_Item.GetItemInfo(link))
    if full and not full:find("|h%[%]|h") then return full end
    local itemID = tonumber(link:match("|Hitem:(%d+)"))
    if itemID and not requested[itemID] then
        requested[itemID] = true
        C_Item.RequestLoadItemDataByID(itemID)
    end
    return link
end

-- Display name taken from the hyperlink text.
function Items.NameFromLink(link)
    link = Items.CompleteLink(link)
    return link and link:match("|h%[(.-)%]|h") or "?"
end

local CLASS_QUEST = Enum.ItemClass and Enum.ItemClass.Questitem or 12

-- Binding types that keep an item inside the account / warband: such items can move
-- between your own characters but never be mailed to another player.
local IB = Enum.ItemBind or {}
local ACCOUNT_BINDS = {
    [IB.ToWoWAccount or 7] = true,                -- bound to account (heirloom style)
    [IB.ToBnetAccount or 8] = true,               -- warbound
    [IB.ToBnetAccountUntilEquipped or 9] = true,  -- warbound until equipped
}

-- Tooltip lines meaning the same thing, for items whose data is not cached yet.
local ACCOUNT_BIND_LINES = {}
for _, name in ipairs({ "ITEM_ACCOUNTBOUND", "ITEM_BNETACCOUNTBOUND", "ITEM_ACCOUNTBOUND_UNTIL_EQUIP",
                        "ITEM_BIND_TO_ACCOUNT", "ITEM_BIND_TO_BNETACCOUNT",
                        "ITEM_BIND_TO_ACCOUNT_UNTIL_EQUIP", "ITEM_BIND_TO_BNETACCOUNT_UNTIL_EQUIP" }) do
    local text = _G[name]
    if type(text) == "string" then ACCOUNT_BIND_LINES[text] = true end
end

-- Binding type of an item (nil while its data is not cached).
local function BindType(itemID)
    return itemID and select(14, C_Item.GetItemInfo(itemID))
end

-- True if the item can never be sent to another player because it is bound to the account.
-- bag/slot, when given, allow a tooltip check for items whose data is not cached yet.
function Items.IsAccountBound(itemID, bag, slot)
    local bindType = BindType(itemID)
    if bindType ~= nil then
        return ACCOUNT_BINDS[bindType] == true
    end
    if bag and slot and C_TooltipInfo and C_TooltipInfo.GetBagItem then
        local data = C_TooltipInfo.GetBagItem(bag, slot)
        if data and data.lines then
            for _, line in ipairs(data.lines) do
                if line.leftText and ACCOUNT_BIND_LINES[line.leftText] then return true end
            end
        end
    end
    return false
end

-- Can this container slot hold something we may sell by mail?
-- Soulbound and account/warbound items cannot be mailed to another player.
function Items.IsSellable(info, bag, slot)
    if not info or not info.hyperlink or info.isBound then
        return false
    end
    if info.itemID then
        local classID = select(6, C_Item.GetItemInfoInstant(info.itemID))
        if classID == CLASS_QUEST then return false end
        if Items.IsAccountBound(info.itemID, bag, slot) then return false end
    end
    return true
end
