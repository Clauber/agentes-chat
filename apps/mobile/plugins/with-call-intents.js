const { withEntitlementsPlist, withInfoPlist } = require("expo/config-plugins");
const { withAppExtension } = require("./app-extension");
const { isOn } = require("./with-system-calls");
const words = require("../assets/locales/en.json");

/**
 * "Call Iris on agentes", said to Siri (ADR 0356): an Intents extension built from apps/mobile/call-intents, which finds
 * who that is among the names the app leaves in the app group (modules/system-calls/ios/CallNames.swift). In every build
 * whose calls are the iPhone's own, which is what its answer needs. A car lists the app only with it: CarPlay takes a
 * calling app that answers for this intent, and no other.
 */
const EXTENSION = {
  target: "CallIntents",
  group: "Call Intents",
  sources: [
    "../call-intents/CallIntents.swift",
    "../modules/system-calls/ios/CallNames.swift",
    "../modules/system-calls/ios/CallTargets.swift",
  ],
  extension: {
    NSExtensionPointIdentifier: "com.apple.intents-service",
    NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).CallIntents",
    // None of them waits for the phone to be unlocked: it is in a pocket.
    NSExtensionAttributes: { IntentsSupported: ["INStartCallIntent"], IntentsRestrictedWhileLocked: [] },
  },
};

/** Why Siri is asked for, and another name the app answers to: what a person says of "agentes.chat". */
const withSiri = (plist) => ({
  ...plist,
  NSSiriUsageDescription: words.ios.NSSiriUsageDescription,
  INAlternativeAppNames: [{ INAlternativeAppName: "agentes chat" }],
});

module.exports = function withCallIntents(config) {
  if (!isOn()) return config;
  const withPlist = withInfoPlist(config, (cfg) => {
    cfg.modResults = withSiri(cfg.modResults);
    return cfg;
  });
  const withRight = withEntitlementsPlist(withPlist, (cfg) => {
    cfg.modResults["com.apple.developer.siri"] = true;
    return cfg;
  });
  return withAppExtension(withRight, EXTENSION);
};

module.exports.EXTENSION = EXTENSION;
