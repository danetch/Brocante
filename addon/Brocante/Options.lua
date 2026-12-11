local _, ns = ...

-- Options panel: Esc > Options > AddOns > Brocante (or /broc options).
-- Values live in BrocanteDB.settings; defaults in ns.DEFAULTS (Core.lua).

local Options = {}
ns.Options = Options

local category

local function Number(key, name, tooltip, min, max, step, format)
    local setting = Settings.RegisterAddOnSetting(category, "BROCANTE_" .. key, key, ns.db.settings,
        Settings.VarType.Number, name, ns.DEFAULTS[key])
    local options = Settings.CreateSliderOptions(min, max, step)
    options:SetLabelFormatter(MinimalSliderWithSteppersMixin.Label.Right, format)
    Settings.CreateSlider(category, setting, options, tooltip)
    return setting
end

local function Boolean(key, name, tooltip)
    local setting = Settings.RegisterAddOnSetting(category, "BROCANTE_" .. key, key, ns.db.settings,
        Settings.VarType.Boolean, name, ns.DEFAULTS[key])
    Settings.CreateCheckbox(category, setting, tooltip)
    return setting
end

local function Choice(key, name, tooltip, choices)
    local setting = Settings.RegisterAddOnSetting(category, "BROCANTE_" .. key, key, ns.db.settings,
        Settings.VarType.String, name, ns.DEFAULTS[key])
    local function GetOptions()
        local container = Settings.CreateControlTextContainer()
        for _, choice in ipairs(choices) do container:Add(choice[1], choice[2], choice[3]) end
        return container:GetData()
    end
    Settings.CreateDropdown(category, setting, GetOptions, tooltip)
    return setting
end

local function Header(text)
    local layout = SettingsPanel:GetLayout(category)
    layout:AddInitializer(CreateSettingsListSectionHeaderInitializer(text))
end

function Options.Register()
    if category or not (Settings and Settings.RegisterVerticalLayoutCategory) then return end
    local L = ns.L
    category = Settings.RegisterVerticalLayoutCategory("Brocante")

    Header(L.OPT_PRICES)
    Choice("priceRule", L.OPT_PRICE_RULE, L.OPT_PRICE_RULE_TIP, {
        { "max", L.OPT_RULE_MAX, L.OPT_RULE_MAX_TIP },
        { "ah", L.OPT_RULE_AH, L.OPT_RULE_AH_TIP },
        { "vendor", L.OPT_RULE_VENDOR, L.OPT_RULE_VENDOR_TIP },
    })
    Number("vendorMultiplier", L.OPT_VENDOR_MULT, L.OPT_VENDOR_MULT_TIP, 1, 20, 0.5,
        function(v) return ("x%s"):format(v) end)
    Number("ahRatio", L.OPT_AH_RATIO, L.OPT_AH_RATIO_TIP, 10, 100, 5,
        function(v) return ("%d %%"):format(v) end)
    Number("ahMaxAge", L.OPT_AH_AGE, L.OPT_AH_AGE_TIP, 1, 21, 1,
        function(v) return L.OPT_DAYS:format(v) end)

    Header(L.OPT_AUTO)
    Boolean("autoList", L.OPT_AUTO_LIST, L.OPT_AUTO_LIST_TIP)
    Number("autoListThreshold", L.OPT_AUTO_THRESHOLD, L.OPT_AUTO_THRESHOLD_TIP, 1, 10, 1,
        function(v) return ("%d"):format(v) end)

    Header(L.OPT_ORDERS)
    Choice("orderAlert", L.OPT_ALERT, L.OPT_ALERT_TIP, {
        { "screen", L.OPT_ALERT_SCREEN },
        { "chat", L.OPT_ALERT_CHAT },
    })

    Settings.RegisterAddOnCategory(category)

    -- Prices shown in the window depend on these options.
    for key in pairs(ns.DEFAULTS) do
        Settings.SetOnValueChangedCallback("BROCANTE_" .. key, function() if ns.UI then ns.UI.Refresh() end end)
    end
end

function Options.Open()
    if category then Settings.OpenToCategory(category:GetID()) end
end
