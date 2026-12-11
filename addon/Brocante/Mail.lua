local _, ns = ...

-- Mailbox integration.
--
-- Seller side: a panel next to the mailbox lists the orders to send. "Prepare" fills the
-- Blizzard send-mail form (recipient, subject, attachments, cash-on-delivery amount);
-- the player checks it and presses Send himself.
-- Buyer side: incoming cash-on-delivery mails tagged "[Broc] #<id>" are checked against the
-- order (sender, item, quantity, amount) and a banner on the open mail says whether they match.
-- Both sides: sending, paying, payment received and returned mails are written to the journal.

local Mail = {}
ns.Mail = Mail

local MAX_ATTACHMENTS = ATTACHMENTS_MAX_SEND or 12
local MAX_RECEIVE = ATTACHMENTS_MAX_RECEIVE or 16

----------------------------------------------------------------------
-- Finding the ordered items in the bags (attachments can only come from bags)
----------------------------------------------------------------------
-- Unlocked stacks of an item in the given containers (bags by default).
local function StacksInBags(key, containerIDs)
    local stacks = {}
    for _, bag in ipairs(containerIDs or ns.Inventory.BAG_IDS) do
        for slot = 1, C_Container.GetContainerNumSlots(bag) or 0 do
            local info = C_Container.GetContainerItemInfo(bag, slot)
            if info and not info.isLocked and ns.Items.IsSellable(info, bag, slot)
                and ns.Items.KeyFromLink(info.hyperlink) == key then
                stacks[#stacks + 1] = { bag = bag, slot = slot, count = info.stackCount or 1 }
            end
        end
    end
    return stacks
end

local function CountInBags(key)
    local total = 0
    for _, s in ipairs(StacksInBags(key)) do total = total + s.count end
    return total
end

Mail.StacksIn = StacksInBags
Mail.CountInBags = CountInBags

----------------------------------------------------------------------
-- Preparing the cash-on-delivery mail
----------------------------------------------------------------------
local preparing = false

local function FinishPreparation(order)
    preparing = false
    -- The cash-on-delivery option is only available once something is attached.
    if SendMailCODButton and not SendMailCODButton:GetChecked() then
        SendMailCODButton:Click()
    end
    if MoneyInputFrame_SetCopper and SendMailMoney then
        MoneyInputFrame_SetCopper(SendMailMoney, order.price)
    end
    if SendMailFrame_Update then SendMailFrame_Update() end
    ns.Print(ns.L.ORDER_READY, order.id, GetMoneyString(order.price, true))
end

function Mail.Prepare(order)
    local L = ns.L
    if preparing then return end
    if InCombatLockdown() then
        ns.Print(L.ORDER_IN_COMBAT)
        return
    end
    if not (SendMailNameEditBox and SendMailSubjectEditBox and ClickSendMailItemButton) then
        ns.Print(L.ORDER_UI_MISSING)
        return
    end
    local inBags = CountInBags(order.key)
    if inBags < order.quantity then
        ns.Print(L.ORDER_NOT_IN_BAGS, order.link, order.quantity, inBags)
        return
    end

    -- Switch to the "Send mail" tab and start from an empty form.
    if MailFrameTab_OnClick then MailFrameTab_OnClick(nil, 2) end
    ClearCursor()
    if SendMailFrame_Reset then SendMailFrame_Reset() end
    SendMailNameEditBox:SetText(order.buyer)
    SendMailSubjectEditBox:SetText(ns.Orders.SubjectFor(order))

    -- Attach stacks one at a time: items stay locked for a moment after each move.
    preparing = true
    local remaining, index = order.quantity, 1
    local function Step()
        if remaining <= 0 then
            FinishPreparation(order)
            return
        end
        local stack = StacksInBags(order.key)[1]
        if not stack or index > MAX_ATTACHMENTS then
            preparing = false
            ns.Print(L.ORDER_ATTACH_FAILED, order.id)
            return
        end
        local take = math.min(stack.count, remaining)
        ClearCursor()
        if take < stack.count then
            C_Container.SplitContainerItem(stack.bag, stack.slot, take)
        else
            C_Container.PickupContainerItem(stack.bag, stack.slot)
        end
        ClickSendMailItemButton(index)
        remaining = remaining - take
        index = index + 1
        C_Timer.After(0.3, Step)
    end
    Step()
end

-- The send itself is done by the player with Blizzard's button: we only look at what was sent.
local lastSubject
if SendMail then
    hooksecurefunc("SendMail", function(_, subject) lastSubject = subject end)
end

ns.RegisterEvent("MAIL_SEND_SUCCESS", function()
    local order = ns.Orders.FromSubject(lastSubject)
    lastSubject = nil
    if order and ns.Orders.IsSeller(order) and not ns.Orders.State(order.id) then
        ns.Orders.SetState(order, "sent")
        ns.Listings.MarkShipped(order)
        ns.Print(ns.L.ORDER_SENT, order.id, order.buyer)
        Mail.RefreshPanel()
    end
end)

ns.RegisterEvent("MAIL_FAILED", function() lastSubject = nil end)

----------------------------------------------------------------------
-- Panel of orders to send, next to the mailbox
----------------------------------------------------------------------
local panel
local panelRows = {}
local ROW_HEIGHT = 36

local function CreatePanel()
    local L = ns.L
    panel = CreateFrame("Frame", "BrocanteMailPanel", MailFrame, "BasicFrameTemplateWithInset")
    panel:SetSize(330, 100)
    panel:SetPoint("TOPLEFT", MailFrame, "TOPRIGHT", 4, 0)
    panel.title = panel:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    panel.title:SetPoint("TOP", 0, -5)
    panel.title:SetText(L.MAIL_PANEL_TITLE)
end

local function CreatePanelRow(i)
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
    row.button:SetText(ns.L.BTN_PREPARE)
    row.button:SetScript("OnClick", function() Mail.Prepare(row.order) end)
    panelRows[i] = row
    return row
end

function Mail.RefreshPanel()
    if not MailFrame or not MailFrame:IsShown() then return end
    local orders = ns.Orders.ToSend()
    if #orders == 0 then
        if panel then panel:Hide() end
        return
    end
    if not panel then CreatePanel() end
    for i, order in ipairs(orders) do
        local row = panelRows[i] or CreatePanelRow(i)
        row.order = order
        row.item:SetText(("%s x%d"):format(order.link, order.quantity))
        local test = order.test and (" |cffaaaaaa(" .. ns.L.TEST .. ")|r") or ""
        row.detail:SetText((ns.L.ORDER_TO .. " · %s%s%s"):format(order.buyer, GetMoneyString(order.price, true),
            ns.Orders.BuyerReputation(order), test))
        row:Show()
    end
    for i = #orders + 1, #panelRows do panelRows[i]:Hide() end
    panel:SetHeight(40 + #orders * ROW_HEIGHT)
    panel:Show()
end

ns.RegisterEvent("MAIL_SHOW", function()
    C_Timer.After(0, Mail.RefreshPanel)
end)

ns.RegisterEvent("MAIL_CLOSED", function()
    preparing = false
    if panel then panel:Hide() end
end)

----------------------------------------------------------------------
-- Inbox: checking incoming cash-on-delivery mails, payments and returns
----------------------------------------------------------------------

-- Checks an inbox mail against the order it refers to.
-- Returns true, or false and a list of localized reasons.
function Mail.Verify(index, order)
    local L = ns.L
    local _, _, sender, _, _, codAmount = GetInboxHeaderInfo(index)
    local reasons = {}
    if not ns.Orders.SameCharacter(sender, order.seller) then
        reasons[#reasons + 1] = L.MISMATCH_SENDER:format(sender or "?", order.seller)
    end
    if (codAmount or 0) ~= order.price then
        reasons[#reasons + 1] = L.MISMATCH_AMOUNT:format(GetMoneyString(codAmount or 0, true),
            GetMoneyString(order.price, true))
    end
    local count, others = 0, 0
    for a = 1, MAX_RECEIVE do
        local link = GetInboxItemLink(index, a)
        if link then
            local itemCount = select(4, GetInboxItem(index, a)) or 1
            if ns.Items.KeyFromLink(link) == order.key then
                count = count + itemCount
            else
                others = others + 1
            end
        end
    end
    if count ~= order.quantity then
        reasons[#reasons + 1] = L.MISMATCH_ITEM:format(count, order.quantity, order.link)
    end
    if others > 0 then
        reasons[#reasons + 1] = L.MISMATCH_OTHER:format(others)
    end
    return #reasons == 0, reasons
end

local warned = {} -- orders already reported this session

local function ScanInbox()
    local L = ns.L
    for i = 1, GetInboxNumItems() do
        local _, _, _, subject, money, codAmount, _, hasItem, _, wasReturned = GetInboxHeaderInfo(i)
        local order = ns.Orders.FromSubject(subject)
        if order then
            local state = ns.Orders.State(order.id)
            local status = state and state.status
            if ns.Orders.IsBuyer(order) and (codAmount or 0) > 0 and not wasReturned then
                if not warned[order.id] then
                    warned[order.id] = true
                    local ok, reasons = Mail.Verify(i, order)
                    if ok then
                        ns.Print(L.INCOMING_OK, order.id, order.link)
                    else
                        ns.Print(L.INCOMING_MISMATCH, order.id)
                        for _, r in ipairs(reasons) do ns.Print("  - " .. r) end
                        ns.Orders.SetState(order, "mismatch", { reasons = table.concat(reasons, " | ") })
                    end
                end
            elseif ns.Orders.IsSeller(order) and wasReturned and hasItem then
                if status ~= "returned" then
                    ns.Orders.SetState(order, "returned")
                    ns.Listings.MarkReturned(order)
                    ns.Print(L.ORDER_RETURNED, order.id, order.link)
                end
            elseif ns.Orders.IsSeller(order) and (money or 0) > 0 then
                if status ~= "payment_received" then
                    ns.Orders.SetState(order, "payment_received", { amount = money })
                    ns.Listings.MarkSold(order, money)
                    ns.Print(L.PAYMENT_RECEIVED, order.id, GetMoneyString(money, true), order.buyer)
                end
            end
        end
    end
end

local scanPending = false
ns.RegisterEvent("MAIL_INBOX_UPDATE", function()
    if scanPending then return end
    scanPending = true
    C_Timer.After(0.3, function()
        scanPending = false
        ScanInbox()
    end)
end)

-- Paying: taking the item of a cash-on-delivery mail pays it (after the game's own confirmation).
local function OnTake(index)
    local _, _, _, subject, _, codAmount = GetInboxHeaderInfo(index)
    local order = ns.Orders.FromSubject(subject)
    if order and ns.Orders.IsBuyer(order) and (codAmount or 0) > 0 then
        local state = ns.Orders.State(order.id)
        if not state or state.status ~= "paid" then
            ns.Orders.SetState(order, "paid", { amount = codAmount })
            ns.Print(ns.L.ORDER_PAID, order.id, GetMoneyString(codAmount, true))
        end
    end
end
if TakeInboxItem then hooksecurefunc("TakeInboxItem", OnTake) end
if AutoLootMailItem then hooksecurefunc("AutoLootMailItem", OnTake) end

----------------------------------------------------------------------
-- Banner on the open mail
----------------------------------------------------------------------
local banner

local function UpdateBanner()
    local index = InboxFrame and InboxFrame.openMailID
    local subject = index and select(4, GetInboxHeaderInfo(index))
    local codAmount = index and select(6, GetInboxHeaderInfo(index))
    local order = ns.Orders.FromSubject(subject)
    if not order or not ns.Orders.IsBuyer(order) or (codAmount or 0) == 0 then
        if banner then banner:Hide() end
        return
    end
    if not banner then
        banner = CreateFrame("Frame", nil, OpenMailFrame, "BackdropTemplate")
        banner:SetSize(330, 60)
        banner:SetPoint("TOPLEFT", OpenMailFrame, "TOPRIGHT", 4, 0)
        banner:SetBackdrop({
            bgFile = "Interface\\Buttons\\WHITE8x8",
            edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border", edgeSize = 12,
            insets = { left = 3, right = 3, top = 3, bottom = 3 },
        })
        banner.text = banner:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
        banner.text:SetPoint("TOPLEFT", 10, -10)
        banner.text:SetPoint("BOTTOMRIGHT", -10, 10)
        banner.text:SetJustifyH("LEFT")
        banner.text:SetJustifyV("TOP")
    end
    local L = ns.L
    local ok, reasons = Mail.Verify(index, order)
    if ok then
        banner:SetBackdropColor(0, 0.35, 0, 0.9)
        banner.text:SetText(L.BANNER_OK:format(order.id, order.link, order.quantity,
            GetMoneyString(order.price, true)))
    else
        banner:SetBackdropColor(0.5, 0, 0, 0.95)
        banner.text:SetText(L.BANNER_MISMATCH:format(order.id) .. "\n" .. table.concat(reasons, "\n"))
    end
    banner:SetHeight(math.max(60, banner.text:GetStringHeight() + 24))
    banner:Show()
end

if OpenMail_Update then
    hooksecurefunc("OpenMail_Update", UpdateBanner)
end
