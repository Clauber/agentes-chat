const fs = require("node:fs");
const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");

const TARGET = "ExpoWidgetsTarget";

/**
 * expo-widgets creates and signs the WidgetKit target, adds the widget to its bundle beside the Live Activity and
 * links the app's Localizable.strings. Supply a native view in the source it registered: the gallery and each
 * configured instance can read its own card without running the app or evaluating a JavaScript layout (ADR 0307).
 * Beside it goes the person's agents, which the extension reads by itself. Runs after expo-widgets, like
 * with-share-suggestions after the share extension.
 */
module.exports = function withHomeWidgets(config) {
  return withXcodeProject(config, (mod) => {
    const root = mod.modRequest.projectRoot;
    const dir = path.join(mod.modRequest.platformProjectRoot, TARGET);
    const source = "DashboardWidget.swift";
    if (!fs.existsSync(path.join(dir, source))) throw new Error(`expo-widgets did not register ${source}`);
    fs.copyFileSync(path.join(root, "widgets", source), path.join(dir, source));
    fs.copyFileSync(path.join(root, "widgets", "HomeTeam.swift"), path.join(dir, "HomeTeam.swift"));
    // What it draws before it has an answer (packages/engine/scripts/home-team-still.ts).
    const picture = (size) => fs.readFileSync(path.join(root, "widgets", `home_team_${size}.png`), "base64");
    const still = ["small", "medium"].map(
      (size) => `  static let ${size} = Data(base64Encoded: "${picture(size)}") ?? Data()`,
    );
    fs.writeFileSync(
      path.join(dir, "HomeTeamStill.swift"),
      `import Foundation\n\nenum HomeTeamStill {\n${still.join("\n")}\n}\n`,
    );
    const project = mod.modResults;
    const target = project.findTargetKey(TARGET);
    const group = project.findPBXGroupKey({ name: TARGET });
    for (const file of ["HomeTeam.swift", "HomeTeamStill.swift"]) project.addSourceFile(file, { target }, group);
    return mod;
  });
};
