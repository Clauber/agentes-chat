/**
 * Expo config plugin: Android Auto takes the app as one whose messages it reads aloud and answers by voice (ADR 0354).
 * The app's manifest points it at what the app has for a car (`automotive_app_desc.xml` in modules/push-faces, which
 * makes those notifications). Without this the car stays silent about them.
 *
 * Google Play sees it too: from open testing on, a release that says it is also reviewed as a car app
 * (developer.android.com/training/cars/distribute). `ANDROID_AUTO=0` leaves it out.
 */
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const { addMetaDataItemToMainApplication, getMainApplicationOrThrow } = AndroidConfig.Manifest;

function withCarApp(manifest) {
  const application = getMainApplicationOrThrow(manifest);
  addMetaDataItemToMainApplication(
    application,
    "com.google.android.gms.car.application",
    "@xml/automotive_app_desc",
    "resource",
  );
  return manifest;
}

module.exports = (config) =>
  process.env.ANDROID_AUTO === "0"
    ? config
    : withAndroidManifest(config, (cfg) => {
        cfg.modResults = withCarApp(cfg.modResults);
        return cfg;
      });

module.exports.withCarApp = withCarApp;
