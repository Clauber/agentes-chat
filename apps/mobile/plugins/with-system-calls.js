const { withInfoPlist, withPodfileProperties } = require("expo/config-plugins");

/**
 * The app's calls as the iPhone's own (ADR 0355): they ring, are answered and stay in its list as phone calls, through
 * CallKit and the pushes made for calls. The Swift is modules/system-calls, which has none of it unless told here.
 *
 * Only in a build with `SYSTEM_CALLS=1`: an app with CallKit in it can't be in mainland China's App Store, and the
 * server rings such a phone in another way.
 */
module.exports = function withSystemCalls(config) {
  if (process.env.SYSTEM_CALLS !== "1") return config;
  const withPlist = withInfoPlist(config, (cfg) => {
    cfg.modResults = withCalls(cfg.modResults);
    return cfg;
  });
  // Read by modules/system-calls/ios/SystemCalls.podspec.
  return withPodfileProperties(withPlist, (cfg) => {
    cfg.modResults["agentes.systemCalls"] = "true";
    return cfg;
  });
};

/** The pushes that wake a closed app for a call, and a call pressed in the phone's own list. */
function withCalls(plist) {
  const modes = plist.UIBackgroundModes ?? [];
  const types = plist.NSUserActivityTypes ?? [];
  return {
    ...plist,
    UIBackgroundModes: [...new Set([...modes, "voip"])],
    NSUserActivityTypes: [...new Set([...types, "INStartCallIntent"])],
  };
}

module.exports.withCalls = withCalls;
