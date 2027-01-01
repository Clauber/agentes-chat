const fs = require("node:fs");
const path = require("node:path");
const { withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");

/**
 * CarPlay (ADR 0356): who can be called, on a car's screen. Its Swift lives in apps/mobile/carplay and is never
 * generated: `expo prebuild` makes it part of the iPhone app's own target, with the agents' faces of the Apple Watch
 * app (watch/Shared), and tells the system of it: the car's scene, beside the phone's window, and the entitlement.
 *
 * Only in a build with `CARPLAY=1`, which also makes the calls the phone's own (plugins/with-system-calls.js). Apple
 * gives the entitlement to one account at a time, on request (developer.apple.com/carplay), and a build that carries it
 * without the account's leave can't be signed.
 */
const ENTITLEMENT = "com.apple.developer.carplay-communication";
const CAR_ROLE = "CPTemplateApplicationSceneSessionRoleApplication";
/** The watch app's files that draw an agent's face: SwiftUI alone, so the phone's target builds them as they are. */
const FACES = ["AgentFace.swift", "Accessories.swift", "Look.swift"];
const GROUP = "CarPlay";

/** The car's scene in the app's Info.plist, beside the phone's window; the rest of the plist as it was. */
function withCarScene(plist) {
  const manifest = plist.UIApplicationSceneManifest;
  if (!manifest?.UISceneConfigurations) {
    throw new Error("with-carplay: the app has no scene manifest, so a car's screen would have nowhere to go");
  }
  return {
    ...plist,
    UIApplicationSceneManifest: {
      ...manifest,
      UISceneConfigurations: {
        ...manifest.UISceneConfigurations,
        [CAR_ROLE]: [
          {
            UISceneClassName: "CPTemplateApplicationScene",
            UISceneConfigurationName: "Car",
            UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).CarSceneDelegate",
          },
        ],
      },
    },
  };
}

/** The Swift files the car's side is made of, as the native project (apps/mobile/ios) sees them. */
function carSources(mobile) {
  const car = fs.readdirSync(path.join(mobile, "carplay")).filter((file) => file.endsWith(".swift"));
  return [...car.sort().map((file) => `../carplay/${file}`), ...FACES.map((file) => `../watch/Shared/${file}`)];
}

/** Adds them to the app's own target, in a group with no folder of its own: their paths say where they are. */
function addCar(project, mobile) {
  if (project.pbxGroupByName(GROUP)) return;
  const target = project.getFirstTarget().uuid;
  const group = project.pbxCreateGroup(GROUP);
  project.addToPbxGroup(group, project.getFirstProject().firstProject.mainGroup);
  for (const file of carSources(mobile)) project.addSourceFile(file, { target }, group);
}

module.exports = function withCarPlay(config) {
  if (process.env.CARPLAY !== "1") return config;
  const withScene = withInfoPlist(config, (cfg) => {
    cfg.modResults = withCarScene(cfg.modResults);
    return cfg;
  });
  const withRight = withEntitlementsPlist(withScene, (cfg) => {
    cfg.modResults[ENTITLEMENT] = true;
    return cfg;
  });
  return withXcodeProject(withRight, (cfg) => {
    addCar(cfg.modResults, cfg.modRequest.projectRoot);
    return cfg;
  });
};

module.exports.withCarScene = withCarScene;
module.exports.addCar = addCar;
module.exports.ENTITLEMENT = ENTITLEMENT;
module.exports.CAR_ROLE = CAR_ROLE;
