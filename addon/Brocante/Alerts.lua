local _, ns = ...

-- Order notifications.
--
-- New orders reach the addon through Brocante_Data, which the game only reads at login and
-- on /reload. A few seconds after entering the world, the player is told:
--   seller: orders to send (with where the items are);
--   buyer:  orders in the mail, to collect and pay at a mailbox.
-- By default in the middle of the screen with a sound, otherwise in the chat only (options).

local Alerts = {}
ns.Alerts = Alerts

local function Announce(text)
    ns.Print(text)
    if ns.Setting("orderAlert") == "screen" and RaidNotice_AddMessage and RaidWarningFrame then
        RaidNotice_AddMessage(RaidWarningFrame, "|cffd9a441Brocante|r - " .. text, ChatTypeInfo["RAID_WARNING"])
    end
end

-- Orders this character must collect at the mailbox (sent by the seller, not paid yet).
function Alerts.ToCollect()
    local list = {}
    for _, order in ipairs(ns.Orders.All()) do
        local state = ns.Orders.State(order.id)
        if ns.Orders.IsBuyer(order) and order.status == "sent" and not (state and state.status == "paid") then
            list[#list + 1] = order
        end
    end
    return list
end

function Alerts.OnLogin()
    local L = ns.L
    local toSend = ns.Orders.ToSend()
    local toCollect = Alerts.ToCollect()
    if #toSend == 0 and #toCollect == 0 then return end

    if #toSend > 0 then
        Announce(L.ALERT_TO_SEND:format(#toSend))
        for _, order in ipairs(toSend) do
            ns.Print(("  %s x%d - %s"):format(order.link, order.quantity, L.ORDER_TO:format(order.buyer)))
        end
    end
    if #toCollect > 0 then
        Announce(L.ALERT_TO_COLLECT:format(#toCollect))
    end
    if ns.Setting("orderAlert") == "screen" and SOUNDKIT and SOUNDKIT.RAID_WARNING then
        PlaySound(SOUNDKIT.RAID_WARNING)
    end
end
