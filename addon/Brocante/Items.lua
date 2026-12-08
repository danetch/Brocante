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

-- Display name taken from the hyperlink text, so it works even if the item is not cached yet.
function Items.NameFromLink(link)
    return link and link:match("|h%[(.-)%]|h") or "?"
end

local CLASS_QUEST = Enum.ItemClass and Enum.ItemClass.Questitem or 12

-- Can this container slot hold something we may sell by mail?
-- Bound items (soulbound or warbound) cannot be mailed to another player.
function Items.IsSellable(info)
    if not info or not info.hyperlink or info.isBound then
        return false
    end
    if info.itemID then
        local classID = select(6, C_Item.GetItemInfoInstant(info.itemID))
        if classID == CLASS_QUEST then return false end
    end
    return true
end
