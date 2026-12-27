// Google Play for one release bundle that android.yml uploaded from main (a draft on the internal track): checked
// against the signed bundle of that run, rolled out to the internal testers, then sent to production, which Google
// reviews before it publishes. `inspect` only reads.
import { check, publisher, run, storeNotes } from "./release-http.mjs";

const versionCode = Number(process.env.PLAY_VERSION_CODE);
const version = process.env.PLAY_VERSION;
check(Number.isInteger(versionCode) && versionCode > 0, "Expected the version code");
check(/^\d+\.\d+\.\d+$/.test(version ?? ""), "Expected the version, such as 0.1.28");

const holds = (release) => (release.versionCodes ?? []).map(Number).includes(versionCode);

async function status(play, track) {
  const { releases = [] } = await play(`Get ${track}`, `/tracks/${track}/releases`);
  const summary = releases.map((item) => ({
    state: item.releaseLifecycleState?.replace("RELEASE_LIFECYCLE_STATE_", ""),
    versions: item.activeArtifacts?.map((a) => Number(a.versionCode)) || [],
  }));
  console.log("Play", track, JSON.stringify(summary));
  return summary;
}

async function release(play, track, notes) {
  const digest = process.env.BUNDLE_SHA256;
  check(/^[a-f0-9]{64}$/.test(digest ?? ""), "Missing signed bundle checksum");
  const { id } = await play("Create Play edit", "/edits", "POST", {});
  check(id && /^[a-zA-Z0-9_-]+$/.test(id), "Unexpected edit ID");
  const root = `/edits/${id}`;
  let committed = false;
  try {
    const { bundles = [] } = await play("List Play bundles", `${root}/bundles`);
    const bundle = bundles.find((b) => Number(b.versionCode) === versionCode);
    check(bundle, `Play has no bundle ${versionCode}`);
    check(bundle.sha256?.toLowerCase() === digest, `Bundle ${versionCode} on Play isn't the build run's signed bundle`);
    console.log("Verified Play bundle", versionCode, "against the build run's signed bundle");
    const tracks = {};
    for (const name of ["internal", "production"]) {
      tracks[name] = await play(`Read ${name} track`, `${root}/tracks/${name}`);
      check(tracks[name].track === name, "Unexpected Play track");
      for (const rel of tracks[name].releases ?? []) {
        console.log("Play", name, rel.status, (rel.versionCodes ?? []).join(","));
        check(
          (rel.versionCodes ?? []).every((code) => Number(code) <= versionCode),
          `${name} has a newer version`,
        );
      }
    }
    if (tracks[track].releases?.find(holds)?.status === "completed") {
      console.log("Already released", track, versionCode);
      return;
    }
    if (track === "production") {
      check(tracks.internal.releases?.find(holds)?.status === "completed", "Release it to internal testers first");
    }
    const { listings = [] } = await play("Check listing languages", `${root}/listings`);
    const languages = new Set(listings.map((l) => l.language));
    const releaseNotes = notes
      .filter(([language]) => languages.has(language))
      .map(([language, text]) => ({ language, text }));
    // The whole track becomes this release: an older draft or rollout on it is replaced.
    const update = { name: `${version} (${versionCode})`, status: "completed", versionCodes: [String(versionCode)] };
    if (releaseNotes.length) update.releaseNotes = releaseNotes;
    const recorded = await play(`Set ${track}`, `${root}/tracks/${track}`, "PUT", { track, releases: [update] });
    check(
      recorded.track === track &&
        recorded.releases?.length === 1 &&
        recorded.releases[0].status === "completed" &&
        recorded.releases[0].versionCodes.length === 1 &&
        holds(recorded.releases[0]),
      "Unexpected Play release response",
    );
    const verified = await play(`Validate ${track}`, `${root}:validate`, "POST");
    check(verified.id === id, "Unexpected validated edit");
    console.log("Validated", track, versionCode);
    const result = await play(`Commit ${track}`, `${root}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, "POST");
    committed = true;
    check(result.id === id, "Unexpected committed edit");
    console.log("Committed", track, versionCode);
  } finally {
    if (!committed) await play("Discard incomplete edit", root, "DELETE").catch(() => {});
  }
}

await run(async () => {
  const mode = process.env.MODE;
  check(["inspect", "internal", "production"].includes(mode), "Unknown Play action");
  const notes = mode === "inspect" ? [] : storeNotes("android", version);
  const play = await publisher();
  await status(play, "internal");
  await status(play, "production");
  if (mode === "inspect") return;
  await release(play, "internal", notes);
  if (mode === "production") await release(play, "production", notes);
  await status(play, "internal");
  await status(play, "production");
});
