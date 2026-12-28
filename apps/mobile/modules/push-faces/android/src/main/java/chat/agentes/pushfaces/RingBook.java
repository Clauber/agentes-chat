package chat.agentes.pushfaces;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/**
 * What an Android phone knows of the calls that ring it, and what each push of one does (ADR 0298, "An Android phone
 * rings by itself"): once per ring, never after its end, whichever of the two comes first. It touches nothing of
 * Android, and is Java, so that `test/ring-book.test.ts` runs it with a JDK alone; `CallRings` does what it says.
 */
public final class RingBook {
  /** How long the server rings someone. */
  static final long RING_MS = 45_000;

  /** A ring stays known this long past its end, for what comes late. */
  static final long KEPT_MS = 60_000;

  /**
   * A server that says no end pushes a ring again every 5 s for as long as it goes on: with none for this long, it
   * ended. One push may be lost.
   */
  static final long AGAIN_MS = 12_000;

  /**
   * Android ends a ring this long after the app would have, for a process that is gone. Never at the same moment: from
   * Android 15 that takes down whatever of the phone's notifications is next in time, the other call that rings too.
   */
  static final long LATE_MS = 2_000;

  /** What a push does here. `APP`: the open app hears it as any push, and rings by itself. */
  public enum Act { AS_TODAY, RING, APP, NOTHING }

  private static final class Ring {
    /** Its end. One whose pushes don't say it goes on from each to the next, never past this. */
    final long endsAt;
    final boolean again;
    long stopAt;
    boolean over;
    /** The system's notification rings for it. */
    boolean shown;
    /** Silenced on this phone: however its notification goes up again, it goes up quiet. */
    boolean silenced;

    Ring(long endsAt, boolean again) {
      this.endsAt = endsAt;
      this.again = again;
      this.stopAt = endsAt;
    }

    void pushed(long now) {
      if (again) stopAt = Math.min(now + AGAIN_MS, endsAt);
    }
  }

  private final Map<String, Ring> rings = new LinkedHashMap<>();

  /**
   * @param id the notification's id, which is the ring's own on a push that rings
   * @param line the ring whose place a missed call takes
   * @param ringId the ring a "ring over" names
   * @param inFront the app itself is on screen, unlocked
   */
  synchronized Act push(
      String kind, String id, String endsAt, String line, String ringId, boolean inFront, long now) {
    if ("call_ring_over".equals(kind)) {
      end(ringId, now);
      return Act.NOTHING;
    }
    if ("call_missed".equals(kind)) {
      end(line, now);
      return Act.AS_TODAY;
    }
    if (!"call_incoming".equals(kind) || empty(id)) return Act.AS_TODAY;
    forget(now);
    boolean again = empty(endsAt);
    Ring ring = rings.get(id);
    if (ring == null) {
      ring = new Ring(again ? now + RING_MS : stopAt(endsAt, now), again);
      rings.put(id, ring);
    } else if (!again || !ring.again || ring.over) {
      return Act.NOTHING;
    }
    ring.pushed(now);
    if (ring.shown) return Act.NOTHING;
    return inFront ? Act.APP : Act.RING;
  }

  /** This phone's clock may be off: a time it reads as past, or as too far, is one ring's length from now. */
  static long stopAt(String endsAt, long now) {
    long left = -1;
    try {
      SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
      iso.setTimeZone(TimeZone.getTimeZone("UTC"));
      left = iso.parse(endsAt).getTime() - now;
    } catch (ParseException e) {
      // Not a time: a whole ring.
    }
    return now + (left > 0 && left < RING_MS ? left : RING_MS);
  }

  /** That ring is over here. True when it was going on, so a second press or push of its end does nothing. */
  synchronized boolean end(String id, long now) {
    if (empty(id)) return false;
    forget(now);
    Ring ring = rings.get(id);
    if (ring == null) {
      ring = new Ring(now + RING_MS, false);
      ring.over = true;
      rings.put(id, ring);
      return false;
    }
    boolean was = up(ring, now);
    ring.over = true;
    ring.shown = false;
    return was;
  }

  synchronized boolean isUp(String id, long now) {
    Ring ring = rings.get(id);
    return ring != null && up(ring, now);
  }

  /** How long it still rings (ms). */
  synchronized long left(String id, long now) {
    Ring ring = rings.get(id);
    return ring != null && up(ring, now) ? ring.stopAt - now : 0;
  }

  /** After how long Android itself is to take its notification down (ms): past its end, whatever the pushes do. */
  synchronized long lasts(String id, long now) {
    Ring ring = rings.get(id);
    return ring != null ? Math.max(ring.endsAt - now, 0) + LATE_MS : 1;
  }

  /** It goes on from push to push, and only this app's own process can end it when they stop. */
  synchronized boolean goesByPushes(String id) {
    Ring ring = rings.get(id);
    return ring != null && ring.again;
  }

  /**
   * The system's notification is to ring for it from here on. True once: of several pushes that came together each was
   * told to ring, and Android stops the sound for good of one posted twice within a second.
   */
  synchronized boolean goesUp(String id, long now) {
    Ring ring = rings.get(id);
    if (ring == null || !up(ring, now) || ring.shown) return false;
    ring.shown = true;
    return true;
  }

  /** The system's notification rings for it no longer: the open app's own ring screen took over, or it isn't there. */
  synchronized void gone(String id) {
    Ring ring = rings.get(id);
    if (ring != null) ring.shown = false;
  }

  /** That ring goes on here without a sound, to its end. */
  synchronized void silenced(String id) {
    Ring ring = rings.get(id);
    if (ring != null) ring.silenced = true;
  }

  synchronized boolean isSilenced(String id) {
    Ring ring = rings.get(id);
    return ring != null && ring.silenced;
  }

  /**
   * The rings still marked as shown whose time is past, each named once. Also those a process that is gone showed: up to
   * Android 11 the notification outlives it.
   */
  synchronized List<String> lapsed(long now) {
    List<String> out = new ArrayList<>();
    for (Map.Entry<String, Ring> e : rings.entrySet()) {
      Ring ring = e.getValue();
      if (!ring.shown || up(ring, now)) continue;
      ring.shown = false;
      out.add(e.getKey());
    }
    return out;
  }

  /** The app left the screen, and its ring screen's sound with it: these go on as the system's notification. */
  synchronized List<String> goOn(long now) {
    List<String> out = new ArrayList<>();
    for (Map.Entry<String, Ring> e : rings.entrySet())
      if (up(e.getValue(), now) && !e.getValue().shown) out.add(e.getKey());
    return out;
  }

  /** The rings the system's notification rings for now. */
  synchronized List<String> showing(long now) {
    List<String> out = new ArrayList<>();
    for (Map.Entry<String, Ring> e : rings.entrySet())
      if (up(e.getValue(), now) && e.getValue().shown) out.add(e.getKey());
    return out;
  }

  /** Kept through the app's process going away between a ring and its end. */
  synchronized String saved() {
    StringBuilder out = new StringBuilder();
    for (Map.Entry<String, Ring> e : rings.entrySet()) {
      Ring r = e.getValue();
      out.append(e.getKey()).append(' ').append(r.stopAt).append(' ').append(r.over).append(' ').append(r.shown);
      out.append(' ').append(r.again).append(' ').append(r.endsAt).append(' ').append(r.silenced);
      out.append('\n');
    }
    return out.toString();
  }

  static RingBook read(String saved) {
    RingBook book = new RingBook();
    for (String line : saved.split("\n")) {
      String[] parts = line.split(" ");
      if (parts.length != 7) continue;
      try {
        Ring ring = new Ring(Long.parseLong(parts[5]), Boolean.parseBoolean(parts[4]));
        ring.stopAt = Long.parseLong(parts[1]);
        ring.over = Boolean.parseBoolean(parts[2]);
        ring.shown = Boolean.parseBoolean(parts[3]);
        ring.silenced = Boolean.parseBoolean(parts[6]);
        book.rings.put(parts[0], ring);
      } catch (NumberFormatException e) {
        // Not ours to read: as if never heard.
      }
    }
    return book;
  }

  /**
   * Whether Android takes the ring in its call style (from Android 12). It throws at one with no full-screen intent, or
   * whose app doesn't ask for full screen in its manifest; asked for and withheld by the person or Google (from Android
   * 14), it takes it as a banner.
   */
  static boolean callStyle(int sdk, boolean asked) {
    return sdk >= 31 && asked;
  }

  /**
   * Whether the ring is a foreground service's notification (`RingService`), with no full screen asked for: the only
   * other way to a call's own style, without which a ring from Android 16 is no ringtone, and any notification's sound
   * ends it. Android freezes a process with no such service some 10 s after the push, if it ever showed a screen. So from
   * Android 14, which doesn't tell a frozen one that the phone was unlocked (`CallRings.unlocked`). And from Android 12
   * one that goes on by its pushes: frozen, the app couldn't stop it.
   */
  static boolean byService(int sdk, boolean asked, boolean byPushes) {
    return !asked && (sdk >= 34 || sdk >= 31 && byPushes);
  }

  /**
   * Whether the ring says it is an alarm. From Android 15 a notification is lowered or muted, to its end, when others of
   * its app sounded within a minute; alarms are spared, calls are not. In Do Not Disturb it is a call, by whose rules
   * it is let through or not.
   */
  static boolean asAlarm(int sdk, boolean doNotDisturb) {
    return sdk >= 35 && !doNotDisturb;
  }

  /** Android mutes, to its end, what an app posts within a second of its last sound. This is a bit more. */
  static final long HUSH_MS = 1_500;

  /** A ring that is to sound does within this long of going up, on a slow phone too. */
  static final long PLAYS_MS = 5_000;

  /**
   * Whether the person silenced a ring that is up, from Android 11, where the app isn't told of the volume key, nor of
   * the opened shade, which silences too: it sees only that nothing plays. That says nothing on a phone, or a channel,
   * that makes no sound, nor while the app itself keeps it quiet.
   *
   * @param sinceHush since the app took down a ring whose place others take `HUSH_MS` later (ms)
   */
  static boolean silencedByHand(boolean hasSound, boolean plays, long upFor, long sinceHush) {
    return hasSound && !plays && upFor >= PLAYS_MS && sinceHush >= HUSH_MS;
  }

  /**
   * Whether a ring that went up this long ago sounds, or is about to, though nothing is heard yet: Android keeps mute
   * what is posted after it. In doubt it does: a call heard again is a lesser fault than one never heard.
   */
  static boolean mayPlay(long upFor, boolean silenced, boolean behind) {
    return upFor < PLAYS_MS && !silenced && !behind;
  }

  /** How long a ring waits (ms), so as not to be muted by the notification the app posted this long ago. */
  static long waits(long sinceLast) {
    return sinceLast >= 0 && sinceLast < HUSH_MS ? HUSH_MS - sinceLast : 0;
  }

  /** What the app knows of a ring's sound: Android tells it how many ringtones play on the phone, never whose. */
  enum Sound { AWAITED, ITS, UNSURE }

  /**
   * As `ringtones` play now, for a ring up for `upFor` (ms). Its own is the one that began alone just after it went up,
   * for as long as it plays alone and without a break. After one the person may have silenced it, and what is heard then
   * be the phone's own call, or another app's.
   */
  static Sound heard(Sound was, int ringtones, long upFor) {
    if (was == Sound.AWAITED && ringtones == 0) return was;
    boolean may = was == Sound.ITS || was == Sound.AWAITED && upFor < PLAYS_MS;
    return may && ringtones == 1 ? Sound.ITS : Sound.UNSURE;
  }

  /**
   * Whether a ring can come up over a phone just unlocked by being posted again, its sound going on through it. Not up
   * to Android 12, which ends or restarts it. Not unless its own sound is heard for sure: Android doesn't tell of a volume
   * key, and would sound a silenced one again. Not one of two, as either may be the one that sounds, nor within the second
   * in which it mutes what is posted twice.
   *
   * @param rings how many ring
   * @param since how long ago this one went up, or anything else of the app's (ms)
   */
  static boolean comesUpAgain(int sdk, Sound sound, int rings, long since) {
    return sdk >= 33 && sound == Sound.ITS && rings == 1 && since >= HUSH_MS;
  }

  /**
   * Whether a ring with no call style is a message of its caller's conversation: from Android 15, for 2 min after a
   * restart, a change of user or the end of airplane mode, a notification that is neither has no banner and no sound.
   */
  static boolean asConversation(int sdk) {
    return sdk >= 35;
  }

  /**
   * Whether a call may ring over the lock screen, and one answered there go on over it: from Android 10 that needs the
   * full-screen permission.
   */
  static boolean overLock(int sdk, boolean asked) {
    return sdk < 29 || asked;
  }

  /** Whether any message cuts off a ring that isn't the service's: that one is no ringtone, for want of a call's style. */
  static boolean cutByMessages(int sdk) {
    return sdk >= 36;
  }

  /** What an Answer waiting for the lock screen to go does each time it looks at the phone. */
  enum Look { OPEN, AGAIN, LEAVE }

  /** A lock screen that was going already as Answer was pressed is gone within this long. */
  static final long GOES_MS = 5_000;

  /** Android says that the lock screen is gone, if it does, within this long of the phone being unlocked. */
  static final long SAYS_MS = 1_000;

  /**
   * The app opens as Android says the lock screen is gone, or without its word on a phone unlocked for `SAYS_MS`: never
   * on a locked one. One locked still after `GOES_MS` is looked at no more, and Android's word alone opens the app.
   *
   * @param unlockedFor since when it is seen unlocked (ms), negative while locked
   */
  static Look look(long unlockedFor, long waited) {
    if (unlockedFor >= SAYS_MS) return Look.OPEN;
    return unlockedFor >= 0 || waited < GOES_MS ? Look.AGAIN : Look.LEAVE;
  }

  private static boolean up(Ring ring, long now) {
    return !ring.over && now < ring.stopAt;
  }

  private static boolean empty(String s) {
    return s == null || s.isEmpty();
  }

  private void forget(long now) {
    // A clock set back leaves none behind for good either.
    rings.values().removeIf(r -> now > r.stopAt + KEPT_MS || r.stopAt > now + RING_MS + KEPT_MS);
  }
}
