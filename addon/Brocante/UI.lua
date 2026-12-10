local _, ns = ...

-- Main window: the character's sellable items and listings, with price entry.

local UI = {}
ns.UI = UI

local ROW_HEIGHT = 30
local WIDTH, HEIGHT = 660, 480

local frame, scrollFrame, content, emptyText, footerText
local rows = {}
local FillSuggestedPrice -- defined below
local filter = "all" -- "all" | "listed"

----------------------------------------------------------------------
-- Rows
----------------------------------------------------------------------
local function ShowTooltip(owner, link)
    GameTooltip:SetOwner(owner, "ANCHOR_RIGHT")
    if not pcall(GameTooltip.SetHyperlink, GameTooltip, link) then
        GameTooltip:SetText(ns.Items.NameFromLink(link))
    end
    GameTooltip:Show()
end

local function OnListClick(button)
    local row = button:GetParent()
    local ok, err = ns.Listings.Set(row.item, row.qtyBox:GetText(), row.priceBox:GetText())
    if not ok then ns.Print(err) end
    row.qtyBox:ClearFocus()
    row.priceBox:ClearFocus()
    UI.Refresh()
end

local function OnUnlistClick(button)
    ns.Listings.Remove(button:GetParent().item.key)
    UI.Refresh()
end

-- Pre-fills the price box with the suggestion for the quantity currently typed.
FillSuggestedPrice = function(row)
    local quantity = tonumber(row.qtyBox:GetText()) or row.item.count
    local gold = ns.Pricing.Suggest(row.item, quantity)
    row.priceBox:SetText(gold or "")
end

local function CreateNumberBox(parent, width, maxLetters)
    local box = CreateFrame("EditBox", nil, parent, "InputBoxTemplate")
    box:SetSize(width, 20)
    box:SetAutoFocus(false)
    box:SetNumeric(true)
    box:SetMaxLetters(maxLetters)
    box:SetJustifyH("RIGHT")
    box:SetScript("OnEscapePressed", box.ClearFocus)
    return box
end

local function CreateRow(index)
    local row = CreateFrame("Frame", nil, content)
    row:SetSize(WIDTH - 60, ROW_HEIGHT)
    row:SetPoint("TOPLEFT", 0, -(index - 1) * ROW_HEIGHT)

    row.bg = row:CreateTexture(nil, "BACKGROUND")
    row.bg:SetAllPoints()
    row.bg:SetColorTexture(1, 1, 1, index % 2 == 0 and 0.04 or 0)

    row.iconButton = CreateFrame("Button", nil, row)
    row.iconButton:SetSize(24, 24)
    row.iconButton:SetPoint("LEFT", 4, 0)
    row.icon = row.iconButton:CreateTexture(nil, "ARTWORK")
    row.icon:SetAllPoints()
    row.iconButton:SetScript("OnEnter", function(self) ShowTooltip(self, row.item.link) end)
    row.iconButton:SetScript("OnLeave", GameTooltip_Hide)

    row.name = row:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    row.name:SetPoint("LEFT", row.iconButton, "RIGHT", 6, 5)
    row.name:SetWidth(250)
    row.name:SetJustifyH("LEFT")
    row.name:SetWordWrap(false)

    row.detail = row:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
    row.detail:SetPoint("LEFT", row.iconButton, "RIGHT", 6, -7)
    row.detail:SetWidth(250)
    row.detail:SetJustifyH("LEFT")
    row.detail:SetWordWrap(false)

    row.count = row:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    row.count:SetPoint("LEFT", 290, 0)
    row.count:SetWidth(30)
    row.count:SetJustifyH("RIGHT")

    row.qtyBox = CreateNumberBox(row, 36, 4)
    row.qtyBox:SetPoint("LEFT", 335, 0)

    row.priceBox = CreateNumberBox(row, 70, 7)
    row.priceBox:SetPoint("LEFT", row.qtyBox, "RIGHT", 12, 0)

    row.listButton = CreateFrame("Button", nil, row, "UIPanelButtonTemplate")
    row.listButton:SetSize(70, 22)
    row.listButton:SetPoint("LEFT", row.priceBox, "RIGHT", 6, 0)
    row.listButton:SetScript("OnClick", OnListClick)
    row.priceBox:SetScript("OnEnterPressed", function() OnListClick(row.listButton) end)
    row.qtyBox:SetScript("OnEnterPressed", function() row.priceBox:SetFocus() end)
    row.qtyBox:SetScript("OnTextChanged", function(_, userInput)
        if userInput and row.autoPrice then FillSuggestedPrice(row) end
    end)
    row.priceBox:SetScript("OnTextChanged", function(self, userInput)
        if userInput then row.autoPrice = self:GetText() == "" end
    end)

    row.unlistButton = CreateFrame("Button", nil, row, "UIPanelButtonTemplate")
    row.unlistButton:SetSize(70, 22)
    row.unlistButton:SetPoint("LEFT", row.listButton, "RIGHT", 4, 0)
    row.unlistButton:SetText(ns.L.BTN_UNLIST)
    row.unlistButton:SetScript("OnClick", OnUnlistClick)

    rows[index] = row
    return row
end

local function UpdateRow(row, item)
    local L = ns.L
    local listing = ns.Listings.Get(item.key)
    if not row.item or row.item.key ~= item.key then
        -- Row reused for another item: forget what was typed for the previous one.
        row.priceBox:SetText("")
        row.qtyBox:SetText("")
    end
    row.item = item

    row.icon:SetTexture(item.icon or 134400) -- question mark icon
    item.link = ns.Items.CompleteLink(item.link)
    row.name:SetText(item.link)

    local detail = listing and ns.Listings.StatusText(listing)
        or table.concat(ns.Inventory.Locations(item.key), ", ")
    if listing and listing.status == "active" then
        detail = "|cff40ff40" .. GetMoneyString(listing.price, true) .. "|r  " .. detail
    elseif not listing then
        local reference = ns.Pricing.Describe(item)
        if reference ~= "" then detail = detail .. "  |cffbbbbbb" .. reference .. "|r" end
    end
    row.detail:SetText(detail)

    row.count:SetText(item.count)

    -- Do not overwrite what the player is typing.
    if not row.qtyBox:HasFocus() then
        row.qtyBox:SetText(listing and listing.quantity or item.count)
    end
    if not row.priceBox:HasFocus() then
        if listing then
            row.autoPrice = false
            row.priceBox:SetText(math.floor(listing.price / 10000))
        else
            -- No listing yet: suggest a price, until the player types one.
            if row.priceBox:GetText() == "" then row.autoPrice = true end
            if row.autoPrice then FillSuggestedPrice(row) end
        end
    end

    local locked = ns.Listings.IsLocked(listing)
    local canList = item.count > 0 and not locked
    row.listButton:SetText(listing and L.BTN_UPDATE or L.BTN_LIST)
    row.listButton:SetEnabled(canList)
    row.qtyBox:SetEnabled(canList)
    row.priceBox:SetEnabled(not locked)
    row.unlistButton:SetShown(listing ~= nil and not locked)
    row:Show()
end

----------------------------------------------------------------------
-- Data for the current filter
----------------------------------------------------------------------
local function CurrentItems()
    if filter == "listed" then
        local items = {}
        for _, listing in ipairs(ns.Listings.All()) do
            items[#items + 1] = {
                key = listing.key, link = listing.link, itemID = listing.itemID,
                icon = listing.icon, count = ns.Inventory.Available(listing.key),
            }
        end
        return items
    end
    return ns.Inventory.AllSellable()
end

function UI.Refresh()
    if not frame or not frame:IsShown() then return end
    local items = CurrentItems()
    for i, item in ipairs(items) do
        UpdateRow(rows[i] or CreateRow(i), item)
    end
    for i = #items + 1, #rows do
        rows[i]:Hide()
    end
    content:SetHeight(math.max(1, #items * ROW_HEIGHT))
    emptyText:SetShown(#items == 0)
    footerText:SetText(ns.Inventory.BankScanned() and "" or ns.L.BANK_NOT_SCANNED)
    PanelTemplates_SetTab(frame, filter == "all" and 1 or 2)
    frame.unlistAllButton:SetEnabled(ns.Listings.Count() > 0)
end

----------------------------------------------------------------------
-- Listing a whole bag set or bank tab
----------------------------------------------------------------------
StaticPopupDialogs["BROCANTE_LIST_GROUP"] = {
    text = "%s",
    button1 = YES,
    button2 = NO,
    OnAccept = function(_, data)
        local L = ns.L
        local listed, skipped = ns.Listings.ListMany(data.candidates)
        ns.Print(L.GROUP_LISTED, listed, data.name)
        if skipped > 0 then ns.Print(L.GROUP_SKIPPED, skipped) end
        UI.Refresh()
    end,
    timeout = 0,
    whileDead = true,
    hideOnEscape = true,
    preferredIndex = 3,
}

StaticPopupDialogs["BROCANTE_UNLIST_ALL"] = {
    text = "%s",
    button1 = YES,
    button2 = NO,
    OnAccept = function()
        ns.Print(ns.L.UNLISTED_ALL, ns.Listings.RemoveAll())
        UI.Refresh()
    end,
    timeout = 0,
    whileDead = true,
    hideOnEscape = true,
    preferredIndex = 3,
}

local function ConfirmUnlistAll()
    local count = ns.Listings.Count()
    if count == 0 then
        ns.Print(ns.L.NO_LISTINGS)
        return
    end
    StaticPopup_Show("BROCANTE_UNLIST_ALL", ns.L.CONFIRM_UNLIST_ALL:format(count))
end

local function ConfirmListGroup(group)
    local L = ns.L
    local candidates = ns.Listings.Candidates(ns.Inventory.Read(group.ids))
    if #candidates == 0 then
        ns.Print(L.GROUP_NOTHING, group.name)
        return
    end
    local text = L.CONFIRM_LIST_GROUP:format(#candidates, group.name)
    StaticPopup_Show("BROCANTE_LIST_GROUP", text, nil, { candidates = candidates, name = group.name })
end

function UI.ShowGroupMenu(owner)
    local L = ns.L
    MenuUtil.CreateContextMenu(owner, function(_, root)
        if not ns.Inventory.IsBankOpen() then
            root:CreateTitle(L.MENU_OPEN_BANK)
            return
        end
        local section
        for _, group in ipairs(ns.Inventory.Groups()) do
            if group.section ~= section then
                root:CreateTitle(group.section)
            end
            section = group.section
            root:CreateButton(group.name, function() ConfirmListGroup(group) end)
        end
    end)
end

----------------------------------------------------------------------
-- Window
----------------------------------------------------------------------
local function CreateWindow()
    local L = ns.L
    frame = CreateFrame("Frame", "BrocanteFrame", UIParent, "BasicFrameTemplateWithInset")
    frame:SetSize(WIDTH, HEIGHT)
    frame:SetPoint("CENTER")
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    frame:SetClampedToScreen(true)
    frame:SetScript("OnShow", UI.Refresh)
    tinsert(UISpecialFrames, "BrocanteFrame") -- close with Escape

    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    title:SetPoint("TOP", 0, -5)
    title:SetText(L.WINDOW_TITLE .. " - " .. ns.charKey)

    -- Tabs along the top of the list; classic bottom tabs if the top-tab template is missing.
    local ok = C_XMLUtil and C_XMLUtil.GetTemplateInfo
        and C_XMLUtil.GetTemplateInfo("PanelTopTabButtonTemplate") ~= nil
    local template = ok and "PanelTopTabButtonTemplate" or "PanelTabButtonTemplate"
    local firstTab = CreateFrame("Button", "BrocanteFrameTab1", frame, template)
    local secondTab = CreateFrame("Button", "BrocanteFrameTab2", frame, template)
    frame.Tabs = { firstTab, secondTab }
    for i, tab in ipairs(frame.Tabs) do
        tab:SetID(i)
        tab:SetText(i == 1 and L.FILTER_ALL or L.FILTER_LISTED)
        PanelTemplates_TabResize(tab, 15)
        tab:SetScript("OnClick", function(self)
            filter = self:GetID() == 1 and "all" or "listed"
            UI.Refresh()
        end)
    end
    if ok then
        firstTab:SetPoint("BOTTOMLEFT", frame, "TOPLEFT", 14, -56)
    else
        firstTab:SetPoint("TOPLEFT", frame, "BOTTOMLEFT", 12, 2)
    end
    secondTab:SetPoint("LEFT", firstTab, "RIGHT", 2, 0)
    PanelTemplates_SetNumTabs(frame, 2)

    frame.unlistAllButton = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    frame.unlistAllButton:SetSize(110, 22)
    frame.unlistAllButton:SetPoint("BOTTOMRIGHT", -14, 8)
    frame.unlistAllButton:SetText(L.BTN_UNLIST_ALL)
    frame.unlistAllButton:SetScript("OnClick", ConfirmUnlistAll)

    local headers = {
        { L.COL_ITEM, 34 }, { L.COL_OWNED, 288 }, { L.COL_QTY, 335 }, { L.COL_PRICE, 383 },
    }
    for _, h in ipairs(headers) do
        local fs = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
        fs:SetPoint("TOPLEFT", 14 + h[2], -62)
        fs:SetText(h[1])
    end

    scrollFrame = CreateFrame("ScrollFrame", nil, frame, "UIPanelScrollFrameTemplate")
    scrollFrame:SetPoint("TOPLEFT", 14, -78)
    scrollFrame:SetPoint("BOTTOMRIGHT", -34, 34)

    content = CreateFrame("Frame", nil, scrollFrame)
    content:SetSize(WIDTH - 60, 1)
    scrollFrame:SetScrollChild(content)

    emptyText = frame:CreateFontString(nil, "OVERLAY", "GameFontDisable")
    emptyText:SetPoint("CENTER", scrollFrame)
    emptyText:SetText(L.EMPTY_LIST)

    footerText = frame:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
    footerText:SetPoint("BOTTOMLEFT", 16, 14)

    -- A new frame is shown by default: start hidden so that the first toggle opens it.
    frame:Hide()
end

function UI.Toggle()
    if not frame then CreateWindow() end
    frame:SetShown(not frame:IsShown())
end
