import {
  createErrorReporter,
  type ErrorReporter,
  type ErrorTags,
  newReportId,
  noErrorReports,
  shortErrorId,
} from "@agenteschat/adapters/error-reports";
import type { ErrorReportsConfig } from "@agenteschat/client";
import { networkThrow, noAnswer } from "@agenteschat/client/lib/errors";
import Constants from "expo-constants";
import * as Device from "expo-device";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";

type Handler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler(): Handler; setGlobalHandler(handler: Handler): void };
type RejectionTracker = (options: {
  allRejections: boolean;
  onUnhandled: (id: number, error: unknown) => void;
}) => void;

/** Reports kept while the server hasn't said yet where they go, at most. */
const MAX_WAITING = 20;

/** A kept crash is forgotten only once it is on its way: how long that is waited for. */
const FLUSH_MS = 10_000;

/** The report of an error that closed the app, in the app's own documents until a later launch sends it. */
const KEPT_CRASH = "unsent-crash.json";

interface KeptCrash {
  id: string;
  tags: ErrorTags;
  /** Where reports went when it happened; absent before the server had answered. */
  dsn?: string;
  name: string;
  message: string;
  stack?: string;
}

let reporter: ErrorReporter | null = null;
let reportingTo: string | undefined;
let waiting: { error: unknown; tags: ErrorTags; unhandled: boolean; id: string }[] = [];
let scope: ErrorTags = {};
const listeners = new Set<() => void>();

/**
 * The app's version and its store build ("0.1.11 (42)"): what the error screen shows and the reports go under. The
 * build is the one its workflow set (`IOS_BUILD_NUMBER`, `ANDROID_VERSION_CODE`), absent in a local build.
 */
function appVersion() {
  const config = Constants.expoConfig;
  const build = Platform.OS === "ios" ? config?.ios?.buildNumber : config?.android?.versionCode;
  return { version: config?.version ?? "0", build: build ? String(build) : null };
}

/** Xcode's own number for its version ("1620", "2601") as people say it ("16.2", "26.0.1"). */
export function xcodeVersion(actual: string): string {
  const [major, minor, patch] = [actual.slice(0, -2), actual.at(-2), actual.at(-1)];
  return `${major}.${minor}${patch && patch !== "0" ? `.${patch}` : ""}`;
}

/**
 * What every report says about the phone and the build (Sentry's `device`, `os`, `app` contexts, and `build`): the
 * model, never the name its owner gave it.
 */
export function deviceContexts(): Record<string, Record<string, unknown>> {
  const config = Constants.expoConfig;
  const { version, build } = appVersion();
  const xcode = (config?.extra as { xcode?: { version?: string; build?: string } } | undefined)?.xcode;
  const rn = (
    Platform.constants as { reactNativeVersion?: { major: number; minor: number; patch: number } } | undefined
  )?.reactNativeVersion;
  // Unknowns as undefined, which a report leaves out (a null would go as one).
  return {
    device: {
      model: Device.modelName ?? undefined,
      model_id: Device.modelId ?? undefined,
      manufacturer: Device.manufacturer ?? undefined,
      brand: Device.brand ?? undefined,
      arch: Device.supportedCpuArchitectures?.[0],
      simulator: !Device.isDevice,
    },
    os: {
      name: Device.osName ?? Platform.OS,
      version: Device.osVersion ?? undefined,
      build: Device.osBuildId ?? undefined,
    },
    app: {
      app_identifier: Platform.OS === "ios" ? config?.ios?.bundleIdentifier : config?.android?.package,
      app_version: version,
      app_build: build ?? undefined,
    },
    build: {
      expo_sdk: config?.sdkVersion,
      react_native: rn && `${rn.major}.${rn.minor}.${rn.patch}`,
      xcode: xcode?.version && xcodeVersion(xcode.version),
      xcode_build: xcode?.build,
    },
  };
}

export function appVersionText(): string {
  const { version, build } = appVersion();
  return build ? `${version} (${build})` : version;
}

/**
 * Reports an error of the phone app (ADR 0104): scrubbed as the server's and the web's are, to where the server says
 * (`auth-config`'s `mobileErrorReports`). Kept until that's known, dropped if it says nowhere. Returns the report's id,
 * made here so an error screen can give its code at once (`reportsOn` says whether it goes anywhere).
 */
export function reportError(error: unknown, tags: ErrorTags = {}, unhandled = false): string {
  const id = newReportId();
  const all = tagsFor(id, tags);
  if (reporter) reporter.capture(error, all, unhandled, id);
  else if (waiting.length < MAX_WAITING) waiting.push({ error, tags: all, unhandled, id });
  return id;
}

const tagsFor = (id: string, tags: ErrorTags): ErrorTags => ({
  ...scope,
  os: Platform.OS,
  error_id: shortErrorId(id),
  ...tags,
});

/**
 * A fatal error ends the app before its report is out (sending takes a request, or waits for the server's answer), so
 * it is also written down, now and synchronously, for a later launch to send under the same id.
 */
function keepCrash(error: unknown, id: string) {
  if (!reportsOn()) return;
  try {
    const e = error instanceof Error ? error : new Error(String(error));
    const crash: KeptCrash = {
      id,
      tags: tagsFor(id, { fatal: true, crashed_in: appVersionText(), crashed_at: new Date().toISOString() }),
      dsn: reportingTo,
      name: e.name,
      message: e.message,
      stack: e.stack,
    };
    // `write` would only be queued, and the system closes the app as soon as this returns.
    new File(Paths.document, KEPT_CRASH).writeSync(JSON.stringify(crash));
  } catch {
    // Nothing to keep it in: the crash goes on as before.
  }
}

/**
 * Sends the crash an earlier launch kept, then forgets it. Never to a project other than the one reports went to when
 * it happened, if the app knew it by then, nor to none.
 */
async function sendKeptCrash(to: ErrorReporter, dsn: string | undefined) {
  // Reports that couldn't start this time: it waits for a launch where they do.
  if (dsn && to === noErrorReports) return;
  try {
    const file = new File(Paths.document, KEPT_CRASH);
    if (!file.exists) return;
    const text = file.textSync();
    const crash = JSON.parse(text) as KeptCrash;
    if (dsn && (!crash.dsn || crash.dsn === dsn)) {
      const error = Object.assign(new Error(crash.message), { name: crash.name, stack: crash.stack });
      to.capture(error, crash.tags, true, crash.id);
      if (!(await to.flush(FLUSH_MS))) return;
    }
    // One kept while this went out is another crash, still to be sent.
    if (file.textSync() === text) file.delete();
  } catch {
    // A file that can't be read is left for the next crash to write over.
  }
}

/** Whether reports go anywhere: true until the server said nowhere (a code given before then is sent once it says). */
export const reportsOn = () => reporter !== noErrorReports;

/** `listener` hears when the server said where reports go (`useSyncExternalStore`). */
export function onReportsStarted(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Who and where, for the reports from now on: internal ids only. */
export function setErrorScope(next: { orgId?: string; userId?: string }) {
  scope = { org_id: next.orgId, user_id: next.userId };
}

/** Reports go where this server says, under the app's own version; null: nowhere, and what was kept is dropped. */
export async function startErrorReports(config: ErrorReportsConfig | null) {
  const { version, build } = appVersion();
  const next = config
    ? await createErrorReporter({
        dsn: config.dsn,
        environment: config.environment,
        release: `mobile@${version}${build ? `+${build}` : ""}`,
        platform: "javascript",
        runtime: { name: Platform.OS },
        contexts: deviceContexts(),
      }).catch(() => noErrorReports)
    : noErrorReports;
  reporter = next;
  reportingTo = config?.dsn;
  const kept = waiting;
  waiting = [];
  for (const w of kept) next.capture(w.error, w.tags, w.unhandled, w.id);
  for (const listener of listeners) listener();
  await sendKeptCrash(next, reportingTo);
}

/**
 * Errors nothing caught (a tap's handler, a timer) are reported too, before the system's handler goes on. A promise
 * nobody awaited never reaches that handler: in a release build Hermes tells of it here instead (a dev build keeps
 * React Native's own tracker, which shows it on screen). A request that got no answer is the network's, nothing to fix.
 */
export function catchGlobalErrors(release = !__DEV__) {
  const global = globalThis as {
    ErrorUtils?: ErrorUtilsLike;
    HermesInternal?: { enablePromiseRejectionTracker?: RejectionTracker };
  };
  const errorUtils = global.ErrorUtils;
  if (errorUtils) {
    const next = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error, isFatal) => {
      const id = reportError(error, { fatal: Boolean(isFatal) }, true);
      if (isFatal) keepCrash(error, id);
      next(error, isFatal);
    });
  }
  if (release)
    global.HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, error) => {
        if (!noAnswer(error) && !networkThrow(error)) reportError(error, { rejection: true }, true);
      },
    });
}
