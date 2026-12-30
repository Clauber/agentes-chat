//! Parakeet TDT 0.6B v3 and Whisper tiny's language guess, on sherpa-onnx (CPU, int8), from the files the core
//! downloads (packages/engine/src/speech-local.ts names them).

use crate::audio::{pieces, Samples};
use sherpa_onnx::{
    OfflineRecognizer, OfflineRecognizerConfig, OfflineTransducerModelConfig,
    SpokenLanguageIdentification, SpokenLanguageIdentificationConfig,
    SpokenLanguageIdentificationWhisperConfig,
};
use std::path::Path;

/// Parakeet TDT 0.6B v3's languages, as Whisper names them.
pub const PARAKEET: [&str; 25] = [
    "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv", "mt",
    "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
];
/// Whisper hears language from its first 30 seconds.
const GUESS_SECONDS: f32 = 30.0;

pub struct Models {
    words: OfflineRecognizer,
    language: SpokenLanguageIdentification,
}

/// The files under the models folder, as the core lays them out.
pub const FILES: [&str; 6] = [
    "parakeet/encoder.int8.onnx",
    "parakeet/decoder.int8.onnx",
    "parakeet/joiner.int8.onnx",
    "parakeet/tokens.txt",
    "whisper/tiny-encoder.int8.onnx",
    "whisper/tiny-decoder.int8.onnx",
];

/// ONNX Runtime's CPU arena keeps all it has grown to for as long as the models are loaded, and it grows again when a
/// recording of another length doesn't fit in its pieces. Off, a recording's memory is free when it ends, as in
/// deploy/speech/server.py.
const SESSION: &str = "EnableCpuMemArena=0\n";

/// sherpa-onnx reads its session options from a file only (`cpu:<path>`), and exits if it can't: beside the models, the
/// one folder the core always gives us to write. One that can't be written costs memory, never the transcription.
fn provider(dir: &Path) -> String {
    let file = dir.join("session.cfg");
    let there = std::fs::read_to_string(&file).is_ok_and(|s| s == SESSION);
    if there || std::fs::write(&file, SESSION).is_ok() {
        format!("cpu:{}", file.to_string_lossy())
    } else {
        "cpu".into()
    }
}

fn path(dir: &Path, file: &str) -> Option<String> {
    Some(dir.join(file).to_string_lossy().into_owned())
}

impl Models {
    pub fn load(dir: &Path, threads: i32) -> Result<Models, String> {
        if let Some(missing) = FILES.iter().find(|f| !dir.join(f).is_file()) {
            return Err(format!("missing {missing}"));
        }
        let provider = provider(dir);
        let mut config = OfflineRecognizerConfig::default();
        config.model_config.transducer = OfflineTransducerModelConfig {
            encoder: path(dir, FILES[0]),
            decoder: path(dir, FILES[1]),
            joiner: path(dir, FILES[2]),
        };
        config.model_config.tokens = path(dir, FILES[3]);
        config.model_config.num_threads = threads;
        // Unsaid, sherpa-onnx loads the encoder once more, beside the one it keeps, to read its type from it.
        config.model_config.model_type = Some("nemo_transducer".into());
        config.model_config.provider = Some(provider.clone());
        let words = OfflineRecognizer::create(&config).ok_or("Parakeet didn't load")?;
        let language = SpokenLanguageIdentification::create(&SpokenLanguageIdentificationConfig {
            whisper: SpokenLanguageIdentificationWhisperConfig {
                encoder: path(dir, FILES[4]),
                decoder: path(dir, FILES[5]),
                tail_paddings: 0,
            },
            num_threads: threads,
            provider: Some(provider),
            ..Default::default()
        })
        .ok_or("Whisper tiny didn't load")?;
        Ok(Models { words, language })
    }

    /// The spoken language's code, from the first 30 seconds.
    pub fn guess(&self, audio: &Samples) -> String {
        let head = (GUESS_SECONDS * audio.rate as f32) as usize;
        let stream = self.language.create_stream();
        stream.accept_waveform(
            audio.rate as i32,
            &audio.samples[..audio.samples.len().min(head)],
        );
        self.language
            .compute(&stream)
            .map(|r| r.lang)
            .unwrap_or_default()
    }

    pub fn words(&self, audio: &Samples) -> String {
        pieces(&audio.samples, audio.rate, 15.0, 25.0)
            .into_iter()
            .filter_map(|piece| {
                let stream = self.words.create_stream();
                stream.accept_waveform(audio.rate as i32, piece);
                self.words.decode(&stream);
                stream.get_result().map(|r| r.text.trim().to_string())
            })
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
}
