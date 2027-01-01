const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");

/**
 * An extension of the iPhone app, for the plugins that have one. Its Swift lives in apps/mobile and is never generated:
 * `expo prebuild` adds a target (`<bundle id>.<target>`) that builds it, embedded in the app ("Embed Foundation
 * Extensions"), with its Info.plist and entitlements written here from the app's version, build number and bundle id.
 * It shares the app group of the app and its other extensions, which each of them finds in its Info.plist
 * (`AgentesAppGroup`). Signing is the app's: automatic, with the team from APPLE_TEAM_ID.
 */
const APP_GROUPS = "com.apple.security.application-groups";
/** The phase that embeds the app's extensions, as expo-widgets and expo-share-intent name it. */
const EMBED = "Embed Foundation Extensions";

const quote = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const bundleOf = (cfg) => cfg.ios?.bundleIdentifier ?? "chat.agentes.app";

/** The app group the app and its extensions share. */
const appGroupOf = (bundle) => `group.${bundle}`;

function plist(entries) {
  const value = (v) => {
    if (typeof v === "boolean") return v ? "<true/>" : "<false/>";
    if (Array.isArray(v)) return `<array>${v.map(value).join("")}</array>`;
    if (typeof v === "object") {
      const pairs = Object.entries(v).map(([k, x]) => `<key>${k}</key>${value(x)}`);
      return `<dict>${pairs.join("")}</dict>`;
    }
    return `<string>${v}</string>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${value(entries)}</plist>
`;
}

/** The extension's Info.plist: `extension` is what it is to the system (its `NSExtension`). */
function extensionInfo(bundle, extension) {
  return {
    CFBundleDevelopmentRegion: "$(DEVELOPMENT_LANGUAGE)",
    CFBundleDisplayName: "agentes",
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
    AgentesAppGroup: appGroupOf(bundle),
    NSExtension: extension,
  };
}

/** The extension's entitlements: the app group, nothing else. */
const extensionEntitlements = (bundle) => ({ [APP_GROUPS]: [appGroupOf(bundle)] });

/** The extension target's build settings, from the app's. */
function targetSettings({ target, bundle, version, build, team, deploymentTarget }) {
  return {
    APPLICATION_EXTENSION_API_ONLY: "YES",
    CLANG_ENABLE_MODULES: "YES",
    CODE_SIGN_ENTITLEMENTS: quote(`${target}/${target}.entitlements`),
    CODE_SIGN_STYLE: "Automatic",
    CURRENT_PROJECT_VERSION: quote(build),
    ...(team ? { DEVELOPMENT_TEAM: team } : {}),
    GENERATE_INFOPLIST_FILE: "NO",
    INFOPLIST_FILE: quote(`${target}/Info.plist`),
    IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
    LD_RUNPATH_SEARCH_PATHS: [
      quote("$(inherited)"),
      quote("@executable_path/Frameworks"),
      quote("@executable_path/../../Frameworks"),
    ],
    MARKETING_VERSION: quote(version),
    PRODUCT_BUNDLE_IDENTIFIER: quote(`${bundle}.${target}`),
    PRODUCT_NAME: quote("$(TARGET_NAME)"),
    SDKROOT: "iphoneos",
    SKIP_INSTALL: "YES",
    SWIFT_VERSION: "5.0",
    TARGETED_DEVICE_FAMILY: quote("1,2"),
  };
}

/** Writes the extension's Info.plist and entitlements into the native project (ios/<target>). */
const withExtensionFiles = (config, { target, extension }) =>
  withDangerousMod(config, [
    "ios",
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, target);
      const bundle = bundleOf(cfg);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "Info.plist"), plist(extensionInfo(bundle, extension)));
      fs.writeFileSync(path.join(dir, `${target}.entitlements`), plist(extensionEntitlements(bundle)));
      return cfg;
    },
  ]);

/** Adds the extension's target to the app's project and embeds it in the app. `settings`: its `targetSettings`. */
function addExtension(project, { target, group, sources, settings, team }) {
  const objects = project.hash.project.objects;
  for (const section of [
    "PBXGroup",
    "PBXFileReference",
    "PBXBuildFile",
    "PBXNativeTarget",
    "PBXSourcesBuildPhase",
    "PBXFrameworksBuildPhase",
    "PBXCopyFilesBuildPhase",
    "PBXTargetDependency",
    "PBXContainerItemProxy",
    "XCBuildConfiguration",
    "XCConfigurationList",
  ])
    objects[section] ??= {};

  const exists = Object.values(objects.PBXNativeTarget).some(
    (t) => typeof t === "object" && t.name && t.name.replace(/"/g, "") === target,
  );
  if (exists) return;

  const id = () => project.generateUuid();
  const project0 = project.getFirstProject().firstProject;
  const mainUuid = project.getFirstTarget().uuid;

  // Its sources, in a group with no folder of its own: their paths, seen from ios/, say where they are.
  const refs = sources.map((file) => {
    const ref = id();
    const name = path.basename(file);
    objects.PBXFileReference[ref] = {
      isa: "PBXFileReference",
      lastKnownFileType: "sourcecode.swift",
      name: quote(name),
      path: quote(file),
      sourceTree: "SOURCE_ROOT",
    };
    objects.PBXFileReference[`${ref}_comment`] = name;
    return { value: ref, comment: name };
  });
  const groupUuid = id();
  objects.PBXGroup[groupUuid] = { isa: "PBXGroup", children: refs, name: quote(group), sourceTree: quote("<group>") };
  objects.PBXGroup[`${groupUuid}_comment`] = group;
  objects.PBXGroup[project0.mainGroup].children.push({ value: groupUuid, comment: group });

  const buildFile = (ref, name, phaseName, extra) => {
    const key = id();
    objects.PBXBuildFile[key] = { isa: "PBXBuildFile", fileRef: ref, fileRef_comment: name, ...(extra ?? {}) };
    objects.PBXBuildFile[`${key}_comment`] = `${name} in ${phaseName}`;
    return { value: key, comment: `${name} in ${phaseName}` };
  };
  const phase = (isa, name, files, extra = {}) => {
    const key = id();
    objects[isa][key] = { isa, buildActionMask: 2147483647, files, runOnlyForDeploymentPostprocessing: 0, ...extra };
    objects[isa][`${key}_comment`] = name;
    return { value: key, comment: name };
  };

  // The product, among the app's.
  const productName = `${target}.appex`;
  const productRef = id();
  objects.PBXFileReference[productRef] = {
    isa: "PBXFileReference",
    explicitFileType: quote("wrapper.app-extension"),
    includeInIndex: 0,
    path: quote(productName),
    sourceTree: "BUILT_PRODUCTS_DIR",
  };
  objects.PBXFileReference[`${productRef}_comment`] = productName;
  const products = Object.entries(objects.PBXGroup).find(
    ([k, g]) => !k.endsWith("_comment") && typeof g === "object" && String(g.name).replace(/"/g, "") === "Products",
  );
  if (products) products[1].children.push({ value: productRef, comment: productName });

  const configList = project.addXCConfigurationList(
    [
      {
        name: "Debug",
        isa: "XCBuildConfiguration",
        buildSettings: {
          ...settings,
          DEBUG_INFORMATION_FORMAT: "dwarf",
          SWIFT_ACTIVE_COMPILATION_CONDITIONS: quote("DEBUG $(inherited)"),
          SWIFT_OPTIMIZATION_LEVEL: quote("-Onone"),
        },
      },
      {
        name: "Release",
        isa: "XCBuildConfiguration",
        buildSettings: {
          ...settings,
          DEBUG_INFORMATION_FORMAT: quote("dwarf-with-dsym"),
          SWIFT_COMPILATION_MODE: "wholemodule",
          SWIFT_OPTIMIZATION_LEVEL: quote("-O"),
        },
      },
    ],
    "Release",
    `Build configuration list for PBXNativeTarget "${target}"`,
  ).uuid;

  const targetUuid = id();
  objects.PBXNativeTarget[targetUuid] = {
    isa: "PBXNativeTarget",
    buildConfigurationList: configList,
    buildConfigurationList_comment: `Build configuration list for PBXNativeTarget "${target}"`,
    buildPhases: [
      phase(
        "PBXSourcesBuildPhase",
        "Sources",
        refs.map((ref) => buildFile(ref.value, ref.comment, "Sources")),
      ),
      phase("PBXFrameworksBuildPhase", "Frameworks", []),
    ],
    buildRules: [],
    dependencies: [],
    name: quote(target),
    productName: quote(target),
    productReference: productRef,
    productReference_comment: productName,
    productType: quote("com.apple.product-type.app-extension"),
  };
  objects.PBXNativeTarget[`${targetUuid}_comment`] = target;
  project0.targets.push({ value: targetUuid, comment: target });
  project0.attributes ??= {};
  project0.attributes.TargetAttributes ??= {};
  project0.attributes.TargetAttributes[targetUuid] = {
    CreatedOnToolsVersion: "16.0",
    ...(team ? { DevelopmentTeam: team } : {}),
    ProvisioningStyle: "Automatic",
  };

  // The app builds it first and carries it, in the phase that embeds its other extensions (made here when none has).
  const proxy = id();
  objects.PBXContainerItemProxy[proxy] = {
    isa: "PBXContainerItemProxy",
    containerPortal: project.hash.project.rootObject,
    containerPortal_comment: "Project object",
    proxyType: 1,
    remoteGlobalIDString: targetUuid,
    remoteInfo: quote(target),
  };
  objects.PBXContainerItemProxy[`${proxy}_comment`] = "PBXContainerItemProxy";
  const dependency = id();
  objects.PBXTargetDependency[dependency] = {
    isa: "PBXTargetDependency",
    target: targetUuid,
    target_comment: target,
    targetProxy: proxy,
    targetProxy_comment: "PBXContainerItemProxy",
  };
  objects.PBXTargetDependency[`${dependency}_comment`] = "PBXTargetDependency";
  const main = objects.PBXNativeTarget[mainUuid];
  main.dependencies.push({ value: dependency, comment: "PBXTargetDependency" });

  const embedded = buildFile(productRef, productName, EMBED, { settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] } });
  const existing = main.buildPhases.find(
    (p) => p.comment === EMBED && objects.PBXCopyFilesBuildPhase[p.value] !== undefined,
  );
  if (existing) objects.PBXCopyFilesBuildPhase[existing.value].files.push(embedded);
  else
    main.buildPhases.push(
      phase("PBXCopyFilesBuildPhase", EMBED, [embedded], {
        dstPath: quote(""),
        dstSubfolderSpec: 13,
        name: quote(EMBED),
      }),
    );
}

/**
 * `target`: its name; `group`: the name of its sources in Xcode; `sources`: where they are, seen from ios/; `extension`:
 * its `NSExtension`.
 */
function withAppExtension(config, { target, group, sources, extension }) {
  return withXcodeProject(withExtensionFiles(config, { target, extension }), (cfg) => {
    const team = process.env.APPLE_TEAM_ID || cfg.ios?.appleTeamId || null;
    const settings = targetSettings({
      target,
      bundle: bundleOf(cfg),
      version: cfg.version ?? "1.0.0",
      build: cfg.ios?.buildNumber ?? "1",
      team,
      deploymentTarget: cfg.ios?.deploymentTarget ?? "16.4",
    });
    addExtension(cfg.modResults, { target, group, sources, settings, team });
    return cfg;
  });
}

module.exports = {
  APP_GROUPS,
  addExtension,
  appGroupOf,
  bundleOf,
  extensionEntitlements,
  extensionInfo,
  targetSettings,
  withAppExtension,
};
