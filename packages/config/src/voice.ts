import { z } from "zod";
import { ConfigError } from "./index";
import { configSchema } from "./schema";

const voiceSchema = configSchema
  .pick({
    VOICE_SERVICE_PORT: true,
    VOICE_SERVICE_TOKEN: true,
    VOICE_BRIDGE_URL: true,
    VOICE_BRIDGE_TOKEN: true,
    VOICE_MEDIA_ADDRESS: true,
    VOICE_MEDIA_PORTS: true,
    VOICE_TTS_URL: true,
    VOICE_TTS_API_KEY: true,
    VOICE_TTS_MODEL: true,
    VOICE_TTS_VOICES: true,
    SPEECH_ENGINES: true,
    ASSEMBLYAI_API_KEY: true,
    ELEVENLABS_API_KEY: true,
    SONIOX_API_KEY: true,
    GROQ_API_KEY: true,
    OPENAI_SPEECH_API_KEY: true,
    DEEPINFRA_API_KEY: true,
    LOCAL_SPEECH_URL: true,
    LOCAL_SPEECH_MODEL: true,
    LOCAL_SPEECH_API_KEY: true,
    LOCAL_SPEECH_WARM: true,
  })
  .extend({
    VOICE_SERVICE_TOKEN: z.string().min(32),
    VOICE_BRIDGE_TOKEN: z.string().min(32),
    VOICE_TTS_URL: z.url(),
    VOICE_TTS_MODEL: z.string().min(1),
    VOICE_TTS_VOICES: configSchema.shape.VOICE_TTS_VOICES.unwrap(),
  });

export type VoiceConfig = z.infer<typeof voiceSchema>;

/** Parses only the voice process's variables, without database or model credentials. */
export function loadVoiceConfig(env: Record<string, string | undefined> = process.env): VoiceConfig {
  const raw = Object.fromEntries(Object.keys(voiceSchema.shape).map((key) => [key, env[key] || undefined]));
  const result = voiceSchema.safeParse(raw);
  if (!result.success) throw new ConfigError(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const c = result.data;
  if (c.VOICE_SERVICE_TOKEN === c.VOICE_BRIDGE_TOKEN)
    throw new ConfigError(["VOICE_BRIDGE_TOKEN must differ from VOICE_SERVICE_TOKEN"]);
  const sources: Record<string, string | undefined> = {
    assemblyai: c.ASSEMBLYAI_API_KEY,
    elevenlabs: c.ELEVENLABS_API_KEY,
    soniox: c.SONIOX_API_KEY,
    groq: c.GROQ_API_KEY,
    openai: c.OPENAI_SPEECH_API_KEY,
    deepinfra: c.DEEPINFRA_API_KEY,
    local: c.LOCAL_SPEECH_URL,
  };
  const selected =
    c.SPEECH_ENGINES?.split(",")
      .map((v) => v.trim())
      .filter(Boolean) ?? Object.keys(sources);
  if (selected.some((v) => !(v in sources))) throw new ConfigError(["SPEECH_ENGINES contains an unknown engine"]);
  if (!selected.some((v) => sources[v]))
    throw new ConfigError(["SPEECH_ENGINES needs a configured speech key or LOCAL_SPEECH_URL"]);
  return c;
}
