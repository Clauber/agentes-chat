import { expect, test } from "bun:test";
import { loadVoiceConfig } from "./index";

const env = {
  VOICE_SERVICE_TOKEN: "s".repeat(32),
  VOICE_BRIDGE_TOKEN: "b".repeat(32),
  VOICE_TTS_URL: "http://127.0.0.1:9000/v1",
  VOICE_TTS_MODEL: "speech",
  VOICE_TTS_VOICES: "clear:feminine,warm:masculine",
  SPEECH_ENGINES: "local",
  LOCAL_SPEECH_URL: "http://127.0.0.1:9001/v1",
};
test("voice starts without database, application secret, or model keys", () => {
  const config = loadVoiceConfig({ ...env, DATABASE_URL: "invalid", VOICE_REPLY_API_KEY: "ignored" });
  expect(config.VOICE_SERVICE_PORT).toBe(7890);
  expect(config).not.toHaveProperty("DATABASE_URL");
  expect(config).not.toHaveProperty("VOICE_REPLY_API_KEY");
});
test("voice refuses missing speech and invalid media configuration by variable name", () => {
  expect(() => loadVoiceConfig({ ...env, VOICE_TTS_URL: "" })).toThrow("VOICE_TTS_URL");
  expect(() => loadVoiceConfig({ ...env, LOCAL_SPEECH_URL: "" })).toThrow("SPEECH_ENGINES");
  for (const ports of ["5000-4000", "5000-5000"])
    expect(() => loadVoiceConfig({ ...env, VOICE_MEDIA_PORTS: ports })).toThrow("VOICE_MEDIA_PORTS");
  expect(() => loadVoiceConfig({ ...env, VOICE_MEDIA_ADDRESS: "localhost" })).toThrow("VOICE_MEDIA_ADDRESS");
});
