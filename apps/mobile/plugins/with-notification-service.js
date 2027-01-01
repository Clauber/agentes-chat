const { withEntitlementsPlist, withInfoPlist } = require("expo/config-plugins");
const { APP_GROUPS, appGroupOf, bundleOf, withAppExtension } = require("./app-extension");

/**
 * The sender's face on an iPhone push (ADR 0071, addendum of 2026-12-10): a notification service extension that turns
 * a push from someone into their message, a communication notification with their face in place of the app's icon.
 * Its source lives in apps/mobile/notification-service; its target is made by ./app-extension.js.
 *
 * The extension reads the faces the app saves (modules/push-faces) from the app group the app and its extensions share
 * (`group.<bundle id>`, the Live Activity's too): both name it in their Info.plist (`AgentesAppGroup`). The app gets
 * the Communication Notifications entitlement and declares the intent it presents (`INSendMessageIntent`, which
 * plugins/with-share-suggestions.js declares as well).
 */
const EXTENSION = {
  target: "NotificationService",
  group: "Notification Service",
  sources: ["../notification-service/NotificationService.swift"],
  extension: {
    NSExtensionPointIdentifier: "com.apple.usernotifications.service",
    NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).NotificationService",
  },
};
const INTENT = "INSendMessageIntent";
const COMMUNICATION = "com.apple.developer.usernotifications.communication";

/** The app's entitlements with communication notifications and the shared app group, keeping everything else. */
function withCommunication(entitlements, bundle) {
  const groups = Array.isArray(entitlements[APP_GROUPS]) ? entitlements[APP_GROUPS] : [];
  const group = appGroupOf(bundle);
  return {
    ...entitlements,
    [COMMUNICATION]: true,
    [APP_GROUPS]: groups.includes(group) ? groups : [...groups, group],
  };
}

/** The app's Info.plist naming its app group and declaring the intent it presents, keeping what others declared. */
function withAppGroupKey(infoPlist, bundle) {
  const types = Array.isArray(infoPlist.NSUserActivityTypes) ? infoPlist.NSUserActivityTypes : [];
  return {
    ...infoPlist,
    AgentesAppGroup: appGroupOf(bundle),
    NSUserActivityTypes: types.includes(INTENT) ? types : [...types, INTENT],
  };
}

module.exports = function withNotificationService(config) {
  const withEntitlements = withEntitlementsPlist(config, (mod) => {
    mod.modResults = withCommunication(mod.modResults, bundleOf(mod));
    return mod;
  });
  const withInfo = withInfoPlist(withEntitlements, (mod) => {
    mod.modResults = withAppGroupKey(mod.modResults, bundleOf(mod));
    return mod;
  });
  return withAppExtension(withInfo, EXTENSION);
};

module.exports.EXTENSION = EXTENSION;
module.exports.withCommunication = withCommunication;
module.exports.withAppGroupKey = withAppGroupKey;
