//! The site's sounds and a call's ring on Linux (`this_mac` `sound`), played by the system's own player and never by
//! WebKitGTK's Web Audio: Ubuntu 22.04's holds the page for up to 4 s each time it wakes, and no sound of the app's may
//! depend on the media plugins the page has. The page draws the samples (packages/ui sfx) and sends them as they are;
//! the file around them is made here, so a player only ever reads a header of ours.

use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

/// The samples are mono, 16 bits, at this rate (`SAMPLE_RATE` in packages/ui sfx/synth.ts).
const RATE: u32 = 44_100;
/// Longer than any of the app's sounds (under 1.8 s): 3 s.
const MAX_BYTES: usize = RATE as usize * 2 * 3;
/// Sounds at once; one more is dropped, as a sound that comes late is worse than none.
const MAX_PLAYING: usize = 8;
/// A player still going then is stuck on its sound server.
const PLAYER_MOST: Duration = Duration::from_secs(6);

/// Whichever is there and can play, the first first: PulseAudio's, which PipeWire's PulseAudio side serves too (Debian
/// and Ubuntu install it with PulseAudio), PipeWire's (installed with PipeWire) and ALSA's.
const PLAYERS: [(&str, &[&str]); 3] =
    [("paplay", &["--client-name=agentes.chat", "--stream-name=agentes.chat"]), ("pw-play", &[]), ("aplay", &["-q"])];

/// The page's samples (base64), or none when they aren't a short sound's.
pub fn samples(base64: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    if base64.len() > MAX_BYTES.div_ceil(3) * 4 {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(base64).ok()?;
    (!bytes.is_empty() && bytes.len() % 2 == 0 && bytes.len() <= MAX_BYTES).then_some(bytes)
}

fn wav(samples: &[u8]) -> Vec<u8> {
    let length = samples.len() as u32;
    let mut out = Vec::with_capacity(44 + samples.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + length).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    // PCM, one channel.
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&RATE.to_le_bytes());
    out.extend_from_slice(&(RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&length.to_le_bytes());
    out.extend_from_slice(samples);
    out
}

/// Whether `player` is done with the sound: it played it, or it had its time.
fn played(player: &str, args: &[&str], file: &Path) -> bool {
    let child = Command::new(player)
        .args(args)
        .arg(file)
        // An AppImage's own libraries (its AppRun sets this), which would mix with the player's.
        .env_remove("LD_LIBRARY_PATH")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return false };
    let since = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if since.elapsed() < PLAYER_MOST => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return true;
            }
        }
    }
}

/// Plays the samples and comes back when they end: call it off the main thread. `dir`: the app's cache folder.
pub fn play(dir: &Path, samples: &[u8]) {
    static PLAYING: AtomicUsize = AtomicUsize::new(0);
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    if PLAYING.fetch_add(1, Ordering::Relaxed) < MAX_PLAYING {
        // A file: the one way every version of the three takes a sound.
        let file = dir.join(format!("sound-{}.wav", NEXT.fetch_add(1, Ordering::Relaxed)));
        let _ = std::fs::create_dir_all(dir);
        if std::fs::write(&file, wav(samples)).is_ok() {
            let _ = PLAYERS.iter().any(|(player, args)| played(player, args, &file));
            let _ = std::fs::remove_file(&file);
        }
    }
    PLAYING.fetch_sub(1, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    #[test]
    fn only_a_short_sound_is_taken_and_the_header_is_ours() {
        let b64 = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        assert_eq!(samples(&b64(&[1, 2, 3, 4])), Some(vec![1, 2, 3, 4]));
        assert_eq!(samples(""), None);
        assert_eq!(samples("not base64!"), None);
        assert_eq!(samples(&b64(&[1, 2, 3])), None, "half a sample");
        assert!(samples(&b64(&vec![0; MAX_BYTES])).is_some());
        assert_eq!(samples(&b64(&vec![0; MAX_BYTES + 2])), None);

        let file = wav(&[1, 2, 3, 4]);
        assert_eq!(file.len(), 48);
        assert_eq!((&file[..4], &file[8..16], &file[36..40]), (&b"RIFF"[..], &b"WAVEfmt "[..], &b"data"[..]));
        assert_eq!(file[4..8], 40u32.to_le_bytes());
        assert_eq!(file[24..28], RATE.to_le_bytes());
        assert_eq!(file[40..], [4, 0, 0, 0, 1, 2, 3, 4]);
    }

    #[cfg(unix)]
    #[test]
    fn a_player_that_is_missing_or_fails_leaves_the_sound_to_the_next() {
        let file = Path::new("/dev/null");
        assert!(!played("agentes-no-such-player", &[], file));
        assert!(!played("false", &[], file));
        assert!(played("true", &[], file));
    }
}
