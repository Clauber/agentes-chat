import { afterEach, expect, test } from "bun:test";
import type { SpeechEngine, SpeechProviderId } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { acceptVoiceClip, createChannel, setAiSharing, transcribeVoiceClip, withSharingAsked } from "../src";
import { type Fixture, setup } from "./fixtures";

/** A recording between people, from a phone that asks (ADR 0346). */

let f: Fixture;
afterEach(() => f.close());

test("between people a phone's recording goes with no question, and no AI company hears it without the yes", async () => {
  f = await setup();
  const heardBy: string[] = [];
  const engine = (id: SpeechProviderId): SpeechEngine => ({
    id,
    model: "fake",
    nanoUsdPerHour: 0,
    minBilledSeconds: 0,
    file: async () => {
      heardBy.push(id);
      return { text: "lunch at noon" };
    },
  });
  const team = await createChannel(f.db, f.owner.id, f.org.id, { name: "people", visibility: "public" });
  const send = async (engines: SpeechEngine[], fromPhone: boolean) => {
    const deps = {
      db: f.db,
      pubsub: f.pubsub,
      blobs: f.artifactDeps.blobs,
      engines: () => engines,
      limits: null,
      retentionDays: 90,
    };
    const take = {
      audio: new Uint8Array([1, 2, 3, 4]),
      contentType: "audio/mp4",
      durationMs: 3000,
      peaks: [],
      clientId: crypto.randomUUID(),
    };
    const { clipId } = await withSharingAsked(fromPhone, () =>
      acceptVoiceClip(deps, f.owner.id, f.org.id, team.id, take),
    );
    await transcribeVoiceClip(deps, clipId, { finalAttempt: false });
    const [clip] = await f.db.select().from(schema.voiceClips).where(eq(schema.voiceClips.id, clipId));
    return clip?.status;
  };

  expect(await send([engine("groq")], true)).toBe("sent");
  expect(heardBy).toEqual([]);
  // The server's own engine is nobody else's, and the web asks nothing.
  await send([engine("groq"), engine("local")], true);
  await send([engine("groq")], false);
  expect(heardBy).toEqual(["local", "groq"]);
  await setAiSharing(f.db, f.owner.id, true);
  await send([engine("groq")], true);
  expect(heardBy).toEqual(["local", "groq", "groq"]);
});
