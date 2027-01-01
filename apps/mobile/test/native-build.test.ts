import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { IOSConfig, type XcodeProject } from "expo/config-plugins";
import config from "../app.config";
import { OP, PATH } from "../src/agent/drawing-numbers";

// The config plugins are plain CommonJS (expo prebuild loads them); their pure parts are tested here.
const profile = require("../plugins/with-android-baseline-profile") as {
  PACKAGES: string[];
  PROFILE_INSTALLER: string;
  baselineProfile: (appPackage: string) => string;
  withProfileInstaller: (gradle: string) => string;
};
const shrink = require("../plugins/with-android-shrink-resources") as {
  withShrinkResources: (properties: Property[]) => Property[];
};
const theme = require("../plugins/with-android-theme") as {
  INK: { light: string; dark: string };
  THEME_ITEMS: { name: string; value: string; targetApi?: string }[];
  TOOLBAR_STYLE: { name: string; parent: string };
  withThemeItems: (styles: StylesXml) => StylesXml;
  withNavigationContrast: (activity: string) => string;
};
const noLocationService = require("../plugins/with-android-no-location-service") as {
  SERVICES: string[];
  withoutLocationServices: (manifest: ManifestXml) => ManifestXml;
};
type Plist = Record<string, unknown>;
const systemCalls = require("../plugins/with-system-calls") as {
  isOn: (env: { SYSTEM_CALLS?: string; CARPLAY?: string }) => boolean;
  withCalls: (plist: Plist) => Plist;
};
const carPlay = require("../plugins/with-carplay") as {
  CAR_ROLE: string;
  addCar: (project: XcodeProject, mobile: string) => void;
  withCarScene: (plist: Plist) => Plist;
};
interface AppExtension {
  target: string;
  group: string;
  sources: string[];
}
const { addExtension } = require("../plugins/app-extension") as {
  addExtension: (project: XcodeProject, extension: AppExtension & { settings: object; team: null }) => void;
};
const EXTENSIONS = ["notification-service", "call-intents"].map(
  (name) => (require(`../plugins/with-${name}`) as { EXTENSION: AppExtension }).EXTENSION,
);
const androidAuto = require("../plugins/with-android-auto") as { withCarApp: (manifest: ManifestXml) => ManifestXml };
const preconnect = require("../plugins/with-native-preconnect") as {
  IOS_KEY: string;
  ANDROID_META_NAME: string;
  originOf: (url: unknown) => string | null;
};

type Property = { type: "property"; key: string; value: string } | { type: "comment"; value: string };
/** An Android styles.xml as the config plugins read it (xml2js). */
type StyleGroup = { $: { name: string; parent?: string }; item?: { $: { name: string }; _: string }[] };
type StylesXml = { resources: { style?: StyleGroup[] } };
/** An AndroidManifest.xml as the config plugins read it (xml2js), only what these plugins touch. */
type ManifestXml = {
  manifest: {
    $: Record<string, string>;
    application?: {
      $?: Record<string, string>;
      service?: { $: Record<string, string> }[];
      "meta-data"?: { $: Record<string, string> }[];
    }[];
  };
};

const ROOT = join(import.meta.dir, "..");
const plugins = (config({ config: {} } as never).plugins ?? []) as (string | [string, unknown])[];
const pluginNames = plugins.map((p) => (Array.isArray(p) ? p[0] : p));

/** The parts of Expo's android/app/build.gradle template the baseline profile plugin edits. */
const GRADLE = `dependencies {
    // The version of react-native is set by the React Native Gradle Plugin
    implementation("com.facebook.react:react-android")

    if (hermesEnabled.toBoolean()) {
        implementation("com.facebook.react:hermes-android")
    }
}`;

describe("Android baseline profile", () => {
  test("one method rule and one class rule per package, in the syntax the Android Gradle plugin parses", () => {
    const lines = profile.baselineProfile("chat.agentes.app.preview").trimEnd().split("\n");
    const rules = lines.filter((line) => !line.startsWith("#"));
    // A method rule: flags, a class pattern, `->`, a method pattern with its parameters and return type. A class rule:
    // the class pattern alone, ending in `;`, without flags (the parser refuses flags on a class rule).
    for (const rule of rules) {
      expect(rule).toMatch(/^(HSPL[a-z][\w/]*\/\*\*->\*\*\(\*\*\)\*\*|L[a-z][\w/]*\/\*\*;)$/);
    }
    // The app's own package comes from the config, so a preview or development build (another package) is covered.
    expect(rules.slice(0, 2)).toEqual(["HSPLchat/agentes/app/preview/**->**(**)**", "Lchat/agentes/app/preview/**;"]);
    for (const pkg of profile.PACKAGES) {
      expect(rules).toContain(`HSPL${pkg}/**->**(**)**`);
      expect(rules).toContain(`L${pkg}/**;`);
    }
    expect(rules.length).toBe(2 * (profile.PACKAGES.length + 1));
    // Comments only as whole lines starting with `#`, the only comment form the parser skips.
    expect(lines.filter((line) => line.startsWith("#")).length).toBeGreaterThan(0);
  });

  test("refuses a package name that would make a broken rule", () => {
    expect(() => profile.baselineProfile("chat.agentes app")).toThrow("package name");
  });

  test("adds profileinstaller next to React Native, once", () => {
    const out = profile.withProfileInstaller(GRADLE);
    expect(out).toContain(
      `    implementation("com.facebook.react:react-android")\n    // agentes: installs the baseline profile`,
    );
    expect(out).toContain(`    implementation("${profile.PROFILE_INSTALLER}")`);
    expect(profile.PROFILE_INSTALLER).toMatch(/^androidx\.profileinstaller:profileinstaller:\d+\.\d+\.\d+$/);
    expect(profile.withProfileInstaller(out)).toBe(out);
    expect(() => profile.withProfileInstaller("dependencies {}")).toThrow("React Native's dependency");
  });
});

describe("Android resource shrinking", () => {
  const minify: Property = { type: "property", key: "android.enableMinifyInReleaseBuilds", value: "true" };

  test("turns it on for release builds, replacing any value already there", () => {
    const off: Property = { type: "property", key: "android.enableShrinkResourcesInReleaseBuilds", value: "false" };
    const out = shrink.withShrinkResources([minify, off]);
    expect(out.filter((p) => p.type === "property" && p.key === off.key)).toEqual([{ ...off, value: "true" }]);
    expect(out).toContainEqual(minify);
  });

  test("refuses to without R8, which Gradle needs for it", () => {
    expect(() => shrink.withShrinkResources([{ ...minify, value: "false" }])).toThrow("enableMinifyInReleaseBuilds");
  });
});

describe("Android without a location service", () => {
  test("removes expo-location's two services from the merged manifest, keeping the app's own", () => {
    const manifest = noLocationService.withoutLocationServices({
      manifest: {
        $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
        application: [
          {
            service: [
              { $: { "android:name": "chat.agentes.callservice.CallService" } },
              { $: { "android:name": noLocationService.SERVICES[0] ?? "", "android:exported": "false" } },
            ],
          },
        ],
      },
    });
    expect(manifest.manifest.$["xmlns:tools"]).toBe("http://schemas.android.com/tools");
    expect(manifest.manifest.application?.[0]?.service).toEqual([
      { $: { "android:name": "chat.agentes.callservice.CallService" } },
      { $: { "android:name": "expo.modules.location.services.LocationTaskService", "tools:node": "remove" } },
      {
        $: {
          "android:name": "expo.modules.location.next.locationForegroundService.LocationForegroundService",
          "tools:node": "remove",
        },
      },
    ]);
  });

  test("keeps location in use only: no background location, no location service permission", () => {
    const android = config({ config: {} } as never).android as { blockedPermissions: string[] };
    expect(android.blockedPermissions).toContain("android.permission.ACCESS_BACKGROUND_LOCATION");
    expect(android.blockedPermissions).toContain("android.permission.FOREGROUND_SERVICE_LOCATION");
    expect(pluginNames).toContain("./plugins/with-android-no-location-service");
  });
});

test("the calls are the iPhone's own only in a build told so, or with a car's screen, and what others declared stays", () => {
  expect([{}, { SYSTEM_CALLS: "0" }, { SYSTEM_CALLS: "1" }, { CARPLAY: "1" }].map(systemCalls.isOn)).toEqual([
    false,
    false,
    true,
    true,
  ]);
  const plist = { UIBackgroundModes: ["audio"], NSUserActivityTypes: ["INSendMessageIntent"] };
  const out = systemCalls.withCalls(systemCalls.withCalls(plist));
  expect(out.UIBackgroundModes).toEqual(["audio", "voip"]);
  expect(out.NSUserActivityTypes).toEqual(["INSendMessageIntent", "INStartCallIntent"]);
});

describe("the app on CarPlay (ADR 0356)", () => {
  test("the car's scene joins the phone's window, which stays the app's", () => {
    const phone = [{ UISceneConfigurationName: "main", UISceneDelegateClassName: "Phone.SceneDelegate" }];
    const plist = {
      CFBundleName: "agentes",
      UIApplicationSceneManifest: {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: { UIWindowSceneSessionRoleApplication: phone },
      },
    };
    const out = carPlay.withCarScene(plist) as typeof plist;
    const scenes = out.UIApplicationSceneManifest.UISceneConfigurations as Record<string, unknown[]>;
    expect(scenes.UIWindowSceneSessionRoleApplication).toEqual(phone);
    expect(scenes[carPlay.CAR_ROLE]).toHaveLength(1);
    // Without scenes the car's would have nowhere to go: the build stops, instead of an app that never shows there.
    expect(() => carPlay.withCarScene({})).toThrow("scene manifest");
  });

  test("its Swift is compiled into the app, from where the project says it is", () => {
    const objects = nativeProject((project) => carPlay.addCar(project, ROOT));
    const swift = swiftOf(objects, "CarPlay");
    expect(swift.map((path) => basename(path))).toContain("CarScene.swift");
    expect(swift.filter((path) => !existsSync(path))).toEqual([]);
    expect(swift.filter((path) => !compiledBy(objects, "HelloWorld").includes(basename(path)))).toEqual([]);
  });
});

test("the app carries its extensions, each built from its own Swift, where the project says it is", () => {
  const objects = nativeProject((project) => {
    for (const extension of EXTENSIONS) addExtension(project, { ...extension, settings: {}, team: null });
  });
  for (const { target, group, sources } of EXTENSIONS) {
    const swift = swiftOf(objects, group);
    expect(swift).toHaveLength(sources.length);
    expect(swift.filter((path) => !existsSync(path))).toEqual([]);
    expect(compiledBy(objects, target)).toEqual(swift.map((path) => basename(path)));
  }
  const carried = Object.values(objects.PBXCopyFilesBuildPhase).flatMap((phase) =>
    typeof phase === "object" ? phase.files.map((file) => file.comment.split(" ")[0]) : [],
  );
  expect(carried).toEqual(EXTENSIONS.map(({ target }) => `${target}.appex`));
});

type Section<T> = Record<string, T | string>;
/** What an Xcode project says of its files and targets, as the config plugins read it. */
interface ProjectObjects {
  PBXGroup: Section<{ name?: string; path?: string; children: { value: string }[] }>;
  PBXFileReference: Section<{ path?: string; sourceTree?: string }>;
  PBXNativeTarget: Section<{ name: string; buildPhases: { value: string; comment: string }[] }>;
  PBXSourcesBuildPhase: Section<{ files: { comment: string }[] }>;
  PBXCopyFilesBuildPhase: Section<{ files: { comment: string }[] }>;
}

const plain = (text = "") => text.replace(/^"|"$/g, "");
const named = <T extends { name?: string }>(section: Section<T>, name: string) =>
  Object.values(section).flatMap((x) => (typeof x === "object" && plain(x.name) === name ? [x] : []));

/** The native project `expo prebuild` starts from (the template inside the expo package), edited twice and read again. */
function nativeProject(edit: (project: XcodeProject) => void): ProjectObjects {
  const at = mkdtempSync(join(tmpdir(), "native-project-"));
  Bun.spawnSync(["tar", "-xzf", join(ROOT, "node_modules/expo/template.tgz"), "-C", at, "package/ios"]);
  const read = () => IOSConfig.XcodeUtils.getPbxproj(join(at, "package"));
  const project = read();
  edit(project);
  // Made already, it takes nothing twice.
  edit(project);
  writeFileSync(project.filepath, project.writeSync());
  const objects = read().hash.project.objects as ProjectObjects;
  rmSync(at, { recursive: true });
  return objects;
}

/** Where the files of a group are, as Xcode finds them from apps/mobile/ios. */
function swiftOf(objects: ProjectObjects, name: string): string[] {
  const groups = named(objects.PBXGroup, name);
  expect(groups).toHaveLength(1);
  return groups.flatMap((g) =>
    g.children.map(({ value }) => {
      const file = objects.PBXFileReference[value];
      const { path, sourceTree } = typeof file === "object" ? file : {};
      return join(ROOT, "ios", sourceTree === "SOURCE_ROOT" ? "" : plain(g.path), plain(path));
    }),
  );
}

/** The files a target compiles, by name. */
function compiledBy(objects: ProjectObjects, target: string): string[] {
  const phases = named(objects.PBXNativeTarget, target).flatMap((t) => t.buildPhases);
  return phases.flatMap(({ value }) => {
    const phase = objects.PBXSourcesBuildPhase[value];
    return typeof phase === "object" ? phase.files.map((file) => file.comment.split(" ")[0] ?? "") : [];
  });
}

test("Android Auto finds what the app has for it, once however often the project is made", () => {
  const manifest: ManifestXml = {
    manifest: { $: {}, application: [{ $: { "android:name": ".MainApplication" }, "meta-data": [] }] },
  };
  const out = androidAuto.withCarApp(androidAuto.withCarApp(manifest));
  const [said, ...more] = out.manifest.application?.[0]?.["meta-data"] ?? [];
  expect(more).toEqual([]);
  // The file it names is one the build has: naming none, the build fails.
  const file = said?.$["android:resource"]?.replace("@xml/", "");
  expect(existsSync(join(ROOT, `modules/push-faces/android/src/main/res/xml/${file}.xml`))).toBe(true);
});

describe("Android's own controls in the app's ink", () => {
  test("a transparent navigation bar uses the DayNight theme for the contrast of the system buttons", () => {
    const template: StylesXml = {
      resources: { style: [{ $: { name: "AppTheme", parent: "Theme.AppCompat.DayNight.NoActionBar" }, item: [] }] },
    };
    const out = theme.withThemeItems(theme.withThemeItems(template));
    const items = out.resources.style?.find((style) => style.$.name === "AppTheme")?.item;
    const controls = items?.filter((item) => item.$.name === "android:windowLightNavigationBar");
    expect(controls?.map((item) => item._)).toEqual(["?attr/isLightTheme"]);
  });

  test("changing the theme without restarting updates the existing window once", () => {
    const template = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}`;
    const out = theme.withNavigationContrast(template);
    expect(theme.withNavigationContrast(out)).toBe(out);
    expect(out.indexOf("addOnConfigurationChangedListener")).toBeGreaterThan(out.indexOf("super.onCreate"));
    expect(out.indexOf("addOnConfigurationChangedListener")).toBeLessThan(out.indexOf("getMainComponentName"));
    expect(out).toContain("config.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK");
    expect(out).toContain(
      "isAppearanceLightNavigationBars = night != android.content.res.Configuration.UI_MODE_NIGHT_YES",
    );
    expect(() => theme.withNavigationContrast("class MainActivity")).toThrow("onCreate");
  });

  test("the top bar is Material 3's small app bar: 64dp, its back arrow in the middle, the title right after it", () => {
    // The template's theme, as prebuild writes it.
    const template: StylesXml = {
      resources: { style: [{ $: { name: "AppTheme", parent: "Theme.AppCompat.DayNight.NoActionBar" }, item: [] }] },
    };
    const values = (group: StyleGroup | undefined) =>
      Object.fromEntries((group?.item ?? []).map((i) => [i.$.name, i._]));
    const groups = (xml: StylesXml) => xml.resources.style ?? [];
    const out = theme.withThemeItems(template);
    const app = groups(out).find((s) => s.$.name === "AppTheme");
    // The theme keeps its AppCompat parent (dialogs and colors don't change) and points its toolbars at the bar's style.
    expect(app?.$.parent).toBe("Theme.AppCompat.DayNight.NoActionBar");
    expect(values(app).toolbarStyle).toBe("@style/AppToolbar");
    const bar = groups(out).find((s) => s.$.name === theme.TOOLBAR_STYLE.name);
    expect(bar?.$.parent).toBe("Widget.AppCompat.Toolbar");
    expect(values(bar)).toEqual({
      // 64dp (AppBarSmallTokens.ContainerHeight): the toolbar sizes its content by its buttons, the status bar's room
      // being padding inside it, so the buttons' height is the bar's.
      "android:minHeight": "64dp",
      maxButtonHeight: "64dp",
      buttonGravity: "center_vertical",
      // The title right after the 56dp back arrow (Material's own toolbar style's 0, AppCompat's 72 before), or at 16.
      contentInsetStartWithNavigation: "0dp",
      titleMarginStart: "0dp",
    });
    // A second prebuild over the first doubles nothing.
    const again = theme.withThemeItems(out);
    expect(groups(again).filter((s) => s.$.name === theme.TOOLBAR_STYLE.name)).toHaveLength(1);
    expect(groups(again).find((s) => s.$.name === theme.TOOLBAR_STYLE.name)?.item).toHaveLength(5);
    expect(groups(again).find((s) => s.$.name === "AppTheme")?.item).toHaveLength(theme.THEME_ITEMS.length);
  });
});

describe("the native build's config", () => {
  test("registers the Android plugins and embeds the two brand fonts", () => {
    // React Native's prepared text layout stays off: in 0.88 it isn't on even in its experimental channel, and it
    // swaps the renderer of every Text (links, selection, ellipsis); it waits for a device test of its own.
    expect(pluginNames).not.toContain("./plugins/with-android-feature-flags");
    for (const name of [
      "./plugins/with-android-baseline-profile",
      "./plugins/with-android-shrink-resources",
      "./plugins/with-android-theme",
      "./plugins/with-native-preconnect",
    ]) {
      expect(pluginNames).toContain(name);
      expect(existsSync(join(ROOT, `${name}.js`))).toBe(true);
    }
    expect(profile.PACKAGES).toContain("com/shopify/reactnative/skia");
    expect(profile.PACKAGES).toContain("com/horcrux/svg");
    expect(profile.PACKAGES).toContain("chat/agentes");
    expect(preconnect.originOf("https://api.example.com/v1/chat")).toBe("https://api.example.com");
    expect(preconnect.originOf("http://localhost:3000/api")).toBe("http://localhost:3000");
    expect(preconnect.originOf("ftp://example.com")).toBeNull();
    expect(preconnect.originOf("")).toBeNull();
    expect(existsSync(join(ROOT, "modules/app-perf/expo-module.config.json"))).toBe(true);
    const font = plugins.find((p) => Array.isArray(p) && p[0] === "expo-font") as [string, { fonts: string[] }];
    expect(font[1].fonts).toEqual([
      "./assets/fonts/FunnelDisplay-Light.ttf",
      "./assets/fonts/Doto-Rond100-SemiBold.ttf",
    ]);
    for (const file of font[1].fonts) expect(existsSync(join(ROOT, file))).toBe(true);
  });

  test("asks for full screen over the lock screen, unless whoever builds the app says no", async () => {
    const FULL_SCREEN = "android.permission.USE_FULL_SCREEN_INTENT";
    const of = async (said?: string) => {
      const was = process.env.RINGS_FULL_SCREEN;
      if (said === undefined) delete process.env.RINGS_FULL_SCREEN;
      else process.env.RINGS_FULL_SCREEN = said;
      try {
        const built = (await import(`../app.config.ts?${said}`)) as { default: typeof config };
        const { permissions = [], blockedPermissions = [] } = built.default({ config: {} } as never).android ?? {};
        return { asks: permissions, kept: blockedPermissions.includes(FULL_SCREEN) ? "out" : "in" };
      } finally {
        if (was === undefined) delete process.env.RINGS_FULL_SCREEN;
        else process.env.RINGS_FULL_SCREEN = was;
      }
    };
    expect(await of()).toEqual({ asks: [FULL_SCREEN], kept: "in" });
    // As the workflow passes a repository variable that isn't set.
    expect(await of("")).toEqual({ asks: [FULL_SCREEN], kept: "in" });
    // Whatever a library's own manifest asks for.
    expect(await of("0")).toEqual({ asks: [], kept: "out" });
  });

  test("calls: the call library's plugin, and Android's call service module", () => {
    const pkg = require("../package.json") as { dependencies: Record<string, string> };
    const plugin = pluginNames.find((name) => name.endsWith("/react-native-expo-plugin"));
    expect(plugin).toBeDefined();
    expect(pkg.dependencies[plugin ?? ""]).toBeDefined();
    const module = require("../modules/call-service/expo-module.config.json") as { platforms: string[] };
    expect(module.platforms).toEqual(["android"]);
  });

  test("the agents Android draws itself: its drawer knows every command by the number the app writes", () => {
    const drawer = readFileSync(
      join(ROOT, "modules/app-perf/android/src/main/java/chat/agentes/appperf/Drawing.kt"),
      "utf8",
    );
    const codes = Object.fromEntries(
      [...drawer.matchAll(/const val ([A-Z]+) = (-?\d+)/g)].map(([, name = "", value]) => [name, Number(value)]),
    );
    const paths = {
      MOVE: PATH.M,
      LINE: PATH.L,
      CUBIC: PATH.C,
      QUAD: PATH.Q,
      CLOSE: PATH.Z,
      ROUND: PATH.RR,
      ARC: PATH.A,
    };
    const ops = Object.fromEntries(Object.entries(OP).map(([name, code]) => [name.toUpperCase(), code]));
    // What it doesn't draw is there by its own name: the numbers a drawing opens with, and no clip in force.
    expect(codes).toEqual({ ...ops, ...paths, HEADER: 3, NONE: -1 });
  });

  test("Reanimated's static flags: Android's synchronous props on, iOS's off", () => {
    const pkg = require("../package.json") as { reanimated: { staticFeatureFlags: Record<string, boolean> } };
    const { staticFeatureFlags: staticFlags } = pkg.reanimated;
    expect(staticFlags.ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS).toBe(true);
    expect(staticFlags.USE_COMMIT_HOOK_ONLY_FOR_REACT_COMMITS).toBe(true);
    // iOS's synchronous props flicker on some views; leaving it unset keeps Reanimated's default (off).
    expect(staticFlags.IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS).toBeUndefined();
    // Safe only with React Native's `preventShadowTreeCommitExhaustion` on in both apps, which needs React Native
    // built from source on iOS: without it React's commits can starve and the app stops responding.
    expect(staticFlags.DISABLE_COMMIT_PAUSING_MECHANISM).toBeUndefined();
  });
});
