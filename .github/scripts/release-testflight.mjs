// TestFlight's external testers for one release build that ios.yml uploaded from main: the build must be valid,
// eligible for the App Store and already with the internal group (which gets every build), then it gets the test
// notes, joins the public-link group and goes to Beta App Review. `inspect` only reads.
import { setTimeout as wait } from "node:timers/promises";
import { apple, bundle, check, run, storeNotes, transient } from "./release-http.mjs";

const fields = "isInternalGroup,hasAccessToAllBuilds,publicLinkEnabled";
const version = process.env.IOS_VERSION;
const target = process.env.IOS_BUILD;
check(/^\d+\.\d+\.\d+$/.test(version ?? ""), "Expected the version, such as 0.1.28");
check(/^[1-9]\d{0,9}$/.test(target ?? ""), "Expected the build number");

function counts(groups) {
  const internal = groups.filter((g) => g.attributes.isInternalGroup);
  const external = groups.filter((g) => !g.attributes.isInternalGroup);
  return {
    internal: internal.length,
    automatic: internal.filter((g) => g.attributes.hasAccessToAllBuilds).length,
    external: external.length,
    publicLinks: external.filter((g) => g.attributes.publicLinkEnabled).length,
  };
}

// The build with its beta details, or null while Apple hasn't made it from the upload yet.
async function build(app) {
  const expand =
    "include=buildBetaDetail,preReleaseVersion,betaAppReviewSubmission,betaGroups,betaBuildLocalizations" +
    "&fields[betaGroups]=" +
    fields +
    "&fields[betaBuildLocalizations]=locale,whatsNew" +
    // Without it Apple tells ten of the build's texts, and the app has more languages than that.
    "&limit[betaBuildLocalizations]=50";
  const select = `filter[app]=${app}&filter[version]=${target}&filter[preReleaseVersion.platform]=IOS`;
  let { data, included = [] } = await apple("TestFlight build", `/v1/builds?${select}&${expand}`);
  if (!data.length) {
    let receipt;
    try {
      receipt = await apple(
        "Upload receipt",
        `/v1/apps/${app}/buildUploads?filter[cfBundleVersion]=${target}&filter[platform]=IOS&include=build`,
      );
    } catch (e) {
      // Apple answers 500 here for a while after an upload, while it indexes it (testflight-status.mjs reads it so).
      if (!transient(e)) throw e;
      console.log("iOS", version, target, "upload not readable yet");
      return null;
    }
    const uploads = receipt.data.filter((u) => u.attributes.cfBundleVersion === target);
    if (!uploads.length) {
      console.log("iOS", version, target, "no upload yet");
      return null;
    }
    check(uploads.length === 1, "More than one upload with this build number");
    const { attributes, relationships } = uploads[0];
    const errors = (attributes.state.errors || []).map((e) =>
      /^[-A-Z0-9_.]{1,60}$/.test(e.code) ? e.code : "UNKNOWN",
    );
    console.log("iOS upload", attributes.cfBundleShortVersionString, target, attributes.state.state, errors.join(","));
    check(attributes.cfBundleShortVersionString === version && attributes.platform === "IOS", "Unexpected upload");
    check(attributes.state.state !== "FAILED", "Apple rejected the upload");
    const id = relationships?.build?.data?.id;
    if (!id) return null;
    const exact = await apple("iOS build details", `/v1/builds/${id}?${expand}`);
    check(exact.data.id === id, "Unexpected linked build");
    data = [exact.data];
    included = exact.included || [];
  }
  const related = (type) => included.filter((r) => r.type === type);
  const release = related("preReleaseVersions")[0]?.attributes;
  check(
    data.length === 1 &&
      data[0].attributes.version === target &&
      release?.version === version &&
      release.platform === "IOS",
    "The build number belongs to another version",
  );
  const detail = related("buildBetaDetails")[0];
  const groups = related("betaGroups");
  const notes = related("betaBuildLocalizations");
  const review = related("betaAppReviewSubmissions")[0];
  const { buildAudienceType, processingState, expired } = data[0].attributes;
  console.log(
    "iOS",
    version,
    target,
    JSON.stringify({
      buildAudienceType,
      processingState,
      expired,
      ...detail?.attributes,
      review: review?.attributes.betaReviewState,
      groups: counts(groups),
      locales: notes.map((n) => n.attributes.locale),
    }),
  );
  return { item: data[0], groups, detail, notes, review };
}

// Apple processes an upload for 5 to 30 minutes before testers can get it, and the internal group takes it after.
async function processed(app) {
  const end = Date.now() + 45 * 60 * 1000;
  for (;;) {
    let current;
    try {
      current = await build(app);
    } catch (e) {
      if (!transient(e)) throw e;
      console.log("App Store Connect didn't answer this time: trying again in a minute");
    }
    const ready =
      current?.item.attributes.processingState === "VALID" &&
      current.detail?.attributes.internalBuildState === "IN_BETA_TESTING";
    if (ready) return current;
    const state = current?.item.attributes.processingState;
    check(!["FAILED", "INVALID"].includes(state), `Apple marked the build ${state}`);
    check(Date.now() < end, "Apple hasn't finished processing the build: run this again later");
    await wait(60 * 1000);
  }
}

const buildLink = (id) => ({ build: { data: { type: "builds", id } } });

async function notesFor(current, notes) {
  for (const [locale, whatsNew] of notes) {
    const prior = current.notes.find((note) => note.attributes.locale === locale);
    if (prior?.attributes.whatsNew?.trim() === whatsNew) continue;
    if (prior) {
      const data = { type: "betaBuildLocalizations", id: prior.id, attributes: { whatsNew } };
      await apple("Update test notes", `/v1/betaBuildLocalizations/${prior.id}`, "PATCH", { data });
    } else {
      const data = {
        type: "betaBuildLocalizations",
        attributes: { locale, whatsNew },
        relationships: buildLink(current.item.id),
      };
      await apple("Create test notes", "/v1/betaBuildLocalizations", "POST", { data });
    }
    console.log("Updated TestFlight notes", locale);
  }
}

async function send(app, groups, current, notes) {
  check(
    current.item.attributes.processingState === "VALID" &&
      !current.item.attributes.expired &&
      current.item.attributes.buildAudienceType === "APP_STORE_ELIGIBLE",
    "This build is for internal testers only",
  );
  const normal = groups.filter((g) => g.attributes.isInternalGroup);
  const linked = groups.filter((g) => !g.attributes.isInternalGroup && g.attributes.publicLinkEnabled);
  check(
    normal.length === 1 && normal[0].attributes.hasAccessToAllBuilds && linked.length === 1 && groups.length === 2,
    "Unexpected tester groups",
  );
  const id = current.item.id;
  check(
    current.groups.some((g) => g.id === normal[0].id),
    "Waiting for internal assignment",
  );
  console.log("Internal testers have build", target);
  const assigned = (state) => state.groups.some((g) => g.id === linked[0].id);
  const external = (state) => state.detail?.attributes.externalBuildState;
  const allowed = [
    "READY_FOR_BETA_SUBMISSION",
    "READY_FOR_BETA_TESTING",
    "WAITING_FOR_BETA_REVIEW",
    "IN_BETA_REVIEW",
    "BETA_APPROVED",
    "IN_BETA_TESTING",
  ];
  check(allowed.includes(external(current)), `Unexpected public beta state ${external(current)}`);
  if (["READY_FOR_BETA_SUBMISSION", "READY_FOR_BETA_TESTING"].includes(external(current)) && !current.review) {
    await notesFor(current, notes);
  }
  if (current.detail.attributes.autoNotifyEnabled !== true && external(current) !== "IN_BETA_TESTING") {
    const data = { type: "buildBetaDetails", id: current.detail.id, attributes: { autoNotifyEnabled: true } };
    await apple("Enable TestFlight delivery", `/v1/buildBetaDetails/${data.id}`, "PATCH", { data });
  }
  if (!assigned(current)) {
    await apple("Attach to public TestFlight group", `/v1/betaGroups/${linked[0].id}/relationships/builds`, "POST", {
      data: [{ type: "builds", id }],
    });
    console.log("Public group gets build", target);
  }
  const fresh = await build(app);
  check(fresh?.item.id === id && assigned(fresh), "Waiting for public group assignment");
  if (external(fresh) === "READY_FOR_BETA_SUBMISSION" && !fresh.review) {
    const data = { type: "betaAppReviewSubmissions", relationships: buildLink(id) };
    const submission = await apple("Submit for beta review", "/v1/betaAppReviewSubmissions", "POST", { data });
    console.log("Submitted for TestFlight beta review", submission.data?.attributes?.betaReviewState);
  } else if (
    ["READY_FOR_BETA_TESTING", "BETA_APPROVED"].includes(external(fresh)) &&
    (!fresh.review || fresh.review.attributes.betaReviewState === "APPROVED")
  ) {
    const data = { type: "buildBetaNotifications", relationships: buildLink(id) };
    await apple("Start public beta testing", "/v1/buildBetaNotifications", "POST", { data });
    console.log("Testers notified of the approved build");
  } else {
    check(
      ["IN_BETA_TESTING", "IN_BETA_REVIEW", "WAITING_FOR_BETA_REVIEW"].includes(external(fresh)) ||
        ["WAITING_FOR_REVIEW", "IN_REVIEW"].includes(fresh.review?.attributes.betaReviewState),
      "Unexpected beta review state",
    );
  }
  await build(app);
}

await run(async () => {
  const mode = process.env.MODE;
  check(mode === "inspect" || mode === "external", "Unknown TestFlight action");
  const notes = mode === "inspect" ? [] : storeNotes("ios", version);
  const { data: apps } = await apple(
    "iOS app",
    `/v1/apps?filter[bundleId]=${bundle}&fields[apps]=primaryLocale,bundleId`,
  );
  check(apps.length === 1 && apps[0].attributes.bundleId === bundle, "Wrong iOS app");
  const app = apps[0].id;
  const all = await apple(
    "TestFlight groups",
    `/v1/betaGroups?filter[app]=${app}&fields[betaGroups]=${fields}&limit=200`,
  );
  check(!all.links?.next, "Incomplete TestFlight groups");
  console.log("TestFlight groups", JSON.stringify(counts(all.data)), "language", apps[0].attributes.primaryLocale);
  if (mode === "inspect") {
    await build(app);
    return;
  }
  await send(app, all.data, await processed(app), notes);
});
