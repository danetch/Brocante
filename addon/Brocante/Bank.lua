local _, ns = ...

-- Bank integration: a panel next to the bank lists the orders to send and takes the
-- ordered items out of the bank and warband bank into the bags, ready to be mailed.

local Bank = {}
ns.Bank = Bank

local busy = false

-- First empty slot in the regular bags (the reagent bag only accepts reagents).
local function FreeBagSlot()
    local reagentBag = Enum.BagIndex and Enum.BagIndex.ReagentBag or 5
    for _, bag in ipairs(ns.Inventory.BAG_IDS) do
        if bag ~= reagentBag then
            for slot = 1, C_Container.GetContainerNumSlots(bag) or 0 do
                if not C_Container.GetContainerItemInfo(bag, slot) then
                    return bag, slot
                end
            end
        end
    end
    return nil
end

local function BankContainers()
    local ids = {}
    for _, id in ipairs(ns.Inventory.BANK_IDS) do ids[#ids + 1] = id end
    for _, id in ipairs(ns.Inventory.WARBAND_IDS) do ids[#ids + 1] = id end
    return ids
end

local function CountInBank(key)
    local total = 0
    for _, s in ipairs(ns.Mail.StacksIn(key, BankContainers())) do total = total + s.count end
    return total
end

-- Items of this key in the bags, locked ones included (a stack just moved stays locked
-- for a moment: not counting it would take too many out of the bank).
local function CountInBags(key)
    local total = 0
    for _, bag in ipairs(ns.Inventory.BAG_IDS) do
        for slot = 1, C_Container.GetContainerNumSlots(bag) or 0 do
            local info = C_Container.GetContainerItemInfo(bag, slot)
            if info and info.hyperlink and ns.Items.KeyFromLink(info.hyperlink) == key then
                total = total + (info.stackCount or 1)
            end
        end
    end
    return total
end

-- How many more items of the order must come out of the bank.
local function Missing(order)
    return math.max(0, order.quantity - CountInBags(order.key))
end

-- Stacks of this key in the bank that are locked: a move is still in progress.
local function LockedInBank(key)
    for _, bag in ipairs(BankContainers()) do
        for slot = 1, C_Container.GetContainerNumSlots(bag) or 0 do
            local info = C_Container.GetContainerItemInfo(bag, slot)
            if info and info.isLocked and info.hyperlink and ns.Items.KeyFromLink(info.hyperlink) == key then
                return true
            end
        end
    end
    return false
end

local POLL = 0.2       -- seconds between checks
local MAX_WAIT = 25    -- checks before giving up (5 seconds)

-- Moves the missing quantity of an order from the bank to the bags, one stack at a time.
-- Moves are confirmed by the server asynchronously (the warband bank can take a while):
-- after each move we wait until the bags actually hold the items before going on.
-- Calls done(ok) at the end.
local function Withdraw(order, done)
    local L = ns.L
    local waits = 0

    local Step

    local function WaitForMove(expected)
        if CountInBags(order.key) >= expected or waits >= MAX_WAIT then
            waits = 0
            Step()
            return
        end
        waits = waits + 1
        C_Timer.After(POLL, function() WaitForMove(expected) end)
    end

    Step = function()
        local need = Missing(order)
        if need <= 0 then
            done(true)
            return
        end
        local stack = ns.Mail.StacksIn(order.key, BankContainers())[1]
        if not stack then
            -- Locked stacks are still moving: try again shortly before giving up.
            if waits < MAX_WAIT and LockedInBank(order.key) then
                waits = waits + 1
                C_Timer.After(POLL, Step)
                return
            end
            ns.Print(L.BANK_NOT_FOUND, order.link, need)
            done(false)
            return
        end
        local bag, slot = FreeBagSlot()
        if not bag then
            ns.Print(L.BANK_BAGS_FULL)
            done(false)
            return
        end
        local take = math.min(stack.count, need)
        local expected = CountInBags(order.key) + take
        ClearCursor()
        if take < stack.count then
            C_Container.SplitContainerItem(stack.bag, stack.slot, take)
        else
            C_Container.PickupContainerItem(stack.bag, stack.slot)
        end
        C_Container.PickupContainerItem(bag, slot)
        ClearCursor()
        waits = 0
        C_Timer.After(POLL, function() WaitForMove(expected) end)
    end

    Step()
end

-- Withdraws several orders one after the other.
function Bank.WithdrawAll(orders)
    if busy then return end
    if InCombatLockdown() then
        ns.Print(ns.L.ORDER_IN_COMBAT)
        return
    end
    local queue = {}
    for _, order in ipairs(orders) do
        if Missing(order) > 0 then queue[#queue + 1] = order end
    end
    if #queue == 0 then
        ns.Print(ns.L.BANK_NOTHING_TO_TAKE)
        return
    end
    busy = true
    local i = 0
    local function Next(ok)
        i = i + 1
        if ok == false or i > #queue then
            busy = false
            if ok ~= false then ns.Print(ns.L.BANK_DONE) end
            Bank.RefreshPanel()
            return
        end
        Withdraw(queue[i], Next)
    end
    Next()
end

----------------------------------------------------------------------
-- Panel
----------------------------------------------------------------------
local panel
local rows = {}
local ROW_HEIGHT = 36

local function CreatePanel()
    local L = ns.L
    local anchor = BankFrame or UIParent
    panel = CreateFrame("Frame", "BrocanteBankPanel", anchor, "BasicFrameTemplateWithInset")
    panel:SetSize(330, 100)
    if anchor == UIParent then
        panel:SetPoint("LEFT", UIParent, "CENTER", 200, 0)
    else
        -- Leave room for the bank tab icons along the right edge of the bank frame.
        panel:SetPoint("TOPLEFT", anchor, "TOPRIGHT", 48, 0)
    end
    panel.title = panel:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    panel.title:SetPoint("TOP", 0, -5)
    panel.title:SetText(L.BANK_PANEL_TITLE)

    panel.allButton = CreateFrame("Button", nil, panel, "UIPanelButtonTemplate")
    panel.allButton:SetSize(140, 22)
    panel.allButton:SetPoint("BOTTOM", 0, 10)
    panel.allButton:SetText(L.BTN_TAKE_ALL)
    panel.allButton:SetScript("OnClick", function() Bank.WithdrawAll(ns.Orders.ToSend()) end)
end

local function CreateRow(i)
    local row = CreateFrame("Frame", nil, panel)
    row:SetSize(306, ROW_HEIGHT)
    row:SetPoint("TOPLEFT", 12, -28 - (i - 1) * ROW_HEIGHT)
    row.item = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    row.item:SetPoint("TOPLEFT", 0, -4)
    row.item:SetWidth(215)
    row.item:SetJustifyH("LEFT")
    row.item:SetWordWrap(false)
    row.detail = row:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
    row.detail:SetPoint("TOPLEFT", 0, -19)
    row.detail:SetWidth(215)
    row.detail:SetJustifyH("LEFT")
    row.detail:SetWordWrap(false)
    row.button = CreateFrame("Button", nil, row, "UIPanelButtonTemplate")
    row.button:SetSize(85, 22)
    row.button:SetPoint("RIGHT", 0, 0)
    row.button:SetText(ns.L.BTN_TAKE)
    row.button:SetScript("OnClick", function() Bank.WithdrawAll({ row.order }) end)
    rows[i] = row
    return row
end

function Bank.RefreshPanel()
    if not ns.Inventory.IsBankOpen() then
        if panel then panel:Hide() end
        return
    end
    local orders = ns.Orders.ToSend()
    if #orders == 0 then
        if panel then panel:Hide() end
        return
    end
    if not panel then CreatePanel() end
    local L = ns.L
    local anyMissing = false
    for i, order in ipairs(orders) do
        local row = rows[i] or CreateRow(i)
        row.order = order
        row.item:SetText(("%s x%d"):format(order.link, order.quantity))
        local inBags = CountInBags(order.key)
        local missing = Missing(order)
        local status
        if missing == 0 then
            status = "|cff40ff40" .. L.BANK_READY .. "|r"
        elseif CountInBank(order.key) >= missing then
            status = L.BANK_IN_BAGS:format(inBags, order.quantity)
            anyMissing = true
        else
            status = "|cffff4040" .. L.BANK_IN_BAGS:format(inBags, order.quantity) .. " · " .. L.BANK_SHORT .. "|r"
            anyMissing = true
        end
        row.detail:SetText((L.ORDER_TO .. " · %s"):format(order.buyer, status))
        row.button:SetEnabled(missing > 0 and not busy)
        row:Show()
    end
    for i = #orders + 1, #rows do rows[i]:Hide() end
    panel.allButton:SetEnabled(anyMissing and not busy)
    panel:SetHeight(72 + #orders * ROW_HEIGHT)
    panel:Show()
end

-- "List this tab" button, left of the bank's "Deposit all" button.
-- It lists the tab the player is looking at (bank tab IDs are container IDs).
local listButton

local function SelectedTab()
    local bankPanel = BankPanel
    if not bankPanel or not bankPanel.GetSelectedTabID then return nil end
    local tabID = bankPanel:GetSelectedTabID()
    local data = tabID and bankPanel.GetTabData and bankPanel:GetTabData(tabID)
    if not data then return nil end -- no tab selected, or the "buy a tab" tab
    return { ids = { tabID }, name = data.name ~= "" and data.name or ns.L.LOCATION_BANK }
end

local function UpdateListButton()
    if listButton then listButton:SetEnabled(SelectedTab() ~= nil) end
end

local function EnsureListButton()
    if listButton or not BankPanel then return end
    listButton = CreateFrame("Button", nil, BankPanel, "UIPanelButtonTemplate")
    listButton:SetText(ns.L.BTN_LIST_THIS_TAB)
    listButton:SetSize(listButton:GetFontString():GetStringWidth() + 32, 24)
    local deposit = BankPanel.AutoDepositFrame and BankPanel.AutoDepositFrame.DepositButton
    if deposit then
        listButton:SetPoint("RIGHT", deposit, "LEFT", -8, 0)
    else
        listButton:SetPoint("BOTTOMLEFT", BankPanel, "BOTTOMLEFT", 16, 12)
    end
    listButton:SetScript("OnClick", function()
        local tab = SelectedTab()
        if tab then ns.UI.ConfirmListGroup(tab) end
    end)
    if BankPanel.SelectTab then hooksecurefunc(BankPanel, "SelectTab", UpdateListButton) end
end

ns.RegisterEvent("BANKFRAME_OPENED", function()
    EnsureListButton()
    UpdateListButton()
    C_Timer.After(0.5, Bank.RefreshPanel)
end)

ns.RegisterEvent("BANKFRAME_CLOSED", function()
    busy = false
    if panel then panel:Hide() end
end)

local refreshPending = false
ns.RegisterEvent("BAG_UPDATE_DELAYED", function()
    if not panel or not panel:IsShown() or refreshPending then return end
    refreshPending = true
    C_Timer.After(0.3, function()
        refreshPending = false
        Bank.RefreshPanel()
    end)
end)
