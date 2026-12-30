package chat.agentes.pushfaces

import android.Manifest
import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Parcelable
import android.os.SystemClock
import android.provider.Settings
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import chat.agentes.callservice.CallService
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.NotificationResponse
import expo.modules.notifications.notifications.model.RemoteNotificationContent
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoHandlingDelegate
import org.json.JSONObject
import java.util.Date
import java.util.concurrent.CopyOnWriteArraySet
import expo.modules.notifications.notifications.model.Notification as ExpoNotification

/**
 * A call that rings this phone with the app away (ADR 0298, "An Android phone rings by itself"): `RingBook` decides,
 * this does it. The ring is one notification that Android itself keeps sounding (`FLAG_INSISTENT`, on a channel whose
 * sound is the phone's ringtone), so silent mode, Do Not Disturb, a normal phone call and the volume are Android's to
 * follow, and with the app's process gone it is Android that stops it (`setTimeoutAfter`). Android 7 can't, so there it
 * sounds once. Where that isn't enough to be heard, the notification is a foreground service's (`RingBook.byService`),
 * to which Android gives no time: `RingService` stops it. A server that says no end pushes the ring again and again:
 * nothing is posted anew then, and the ring stops once they do.
 *
 * A ring is handed around as its push's data (strings alone): it crosses to a `PendingIntent` and back whole, where
 * some versions of Android lose any class of the app's own.
 */
internal object CallRings {
  const val CHANNEL = "calls_ring"

  /** Where a call's page comes back from (`comeBack`): full screen takes a channel that matters, this one without a sound. */
  private const val BACK_CHANNEL = "calls_back"
  private const val BACK_MS = 5_000L

  /** What brings a ring up as the phone is unlocked where its own notification can't be (`unlocked`): without a sound. */
  private const val BANNER_CHANNEL = "calls_banner"

  /** Android keeps a banner up for some 5 s. */
  const val BANNER_MS = 8_000L

  /** The channel the app makes for calls pushed again and again (`ensureCallsChannel`), and its sound there. */
  private const val OLD_CHANNEL = "calls"
  private const val ANSWER = "answer"
  /** Android says the process has left the screen this long after its last activity did, and a bit more. */
  private const val COVER_MS = 1_000L
  private const val LOOK_MS = 200L

  /** Android shows a posted notification within this long, its word on the service included. */
  private const val COMES_MS = 10_000L
  /** From Android 16 an update of a ring that says it already alerted stops its vibration as well as its sound. */
  private const val UPDATE_STOPS_BOTH = 36
  private const val KEPT_IN = "chat.agentes.call_rings"
  private const val KEPT_AS = "rings"
  private const val THEME = "theme"
  private const val WORD = "word."
  private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
  private val VIBRATION = longArrayOf(0, 1000, 1000)

  /** What a ring's sound counts as: from Android 16 a ringtone's only in a call's style. */
  private val NOTICES = setOf(
    AudioAttributes.USAGE_NOTIFICATION_RINGTONE,
    AudioAttributes.USAGE_NOTIFICATION,
    AudioAttributes.USAGE_NOTIFICATION_EVENT,
  )

  /** `anew`: posted again only to be quiet, it comes up over nothing. */
  private class Posted(val built: Notification, val data: Map<String, String>, val from: Sender, var anew: Boolean) {
    /** Up as the service's own notification (`numberOf`), not under the ring's id. */
    var served = false

    /** When it last went up, or was asked to (`elapsedRealtime`). */
    var at = SystemClock.elapsedRealtime()

    /** Another sounded as it went up, and kept it mute: it had no sound to silence. Nor has one that isn't up yet. */
    var behind = true

    /** Whether what is heard is this ring's own (`hear`). */
    var sound = RingBook.Sound.UNSURE
  }

  private var book: RingBook? = null
  private var watching = false
  private val heard = HashMap<String, Map<String, String>>()
  private val posted = HashMap<String, Posted>()

  /** When the app last posted a notification that isn't a ring. */
  @Volatile private var saidAt = -RingBook.HUSH_MS
  fun said() {
    saidAt = SystemClock.elapsedRealtime()
  }

  /** When the app last took a ring down with others to post anew: until they are, nothing plays because of the app. */
  private var hushedAt = -RingBook.HUSH_MS

  /** Hears each ring that ended, by its id: the full-screen ring closes. */
  val ended = CopyOnWriteArraySet<(String) -> Unit>()

  /** The app's own code, while it runs, hears each ring a push or the lock screen ended. */
  @Volatile var tellApp: ((Map<String, String>) -> Unit)? = null

  private var overLock: Activity? = null
  private var uncovered = -COVER_MS

  // ── A push ────────────────────────────────────────────────────────────────

  fun dataOf(notification: ExpoNotification): Map<String, String>? =
    (notification.notificationRequest.trigger as? FirebaseNotificationTrigger)?.remoteMessage?.data

  private fun bodyOf(data: Map<String, String>) = runCatching { JSONObject(data["body"] ?: "{}") }.getOrDefault(JSONObject())

  private fun JSONObject.id(key: String) = optString(key).takeIf { ID.matches(it) }

  /** The ring's id: also its notification's, as every push of it names it. */
  fun idOf(data: Map<String, String>): String? = bodyOf(data).id("notificationId")

  fun isRing(data: Map<String, String>?): Boolean {
    val body = bodyOf(data ?: return false)
    return body.optString("kind") == "call_incoming" && body.id("notificationId") != null
  }

  /** What this push does. A ring's end, and a missed call's ring, are over by the time this answers. */
  fun push(context: Context, notification: ExpoNotification): RingBook.Act {
    val data = dataOf(notification) ?: return RingBook.Act.AS_TODAY
    val body = bodyOf(data)
    val kind = body.optString("kind")
    val over = if (kind == "call_ring_over") body.id("ringId") else if (kind == "call_missed") body.id("line") else null
    if (over != null) {
      end(context, over)
      tell(body, over)
    }
    val act = synchronized(this) {
      val id = body.id("notificationId")
      keep(context) {
        // Pushed again, one whose notification went with the app's process rings on. Not one that is on its way still.
        val comes = posted[id]?.let { SystemClock.elapsedRealtime() - it.at < COMES_MS } ?: false
        if (id != null && goesByPushes(id) && !comes && !CallRings.isUp(context, id)) gone(id)
        push(kind, id, body.optString("endsAt"), body.id("line"), body.id("ringId"), inFront(), now())
      }.also { if (id != null && (it == RingBook.Act.APP || it == RingBook.Act.RING)) heard[id] = data }
    }
    if (act == RingBook.Act.APP || act == RingBook.Act.RING) watch(context)
    // Pushed again: it goes on for longer.
    if (act == RingBook.Act.NOTHING && over == null) RingService.start(context)
    return act
  }

  /** A ring or a call over the lock screen comes in front, or leaves: the app itself isn't there then. */
  @Synchronized
  fun cover(activity: Activity, on: Boolean) {
    if (on) {
      overLock = activity
    } else if (overLock === activity) {
      overLock = null
      uncovered = SystemClock.elapsedRealtime()
    }
  }

  /** The app itself is on screen, so its own code hears its pushes. */
  @Synchronized
  fun inFront() =
    overLock == null && SystemClock.elapsedRealtime() - uncovered > COVER_MS &&
      ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

  /** The ring's own screen in the app went quiet as the app left: the notification takes it from there. */
  private fun watch(context: Context) {
    synchronized(this) {
      if (watching) return
      watching = true
    }
    val app = context.applicationContext
    val leaves = object : DefaultLifecycleObserver {
      override fun onStop(owner: LifecycleOwner) {
        val on = synchronized(this@CallRings) { bookOf(app).goOn(now()).mapNotNull { heard[it] } }
        for (data in on) NotificationsService.present(app, expoNotification(data))
      }
    }
    Handler(Looper.getMainLooper()).post { ProcessLifecycleOwner.get().lifecycle.addObserver(leaves) }
  }

  // ── The notification ──────────────────────────────────────────────────────

  /** Rings: `built` is what expo-notifications made of the push, whose tap, icon and data stay. `quiet`: only shows. */
  fun ring(context: Context, data: Map<String, String>, built: Notification, quiet: Boolean) {
    val id = idOf(data) ?: return
    val from = callerOf(data, built)
    // Before the lock: a photo may take a moment, and the ring's end mustn't wait for it.
    Faces.soon(context, from)
    ensureChannel(context)
    SystemClock.sleep(RingBook.waits(SystemClock.elapsedRealtime() - saidAt))
    synchronized(this) {
      if (!keep(context) { goesUp(id, now()) }) return
      heard[id] = data
      if (quiet) keep(context) { silenced(id) }
      posted[id] = Posted(built, data, from, anew = bookOf(context).isSilenced(id))
      show(context, id)
    }
    RingService.start(context)
  }

  /**
   * Stops the sound and the vibration of what rings, which stays up to answer: a call begins on this phone, or a volume
   * key where Android doesn't do it by itself (`RingService`).
   */
  @Synchronized
  fun silence(context: Context) {
    for ((id, it) in posted) {
      if (bookOf(context).isSilenced(id) || !isUp(context, id)) continue
      keep(context) { silenced(id) }
      it.sound = RingBook.Sound.UNSURE
      // Before Android 16 an update stops the sound alone, never the vibration: only its going does both.
      it.anew = it.served || Build.VERSION.SDK_INT < UPDATE_STOPS_BOTH
      if (it.anew) takeDown(context, id)
      post(context, id)
    }
  }

  /**
   * The full-screen page turned to this ring as another ended. Android would keep its banner over that page to its end:
   * posted again there it asks for no full screen (`dress`), and the banner goes, which an update without a sound leaves
   * up. Nothing to do for one that `putAway` had posted anew by then.
   */
  fun turned(context: Context, id: String) {
    val then = SystemClock.elapsedRealtime()
    Handler(Looper.getMainLooper()).postDelayed({
      synchronized(this) {
        val it = posted[id]?.takeIf { it.at < then } ?: return@postDelayed
        if ((overLock as? RingActivity)?.ring != id || !isUp(context, id)) return@postDelayed
        if (!bookOf(context).isSilenced(id)) return@postDelayed show(context, id)
        it.anew = true
        takeDown(context, id)
        post(context, id)
      }
    }, RingBook.HUSH_MS)
  }

  /**
   * Posts anew what went up from `since` on, before `then`: another sound ended its own (`RingService.cut`), or kept it
   * from starting (`putAway`). Never sooner than `HUSH_MS` after it went up: Android would silence it for good.
   */
  @Synchronized
  fun again(context: Context, then: Long, since: Long = 0) {
    for ((id, it) in posted) {
      if (it.at in since until then && !bookOf(context).isSilenced(id) && isUp(context, id)) show(context, id)
    }
  }

  /**
   * The phone was unlocked at `then`, and what rang while it was locked comes up over what is there: Android showed it
   * on the lock screen at most. A ring that sounds for sure is posted again, which leaves its sound as it is. Any other,
   * silenced or on a silent phone, is left alone, and a second notification without a sound comes up for it
   * (`BANNER_MS`): a phone that vibrates goes on, and one silenced stays so. Not over the ring's own page, nor the app's
   * own ring screen, nor an Answer already pressed.
   */
  @Synchronized
  fun unlocked(context: Context, then: Long) {
    if (overLock != null || inFront()) return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel = notices(context).getNotificationChannel(CHANNEL) ?: return
    if (channel.importance < NotificationManager.IMPORTANCE_HIGH) return
    hear(context.getSystemService(AudioManager::class.java).activePlaybackConfigurations)
    val ids = bookOf(context).showing(now()).filter { isUp(context, it) }
    for (id in ids) {
      val it = posted[id] ?: continue
      if (it.at > then) continue
      val since = SystemClock.elapsedRealtime() - maxOf(it.at, saidAt)
      if (RingBook.comesUpAgain(Build.VERSION.SDK_INT, it.sound, ids.size, since)) show(context, id) else raise(context, id, it)
    }
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun raise(context: Context, id: String, it: Posted) {
    val name = context.getString(androidx.core.R.string.call_notification_incoming_text)
    val channel = NotificationChannel(BANNER_CHANNEL, name, NotificationManager.IMPORTANCE_HIGH)
    channel.setSound(null, null)
    channel.enableVibration(false)
    notices(context).createNotificationChannel(channel)
    val banner = Notification.Builder.recoverBuilder(context, dress(context, id, it, plain = true))
      .setChannelId(BANNER_CHANNEL)
      .setGroup(bannerOf(id))
      .setGroupAlertBehavior(Notification.GROUP_ALERT_ALL)
      .setOnlyAlertOnce(false)
      .setLocalOnly(true)
      .build()
    banner.flags = banner.flags and Notification.FLAG_INSISTENT.inv()
    notices(context).notify(bannerOf(id), 0, banner)
  }

  /** The rings alone stay, in the notifications. */
  @Synchronized
  fun lower(context: Context) {
    for (id in posted.keys) notices(context).cancel(bannerOf(id), 0)
  }

  private fun bannerOf(id: String) = "$id:banner"

  /** A ringtone sounds on this phone. */
  @RequiresApi(Build.VERSION_CODES.O)
  fun sounds(audio: AudioManager) = ringtones(audio.activePlaybackConfigurations) > 0

  @RequiresApi(Build.VERSION_CODES.O)
  private fun ringtones(playing: List<AudioPlaybackConfiguration>) =
    playing.count { it.audioAttributes.usage == AudioAttributes.USAGE_NOTIFICATION_RINGTONE }

  /** What plays on this phone, each time it changes (`RingService`): whether a ring's own sound is still in it. */
  @RequiresApi(Build.VERSION_CODES.O)
  @Synchronized
  fun hear(playing: List<AudioPlaybackConfiguration>) {
    val now = SystemClock.elapsedRealtime()
    for (it in posted.values) it.sound = RingBook.heard(it.sound, ringtones(playing), now - it.at)
  }

  /** The phone and the ring's channel make a sound. */
  @RequiresApi(Build.VERSION_CODES.O)
  private fun hasSound(context: Context) =
    context.getSystemService(AudioManager::class.java).ringerMode == AudioManager.RINGER_MODE_NORMAL &&
      notices(context).getNotificationChannel(CHANNEL)?.sound != null

  /** Any notification sounds on this phone. */
  private fun plays(context: Context) = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
    context.getSystemService(AudioManager::class.java).activePlaybackConfigurations
      .any { it.audioAttributes.usage in NOTICES }

  /** Whether another ring keeps this one mute as it goes up: a sound just posted takes a moment to be heard. */
  private fun isBehind(context: Context, id: String): Boolean {
    val now = SystemClock.elapsedRealtime()
    return plays(context) || posted.any { (other, it) ->
      other != id && RingBook.mayPlay(now - it.at, bookOf(context).isSilenced(other), it.behind)
    }
  }

  /** It goes up, and its sound is awaited, unless that goes on from before. */
  private fun awaitSound(context: Context, id: String, it: Posted) {
    if (it.sound == RingBook.Sound.ITS) return
    it.behind = isBehind(context, id)
    val may = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !it.behind && hasSound(context)
    it.sound = if (may) RingBook.Sound.AWAITED else RingBook.Sound.UNSURE
  }

  /**
   * Has the book know what the person silenced without the app being told (`RingBook.silencedByHand`), of every ring or
   * of `only` one. `declined`: they just declined a call, from the opened shade maybe, which silenced it: one that had
   * no sound yet is to have it now.
   */
  private fun markSilenced(context: Context, declined: Boolean = false, only: String? = null) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val hasSound = hasSound(context)
    val plays = plays(context)
    val now = SystemClock.elapsedRealtime()
    for ((id, it) in posted) {
      if (only != null && id != only || declined && it.behind) continue
      if (!RingBook.silencedByHand(hasSound, plays, now - it.at, now - hushedAt)) continue
      keep(context) { silenced(id) }
    }
  }

  /**
   * These rings are over: their notifications go. Android kept mute what rang after them, and decides again only as it
   * is posted. Not what rang before, which had its sound, nor what the person silenced.
   */
  private fun putAway(context: Context, ids: List<String>, declined: Boolean = false) {
    // One that is gone already took its sound with it: that nothing plays says no more then.
    if (ids.any { isUp(context, it) }) markSilenced(context, declined)
    // One the book alone knows of, from before the app's process went, kept nothing mute.
    val since = ids.mapNotNull { posted.remove(it)?.at ?: if (isUp(context, it)) 0L else null }.minOrNull()
    for (id in ids) takeDown(context, id)
    if (since == null) return
    if (posted.none { (id, it) -> it.at >= since && !bookOf(context).isSilenced(id) }) return
    val then = SystemClock.elapsedRealtime()
    hushedAt = then
    val audio = context.getSystemService(AudioManager::class.java)
    Handler(Looper.getMainLooper()).postDelayed({
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !sounds(audio)) again(context, then, since)
    }, RingBook.HUSH_MS)
  }

  /** Its notification is there still: one the person swiped away never comes back. */
  fun isUp(context: Context, id: String) =
    notices(context).activeNotifications.any { it.tag == id || it.tag == null && it.id == numberOf(id) }

  /** The ring's notification as `RingService`'s own, which Android gives no tag. */
  fun numberOf(id: String) = id.hashCode() or 1

  @Synchronized
  fun takeDown(context: Context, id: String) {
    RingService.drop(id)
    notices(context).cancel(numberOf(id))
    notices(context).cancel(id, 0)
    notices(context).cancel(bannerOf(id), 0)
  }

  /** Another call that rings here, for the full-screen ring to show once its own ended. */
  @Synchronized
  fun next(context: Context): Map<String, String>? =
    bookOf(context).showing(now()).firstNotNullOfOrNull { id -> posted[id]?.takeIf { isUp(context, id) }?.data }

  /** The app's own ring screen sounds from here on: the notification goes, the ring doesn't. */
  @Synchronized
  fun here(context: Context, id: String) {
    posted.remove(id)
    if (id in bookOf(context).showing(now())) takeDown(context, id)
    keep(context) { gone(id) }
    RingService.check(context)
  }

  /** That ring is over on this phone. True when it was going on. */
  fun end(context: Context, id: String, declined: Boolean = false): Boolean {
    val was = synchronized(this) {
      val was = keep(context) { end(id, now()) }
      heard.remove(id)
      // Never one that was over already: its missed call may be up in its place.
      if (was || id in posted) putAway(context, listOf(id), declined)
      was
    }
    for (hear in ended) hear(id)
    RingService.check(context)
    return was
  }

  /** Takes down what is past its time. How long until the next one is (ms), 0 with none left. */
  fun lapse(context: Context): Long {
    val (gone, left) = synchronized(this) {
      val gone = (keep(context) { lapsed(now()) } + posted.keys.filter { !bookOf(context).isUp(it, now()) }).distinct()
      putAway(context, gone)
      gone to (bookOf(context).showing(now()).minOfOrNull { bookOf(context).left(it, now()) } ?: 0L)
    }
    for (id in gone) for (hear in ended) hear(id)
    return left
  }

  /** How long this phone still rings for something (ms), and for this ring. */
  @Synchronized
  fun left(context: Context): Long = bookOf(context).showing(now()).maxOfOrNull { bookOf(context).left(it, now()) } ?: 0

  @Synchronized
  fun left(context: Context, id: String): Long = bookOf(context).left(id, now())

  private fun show(context: Context, id: String) {
    posted[id]?.at = SystemClock.elapsedRealtime()
    val byService = RingBook.byService(Build.VERSION.SDK_INT, bookOf(context).goesByPushes(id)) && wanted(context)
    if (!byService || bookOf(context).isSilenced(id) || !RingService.start(context, id)) post(context, id)
  }

  /** The person lets calls show. Android takes a service's notification for more than they do, and turns the channel up. */
  @RequiresApi(Build.VERSION_CODES.O)
  private fun wanted(context: Context): Boolean {
    val channel = notices(context).getNotificationChannel(CHANNEL) ?: return false
    return notices(context).areNotificationsEnabled() && channel.importance > NotificationManager.IMPORTANCE_MIN
  }

  /** `RingService` runs: the ring goes up as its own, or by itself where Android refuses. */
  @RequiresApi(Build.VERSION_CODES.S)
  @Synchronized
  fun serve(service: RingService, id: String) {
    val it = posted[id] ?: return
    if (!bookOf(service).isUp(id, now())) return
    if (RingBook.cutByMessages(Build.VERSION.SDK_INT)) makeWay(service, id)
    // Up as the app's own until now, its sound would keep this one mute, and go with it.
    if (!it.served) notices(service).cancel(id, 0)
    awaitSound(service, id, it)
    if (!service.hold(id, dress(service, id, it, plain = false, served = true))) return post(service, id)
    it.served = true
    it.at = SystemClock.elapsedRealtime()
  }

  /**
   * The service is for the ring that sounds: one the person silenced goes on as the app's own, quiet. Only that one is
   * judged: the others may be mute behind one that has yet to sound.
   */
  private fun makeWay(service: RingService, id: String) {
    val holds = posted.keys.firstOrNull { it != id && posted[it]?.served == true } ?: return
    markSilenced(service, only = holds)
    if (!bookOf(service).isSilenced(holds)) return
    posted[holds]?.anew = true
    post(service, holds)
  }

  /** The ring's notification as the app's own. */
  @Synchronized
  fun post(context: Context, id: String) {
    val it = posted[id] ?: return
    if (!bookOf(context).isUp(id, now())) return
    // On Android 11 and 12 a ring that sounds goes silent as it is posted again.
    if (it.served || Build.VERSION.SDK_INT in Build.VERSION_CODES.R..Build.VERSION_CODES.S_V2) takeDown(context, id)
    it.served = false
    awaitSound(context, id, it)
    it.at = SystemClock.elapsedRealtime()
    try {
      notices(context).notify(id, 0, dress(context, id, it, plain = false))
    } catch (e: IllegalArgumentException) {
      // This phone's Android wants more for a call's own style than its source says: the plain one always goes.
      notices(context).notify(id, 0, dress(context, id, it, plain = true))
    }
  }

  /**
   * What the person chose for calls on a locked phone, on this channel or the one before it: hidden words, or nothing.
   * An app can't carry it from one channel to another, so each notification says it. Null: they left it alone.
   */
  private fun hiddenWhenLocked(context: Context): Int? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return listOf(CHANNEL, OLD_CHANNEL)
      .mapNotNull { notices(context).getNotificationChannel(it)?.lockscreenVisibility }
      .filter { it == Notification.VISIBILITY_PRIVATE || it == Notification.VISIBILITY_SECRET }
      .minOrNull()
  }

  private fun dress(context: Context, id: String, it: Posted, plain: Boolean, served: Boolean = false): Notification {
    val silenced = bookOf(context).isSilenced(id)
    val hidden = hiddenWhenLocked(context)
    // Over its own page, one that asks for full screen stays to the ring's end as a banner.
    val onPage = (overLock as? RingActivity)?.ring == id
    val full = hidden == null && !it.anew && !onPage && mayRingOverLock(context)
    val hushed = notices(context).currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
    val rings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
    val face = Faces.kept(context, it.from)
    val decline = declineIntent(context, id, it.data)
    val answer = RingActivity.pending(context, id, it.data, RingActivity.ANSWER)
    // A copy: a builder writes on the notification it is given, and what this ring asked for before would stay with it.
    var builder = Notification.Builder.recoverBuilder(context, it.built.clone())
      .setCategory(
        if (RingBook.asAlarm(Build.VERSION.SDK_INT, hushed)) Notification.CATEGORY_ALARM else Notification.CATEGORY_CALL,
      )
      .setVisibility(hidden ?: Notification.VISIBILITY_PUBLIC)
      .setContentTitle(it.from.name)
      .setContentText(null)
      .setOngoing(rings)
      // A tap opens the app, whose ring screen puts this away once it sounds (`here`).
      .setAutoCancel(false)
      // On an update with this and FLAG_INSISTENT, Android stops what it was playing.
      .setOnlyAlertOnce(silenced)
      // A group of its own: Android folds an app's ungrouped ones together, and two calls would show as one.
      .setGroup(id)
    if (full) builder.setFullScreenIntent(RingActivity.pending(context, id, it.data, RingActivity.SHOW), true)
    if (rings) {
      // Posted anew, only a group that leaves the sound to a summary, which it doesn't have, keeps it quiet.
      builder.setChannelId(CHANNEL)
        .setTimeoutAfter(if (served) 0 else bookOf(context).lasts(id, now()))
        .setGroupAlertBehavior(if (it.anew) Notification.GROUP_ALERT_SUMMARY else Notification.GROUP_ALERT_ALL)
    } else if (silenced) {
      // Android 7 has no channels: each notification says how it sounds, and this one says not at all.
      @Suppress("DEPRECATION")
      builder.setDefaults(0).setSound(null).setVibrate(null).setPriority(Notification.PRIORITY_MAX)
    } else {
      @Suppress("DEPRECATION")
      builder.setSound(Settings.System.DEFAULT_RINGTONE_URI, RINGTONE).setVibrate(VIBRATION)
        .setPriority(Notification.PRIORITY_MAX)
    }
    val styled = served || !plain && RingBook.callStyle(Build.VERSION.SDK_INT, full)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && styled) {
      val person = Person.Builder().setKey(it.from.key).setName(it.from.name).setIcon(Icon.createWithBitmap(face)).build()
      val colors = RingColors(night(context))
      builder.setStyle(
        Notification.CallStyle.forIncomingCall(person, decline, answer)
          .setDeclineButtonColorHint(colors.danger).setAnswerButtonColorHint(colors.ink),
      ).setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    } else {
      val text = context.getString(androidx.core.R.string.call_notification_incoming_text)
      builder.setContentText(text).setStyle(Notification.BigTextStyle().bigText(text)).setLargeIcon(face).setActions(
        action(context.getString(androidx.core.R.string.call_notification_decline_action), decline),
        action(context.getString(androidx.core.R.string.call_notification_answer_action), answer),
      )
      if (RingBook.asConversation(Build.VERSION.SDK_INT)) {
        val from = it.from.copy(line = null)
        val said = Conversations.dress(context, builder.setLargeIcon(null as Icon?).build(), from, it.built.`when`, face)
        builder = Notification.Builder.recoverBuilder(context, said)
      }
    }
    return builder.build().apply { if (rings) flags = flags or Notification.FLAG_INSISTENT }
  }

  private fun action(title: String, intent: PendingIntent) = Notification.Action.Builder(null as Icon?, title, intent).build()

  /**
   * The ring's channel, made once: a channel's sound can't be changed after. What the person chose for calls on the
   * one before it is carried over: turned off or down, no sound, a sound of their own, no vibration.
   */
  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = notices(context)
    if (manager.getNotificationChannel(CHANNEL) != null) return
    val name = context.getString(androidx.core.R.string.call_notification_incoming_text)
    val before = manager.getNotificationChannel(OLD_CHANNEL)
    val importance = minOf(before?.importance ?: NotificationManager.IMPORTANCE_HIGH, NotificationManager.IMPORTANCE_HIGH)
    val channel = NotificationChannel(CHANNEL, name, importance)
    val chose = before != null && before.sound != Settings.System.DEFAULT_NOTIFICATION_URI
    channel.setSound(if (chose) before?.sound else Settings.System.DEFAULT_RINGTONE_URI, RINGTONE)
    channel.enableVibration(before?.shouldVibrate() ?: true)
    if (channel.shouldVibrate()) channel.vibrationPattern = VIBRATION
    manager.createNotificationChannel(channel)
  }

  private val RINGTONE: AudioAttributes by lazy {
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
  }

  /** Who calls, and the workspace where the push names it. A push without a sender still says who in its title. */
  fun callerOf(data: Map<String, String>, built: Notification? = null): Sender =
    Sender.of(data) ?: Sender(
      id = "",
      agent = false,
      name = data["title"]?.trim()?.takeIf { it.isNotEmpty() }
        ?: built?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.takeIf { it.isNotBlank() } ?: "?",
      line = null,
      photo = null,
      workspace = data["subtitle"]?.trim()?.takeIf { it.isNotEmpty() }?.take(80),
      orgId = null,
    )

  // ── Decline and Answer ────────────────────────────────────────────────────

  private fun declineIntent(context: Context, id: String, data: Map<String, String>): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, DeclineReceiver::class.java).setData(uriOf(id)).putExtras(bundleOf(data))
        .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  /** Silent and gone at once, then told to the server by the app's own code, once however often it is pressed. */
  fun decline(context: Context, data: Map<String, String>) {
    val id = idOf(data) ?: return
    if (end(context, id, declined = true)) DeclineService.start(context, data["body"] ?: return)
  }

  /**
   * Answer, from a ring over the lock screen or its notification. Locked, the call alone goes over the lock screen
   * (`LockedCallActivity`); anything else is the app's, which opens on the call as from any notification's button, once
   * the phone is unlocked. Until then it rings on. Also where the microphone isn't allowed yet: only the app asks. And
   * with no full screen, which the build doesn't ask for or the phone withholds: nothing rings over the lock screen then,
   * and Android has the phone unlocked before the notification's Answer comes here, and for a moment still calls it locked.
   */
  fun answer(activity: Activity, data: Map<String, String>) {
    val id = idOf(data) ?: return
    val locked = keyguard(activity).isDeviceLocked
    val mic = ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO)
    if (!locked || !mayRingOverLock(activity) || mic != PackageManager.PERMISSION_GRANTED) {
      return openUnlocked(activity, data)
    }
    LockedCallActivity.open(activity, data)
    silence(activity)
    // Its screen in the app, if one is up behind the lock, closes: the call is answered here.
    tell(bodyOf(data), id)
    end(activity, id)
    activity.finish()
  }

  /**
   * Opens the app on this ring's call, answered, once the phone is unlocked; `activity` goes with it. Android's own word
   * on that isn't enough: it says "error" both with no lock screen left and, for a page out of sight, with the phone
   * still locked, and from Android 16 nothing at all where the lock screen is going already. The phone is looked at too.
   */
  fun openUnlocked(activity: Activity, data: Map<String, String>) {
    fun open() {
      if (activity.isFinishing) return
      // Any other call that rings goes on without a sound: this phone is about to be in one.
      silence(activity)
      idOf(data)?.let { end(activity, it) }
      openApp(activity, data)
      activity.finish()
    }
    val keyguard = keyguard(activity)
    if (!keyguard.isKeyguardLocked || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return open()
    keyguard.requestDismissKeyguard(
      activity,
      object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() = open()
      },
    )
    val handler = Handler(Looper.getMainLooper())
    val asked = SystemClock.elapsedRealtime()
    var unlocked: Long? = null
    fun look() {
      val now = SystemClock.elapsedRealtime()
      unlocked = if (keyguard.isKeyguardLocked) null else unlocked ?: now
      when (RingBook.look(unlocked?.let { now - it } ?: -1L, now - asked)) {
        RingBook.Look.OPEN -> open()
        RingBook.Look.AGAIN -> handler.postDelayed({ look() }, LOOK_MS)
        RingBook.Look.LEAVE -> Unit
      }
    }
    look()
  }

  /** As expo-notifications' own forwarder does for a button that opens the app: the app hears "answer" on this push. */
  private fun openApp(activity: Activity, data: Map<String, String>) {
    val notification = expoNotification(data)
    val action = NotificationAction(ANSWER, null, true)
    ExpoHandlingDelegate.openAppToForeground(activity, NotificationResponse(action, notification))
    val pressed = Intent()
      .putExtra(NotificationsService.NOTIFICATION_KEY, notification as Parcelable)
      .putExtra(NotificationsService.NOTIFICATION_ACTION_KEY, action as Parcelable)
    activity.sendBroadcast(NotificationsService.createNotificationResponseBroadcastIntent(activity.applicationContext, pressed))
  }

  private fun tell(body: JSONObject, ringId: String) {
    val ring = mapOf("ringId" to ringId, "callId" to body.optString("callId"), "orgId" to body.optString("orgId"))
    tellApp?.invoke(ring)
  }

  /**
   * Has Android open `page` behind the lock. It refuses an app that starts one itself as it goes out of sight, also one
   * still in view for the half second after the launcher says the person goes home, but opens what a notification asks
   * for full screen while the phone is locked. This one makes no sound, and goes as the page is back (`cameBack`).
   * False where that isn't sure: the phone gives the app no full screen, the person turned this channel down, or Do Not
   * Disturb is on, which lets some calls through and never says which.
   */
  @RequiresApi(Build.VERSION_CODES.O)
  fun comeBack(context: Context, page: Intent, from: Sender): Boolean {
    if (!asksFullScreen(context) || fullScreenHeld(context)) return false
    val ongoing = context.getString(androidx.core.R.string.call_notification_ongoing_text)
    val channel = NotificationChannel(BACK_CHANNEL, ongoing, NotificationManager.IMPORTANCE_HIGH)
    channel.setSound(null, null)
    channel.enableVibration(false)
    notices(context).createNotificationChannel(channel)
    val kept = notices(context).getNotificationChannel(BACK_CHANNEL) ?: return false
    if (kept.importance < NotificationManager.IMPORTANCE_HIGH) return false
    val asked = Intent(page).setAction(BACK_CHANNEL)
    val back = PendingIntent.getActivity(context, 0, asked, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    notices(context).notify(
      BACK_CHANNEL,
      0,
      Notification.Builder(context, BACK_CHANNEL)
        .setSmallIcon(CallService.smallIcon(context))
        .setContentTitle(from.name)
        .setContentText(ongoing)
        .setCategory(Notification.CATEGORY_CALL)
        .setVisibility(hiddenWhenLocked(context) ?: Notification.VISIBILITY_PUBLIC)
        .setGroup(BACK_CHANNEL)
        .setTimeoutAfter(BACK_MS)
        .setFullScreenIntent(back, true)
        .build(),
    )
    return kept.canBypassDnd() || notices(context).currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL
  }

  /** The page as Android opened it, not as it started itself: a home screen may still come over that one. */
  fun isComeBack(page: Intent) = page.action == BACK_CHANNEL

  fun cameBack(context: Context) = notices(context).cancel(BACK_CHANNEL, 0)

  // ── The words and the theme ───────────────────────────────────────────────

  /** What the open app's ring screen says, in the app's language (`ringWords`), kept for when none of its code runs. */
  fun keepWords(context: Context, words: Map<String, String>) =
    store(context).edit().apply { for ((key, value) in words) putString("$WORD$key", value) }.apply()

  fun word(context: Context, key: String): String? = store(context).getString("$WORD$key", null)

  /** The ring's line under the name, as the open app says it; in Android's words before the app kept its own. */
  fun lineOf(context: Context, from: Sender): String {
    val kept = if (from.workspace == null) word(context, "ringing") else word(context, "ringingIn")?.replace("%s", from.workspace)
    val incoming = context.getString(androidx.core.R.string.call_notification_incoming_text)
    return kept ?: listOfNotNull(incoming, from.workspace).joinToString(", ")
  }

  /**
   * Why an agent calls, its push's text. On a locked phone only where the person lets notifications show what they say:
   * not known is no.
   */
  fun reasonOf(context: Context, data: Map<String, String>, from: Sender): String? {
    if (!from.agent) return null
    val shows = hiddenWhenLocked(context) == null && runCatching {
      // "Don't show any notifications" leaves the second as it was, and a device policy leaves both.
      fun on(name: String) = Settings.Secure.getInt(context.contentResolver, name, 0) == 1
      val held = context.getSystemService(DevicePolicyManager::class.java).getKeyguardDisabledFeatures(null)
      val hides = DevicePolicyManager.KEYGUARD_DISABLE_SECURE_NOTIFICATIONS or
        DevicePolicyManager.KEYGUARD_DISABLE_UNREDACTED_NOTIFICATIONS
      on("lock_screen_show_notifications") && on("lock_screen_allow_private_notifications") && (held and hides) == 0
    }.getOrDefault(false)
    if (!shows && keyguard(context).isKeyguardLocked) return null
    return data["message"]?.trim()?.takeIf { it.isNotEmpty() }
  }

  /** "light", "dark" or "system": the app's own choice, kept for when none of its code runs. */
  fun keepTheme(context: Context, preference: String) = store(context).edit().putString(THEME, preference).apply()

  fun night(context: Context): Boolean = when (store(context).getString(THEME, null)) {
    "dark" -> true
    "light" -> false
    else -> context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  }

  // ── Full screen ───────────────────────────────────────────────────────────

  /** Whether this build asks for full screen (`RINGS_FULL_SCREEN` in app.config.ts). */
  fun asksFullScreen(context: Context): Boolean =
    runCatching {
      @Suppress("DEPRECATION")
      context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions
        ?.contains(Manifest.permission.USE_FULL_SCREEN_INTENT) == true
    }.getOrDefault(false)

  /**
   * Withheld, it isn't asked for either: Android keeps the banner of a ring that did for a minute, on the lock screen
   * too, and Android 17 has what comes up as the phone is unlocked (`raise`) wait behind it.
   */
  private fun mayRingOverLock(context: Context) =
    RingBook.overLock(Build.VERSION.SDK_INT, asksFullScreen(context)) && !fullScreenHeld(context)

  /** This build asks for it and the phone withholds it, which only its settings change (from Android 14). */
  fun fullScreenHeld(context: Context): Boolean =
    Build.VERSION.SDK_INT >= 34 && asksFullScreen(context) && !notices(context).canUseFullScreenIntent()

  // ── Small things ──────────────────────────────────────────────────────────

  fun uriOf(id: String): Uri = Uri.parse("ring:$id")

  fun bundleOf(data: Map<String, String>) = Bundle().apply { for ((key, value) in data) putString(key, value) }

  fun dataOf(bundle: Bundle?): Map<String, String> =
    bundle?.keySet().orEmpty().mapNotNull { key -> bundle?.getString(key)?.let { key to it } }.toMap()

  /** The push again from its data, as expo-notifications reads one off the wire. */
  fun expoNotification(data: Map<String, String>): ExpoNotification {
    val id = data["tag"] ?: idOf(data) ?: "ring"
    val message = RemoteMessage.Builder("ring").setMessageId(id).setData(data).build()
    val request = NotificationRequest(id, RemoteNotificationContent(message), FirebaseNotificationTrigger(message))
    return ExpoNotification(request, Date())
  }

  private fun now() = System.currentTimeMillis()

  private fun notices(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  fun keyguard(context: Context) = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager

  private fun store(context: Context) = context.applicationContext.getSharedPreferences(KEPT_IN, Context.MODE_PRIVATE)

  @Synchronized
  private fun bookOf(context: Context): RingBook =
    book ?: RingBook.read(store(context).getString(KEPT_AS, "") ?: "").also { book = it }

  @Synchronized
  private fun <T> keep(context: Context, change: RingBook.() -> T): T {
    val book = bookOf(context)
    return book.change().also { store(context).edit().putString(KEPT_AS, book.saved()).apply() }
  }
}
