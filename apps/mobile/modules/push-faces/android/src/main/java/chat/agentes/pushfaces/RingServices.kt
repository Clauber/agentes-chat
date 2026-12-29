package chat.agentes.pushfaces

import android.app.Notification
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.RequiresApi
import chat.agentes.callservice.CallClock
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/** Decline on the ring's notification (ADR 0298). */
class DeclineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = CallRings.decline(context, CallRings.dataOf(intent.extras))
}

/**
 * Tells the server of a Decline with the app's own code and sign-in, no screen opened: `declineRing`
 * (src/features/calls/decline.ts), which tries until the ring's end. Android lets a pressed notification, and the
 * ring's own screen, start it.
 */
class DeclineService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val push = intent?.getStringExtra(PUSH) ?: return null
    val said = Arguments.createMap().apply { putString(PUSH, push) }
    return HeadlessJsTaskConfig(TASK, said, RingBook.RING_MS + STARTS_MS, true)
  }

  /** Killed midway it isn't started again (React Native asks for that): by then the call may be ringing anew. */
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    CallClock.hold(this)
    super.onStartCommand(intent, flags, startId)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    CallClock.letGo(this)
    super.onDestroy()
  }

  companion object {
    private const val TASK = "DeclineCall"
    private const val PUSH = "push"

    /** The app's code may take this long to start on a slow phone. */
    private const val STARTS_MS = 15_000L

    internal fun start(context: Context, push: String) {
      try {
        context.startService(Intent(context, DeclineService::class.java).putExtra(PUSH, push))
        // Only once it starts: the service alone lets go of it.
        HeadlessJsTaskService.acquireWakeLockNow(context)
      } catch (e: IllegalStateException) {
        // Android refuses it: the ring is gone here, and the caller hears no answer.
      }
    }
  }
}

/**
 * While the phone rings. Where Android wants it so (`RingBook.byService`), the ring's notification is this service's own
 * (`hold`), to its end: a foreground service of the "short" type, which Google Play wants no declaration for, and which
 * the urgent push lets start. It can't be let go to ring by itself (`STOP_FOREGROUND_DETACH`): Android then posts it
 * anew as an app's own, and crashes the app for a call's style in it.
 *
 * It also silences the ring as a call begins on this phone, the phone's own or one of ours (Android looks only as the
 * ring is posted, and tells of a call from Android 12), and at a volume key up to Android 10 (later Android itself
 * silences a notification at one, and leaves it as it is). Not where the ring isn't its own and Android freezes the
 * process, some 10 s after it left the screen (`OomAdjuster`: a started service keeps only a process that never showed
 * one).
 */
class RingService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var started = 0
  private var held: String? = null
  private val looks = Runnable(::look)
  private val settles = Runnable(::settle)
  private val volume = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.getIntExtra(STREAM, -1) in RINGERS) CallRings.silence(context)
    }
  }

  /** What rang on the locked phone comes up over the unlocked one, and what came up only for that goes again. */
  private val unlocked = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val at = SystemClock.elapsedRealtime()
      handler.removeCallbacks(lowers)
      handler.postDelayed({ CallRings.unlocked(this@RingService, at) }, UNLOCK_MS)
      handler.postDelayed(lowers, UNLOCK_MS + CallRings.BANNER_MS)
    }
  }
  private val lowers = Runnable { CallRings.lower(this) }

  /** Up to Android 10 the sound of any notification ends a ring's: it goes up again. */
  private val cut = object : Runnable {
    @RequiresApi(Build.VERSION_CODES.O)
    override fun run() {
      if (!CallRings.sounds(audio) && audio.ringerMode != AudioManager.RINGER_MODE_SILENT && audio.mode !in IN_CALL) {
        CallRings.again(this@RingService, SystemClock.elapsedRealtime() - RingBook.HUSH_MS)
      }
      handler.postDelayed(this, CUT_MS)
    }
  }

  private val audio by lazy { getSystemService(AudioManager::class.java) }

  /** The clock of `look` stands still while the phone sleeps, as it may once a ring is silent. */
  private val awake by lazy {
    getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$packageName:ring")
      .apply { setReferenceCounted(false) }
  }
  private val mode by lazy {
    AudioManager.OnModeChangedListener { if (it in IN_CALL) CallRings.silence(this) }
  }
  private val playing by lazy {
    object : AudioManager.AudioPlaybackCallback() {
      override fun onPlaybackConfigChanged(configs: List<AudioPlaybackConfiguration>) = CallRings.hear(configs)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    here = this
    registerReceiver(unlocked, IntentFilter(Intent.ACTION_USER_PRESENT))
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) registerReceiver(volume, IntentFilter(VOLUME_CHANGED))
    if (Build.VERSION.SDK_INT in Build.VERSION_CODES.O until Build.VERSION_CODES.R) handler.postDelayed(cut, CUT_MS)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.addOnModeChangedListener(mainExecutor, mode)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      audio.registerAudioPlaybackCallback(playing, handler)
      CallRings.hear(audio.activePlaybackConfigurations)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    started = startId
    intent?.getStringExtra(RING)?.let { CallRings.serve(this, it) }
    look()
    return START_NOT_STICKY
  }

  /** Until the next ring's end. The start is named: a ring may be on its way here by another. */
  private fun look() {
    handler.removeCallbacks(looks)
    val left = CallRings.lapse(this)
    if (left <= 0) return stopSelf(started)
    awake.acquire(left + CUT_MS)
    handler.postDelayed(looks, left)
  }

  /** The ring becomes this service's own. False: Android refuses, or another is. */
  @RequiresApi(Build.VERSION_CODES.S)
  internal fun hold(id: String, notification: Notification): Boolean {
    if (held != null && held != id) return false
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(CallRings.numberOf(id), notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
      } else {
        startForeground(CallRings.numberOf(id), notification)
      }
    } catch (e: RuntimeException) {
      return false
    }
    held = id
    handler.removeCallbacks(settles)
    handler.postDelayed(settles, SETTLE_MS)
    return true
  }

  /** Android may refuse the service without a word (an app the person restricted): the ring goes up by itself. */
  private fun settle() {
    synchronized(CallRings) {
      held?.let { if (!CallRings.isUp(this, it)) CallRings.post(this, it) }
    }
  }

  private fun letGo() {
    held = null
    stopForeground(STOP_FOREGROUND_REMOVE)
  }

  /** Never reached: Android ends such a service after 3 min, and crashes the app if it stays. */
  override fun onTimeout(startId: Int) = stopSelf()

  override fun onDestroy() {
    here = null
    unregisterReceiver(unlocked)
    handler.removeCallbacksAndMessages(null)
    if (awake.isHeld) awake.release()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) unregisterReceiver(volume)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.removeOnModeChangedListener(mode)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) audio.unregisterAudioPlaybackCallback(playing)
    super.onDestroy()
  }

  companion object {
    /** `AudioManager.VOLUME_CHANGED_ACTION` and its extra: sent to every app, though not in the SDK. */
    private const val VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION"
    private const val STREAM = "android.media.EXTRA_VOLUME_STREAM_TYPE"
    private const val RING = "ring"
    private const val SETTLE_MS = 3_000L
    private const val CUT_MS = 2_000L

    /** Android says the phone is unlocked while its lock screen still goes, over which nothing comes up. */
    private const val UNLOCK_MS = 400L
    private val IN_CALL = setOf(AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION)
    private val RINGERS = setOf(AudioManager.STREAM_RING, AudioManager.STREAM_NOTIFICATION)

    @Volatile private var here: RingService? = null

    /** With a ring, that one goes up from there (`CallRings.serve`). False: Android refuses it to start. */
    internal fun start(context: Context, ring: String? = null): Boolean =
      try {
        context.startService(Intent(context, RingService::class.java).putExtra(RING, ring)) != null
      } catch (e: IllegalStateException) {
        // Started from the background with no leave to.
        false
      }

    /** Its notification goes, if it is the service's: Android lets the app cancel no such one. */
    internal fun drop(ring: String) {
      here?.takeIf { it.held == ring }?.letGo()
    }

    /** A ring ended: with none left it goes too. */
    internal fun check(context: Context) {
      if (CallRings.left(context) <= 0) context.stopService(Intent(context, RingService::class.java))
    }
  }
}
