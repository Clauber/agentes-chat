package chat.agentes.pushfaces

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.BaseBundle
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import chat.agentes.callservice.CallClock
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import org.json.JSONObject
import java.util.UUID
import expo.modules.notifications.notifications.model.Notification as ExpoNotification

/**
 * A message's push in Android Auto (ADR 0354), which has no screen of ours: it announces the phone's own notification,
 * reads it aloud and takes the answer by voice, as long as it is a conversation (`Conversations`) that can be answered
 * and marked as read with nothing shown. Both actions are invisible, so the phone's shade stays as it was.
 *
 * `id` is the notification's tag (as expo-notifications posts it), `push` its data as it came, `spoken` the message as
 * a voice says it: the notification's own text is cut for a lock screen. `place` is its conversation, as far as the car
 * reads one whole (`heardInCar` on the server): a direct conversation or a thread. Null for what stands alone. `at` is
 * when it was said: an agent's question may be pushed before the answer it came after.
 */
internal data class CarNotice(
  val id: String,
  val name: String,
  val push: String,
  val spoken: String?,
  val place: String?,
  val at: Long?,
) {
  /** What the car needs on the notification, there or not yet: it may come while the message is still unread. */
  fun actions(context: Context): Bundle {
    // Neither name is ever shown: the car has its own words for both.
    val answer = NotificationCompat.Action.Builder(0, "Reply", pending(context, REPLY))
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setShowsUserInterface(false)
      .addRemoteInput(RemoteInput.Builder(WORDS).build())
      .build()
    val heard = NotificationCompat.Action.Builder(0, "Mark as read", pending(context, READ))
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
      .setShowsUserInterface(false)
      .build()
    // Android's own builder, which `Conversations` goes on with, takes no invisible actions: AndroidX keeps them here.
    val kept = NotificationCompat.Builder(context, "").addInvisibleAction(answer).addInvisibleAction(heard).build()
    return Bundle().apply {
      putBundle(EXTENSIONS, kept.extras.getBundle(EXTENSIONS))
      putString(PLACE, place)
    }
  }

  /**
   * What was said in this conversation and is still on the phone. To a car a conversation is one notification with its
   * messages, and each push is one of its own: the new one takes them over, and the others go.
   */
  fun unheard(context: Context): List<NotificationCompat.MessagingStyle.Message> {
    val shown = NotificationManagerCompat.from(context)
    return shown.activeNotifications
      .filter { it.tag == id || (place != null && it.notification.extras.getString(PLACE) == place) }
      .flatMap {
        if (it.tag != id) shown.cancel(it.tag, it.id)
        NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it.notification)?.messages.orEmpty()
      }
  }

  private fun pending(context: Context, action: String): PendingIntent {
    val intent = Intent(context, CarReceiver::class.java)
      .setAction(action)
      // Told apart by it: Android takes two of one action as the same, whatever they carry.
      .setData(Uri.fromParts("car", id, null))
      .putExtra(ID, id)
      .putExtra(NAME, name)
      .putExtra(PUSH, push)
      .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
    // The car writes the answer in it.
    val open = if (action == REPLY && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    val closed = if (action == REPLY) 0 else PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or open or closed)
  }

  companion object {
    const val REPLY = "chat.agentes.car.REPLY"
    const val READ = "chat.agentes.car.READ"
    const val WORDS = "words"
    const val ID = "id"
    const val NAME = "name"
    const val PUSH = "push"
    private const val EXTENSIONS = "android.car.EXTENSIONS"
    private const val PLACE = "chat.agentes.car.PLACE"

    /** What somebody said to the person, answered in words. What has to be seen or decided stays the phone's. */
    private val SAID = setOf("dm", "mention", "agent_reply", "thread_reply", "agent_question")

    /** Null for a push that isn't somebody's words to the person, unless the server says how a voice tells it. */
    fun of(notification: ExpoNotification): CarNotice? = runCatching {
      val data = CallRings.dataOf(notification) ?: return null
      val from = Sender.of(data) ?: return null
      val said = JSONObject(data["body"] ?: return null)
      val spoken = said.optString("spoken").trim().takeIf { it.isNotEmpty() }
      val words = said.optString("kind") in SAID
      if ((spoken == null && !words) || said.optString("orgId").isEmpty()) return null
      // A task's comment names the channel of its task, not the conversation it is in.
      if (said.optString("channelId").isEmpty() || said.has("issueNumber")) return null
      said.remove("spoken")
      // What waits to be decided keeps its own notification, whatever is said after it.
      val place = listOf("orgId", "dmId", "threadId").map { said.optString(it) }
        .takeIf { words && (it[1].isNotEmpty() || it[2].isNotEmpty()) }?.joinToString("/")
      val at = saidAt(said.optString("messageId"))
      CarNotice(notification.notificationRequest.identifier, from.name, said.toString(), spoken, place, at)
    }.getOrNull()

    /** A message's id begins with its time (a UUID of version 7). */
    private fun saidAt(id: String): Long? =
      runCatching { UUID.fromString(id) }.getOrNull()?.takeIf { it.version() == 7 }?.let { it.mostSignificantBits ushr 16 }

    /** Whether the phone is on a car's screen now: Android Auto itself says so, to whoever asks (androidx.car.app). */
    fun inCar(context: Context): Boolean = runCatching {
      val at = Uri.parse("content://androidx.car.app.connection")
      context.contentResolver.query(at, arrayOf(CONNECTION), null, null, null)?.use {
        it.moveToNext() && it.getInt(it.getColumnIndexOrThrow(CONNECTION)) != 0
      }
    }.getOrNull() ?: false

    private const val CONNECTION = "CarConnectionState"
  }
}

/** What was done with a message in the car: its notification goes, and the app's code tells the server. */
class CarReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra(CarNotice.ID) ?: return
    val push = intent.getStringExtra(CarNotice.PUSH) ?: return
    val words = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CarNotice.WORDS)?.toString()?.trim()
    // Nothing was made out: the message stays, to be answered again.
    if (intent.action == CarNotice.REPLY && words.isNullOrEmpty()) return
    NotificationManagerCompat.from(context).cancel(id, 0)
    CarWork.start(context, id, push, intent.getStringExtra(CarNotice.NAME), words)
  }
}

/**
 * Sends the answer, or marks the conversation as read, with the app's own code and sign-in and no screen opened:
 * `carNotice` (src/features/car/notice.ts).
 */
internal object CarWork {
  private const val CLIENT_ID = "clientId"

  /** Longer than the app's code goes on trying. */
  private const val LASTS_MS = 60_000L

  /** One job for each notification, apart from the app's others. */
  private const val JOBS = 0x0CA50000

  fun start(context: Context, id: String, push: String, name: String?, words: String?) {
    val did = PersistableBundle()
    for ((key, value) in listOf(CarNotice.PUSH to push, CarNotice.NAME to name, CarNotice.WORDS to words)) {
      if (value != null) did.putString(key, value)
    }
    // Made here once, so an answer sent twice is one message.
    if (words != null) did.putString(CLIENT_ID, UUID.randomUUID().toString())
    // From Android 12 on there are jobs that start at once and are kept at work to their end. A service isn't: Android
    // freezes it with an app that left the screen. It is for the phones before that, and for an app past its share of
    // such jobs, and Android lets a notification's action start one, though not always on a notification that was
    // there before the car. What is left is a plain job, a moment later. A job waits for the network by itself.
    if (job(context, id, did, soon = true)) return
    if (online(context) && service(context, did)) return
    job(context, id, did, soon = false)
  }

  private fun job(context: Context, id: String, did: PersistableBundle, soon: Boolean): Boolean {
    if (soon && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    val job = JobInfo.Builder(JOBS or (id.hashCode() and 0xFFFF), ComponentName(context, CarJob::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setExtras(did)
    if (soon) job.setExpedited(true)
    return runCatching {
      context.getSystemService(JobScheduler::class.java).schedule(job.build()) == JobScheduler.RESULT_SUCCESS
    }.getOrDefault(false)
  }

  private fun service(context: Context, did: PersistableBundle): Boolean = try {
    val started = context.startService(Intent(context, CarService::class.java).putExtras(Bundle(did))) != null
    if (started) HeadlessJsTaskService.acquireWakeLockNow(context)
    started
  } catch (e: IllegalStateException) {
    false
  }

  private fun online(context: Context) =
    context.getSystemService(ConnectivityManager::class.java)?.activeNetwork != null

  fun task(did: BaseBundle): HeadlessJsTaskConfig {
    val said = Arguments.createMap()
    for (key in listOf(CarNotice.PUSH, CarNotice.NAME, CarNotice.WORDS, CLIENT_ID)) {
      did.getString(key)?.let { said.putString(key, it) }
    }
    return HeadlessJsTaskConfig("CarNotice", said, LASTS_MS, true)
  }
}

class CarService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? = intent?.extras?.let { CarWork.task(it) }

  /** Killed midway it isn't started again (React Native asks for that): an answer waits in the app's own outbox. */
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    CallClock.hold(this)
    super.onStartCommand(intent, flags, startId)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    CallClock.letGo(this)
    super.onDestroy()
  }
}

/** React Native runs the app's code with no screen from a service of its own kind only: this does the same in a job. */
class CarJob : JobService(), HeadlessJsTaskEventListener {
  private val host get() = (application as ReactApplication).reactHost

  /** By the task each one runs. */
  private val jobs = mutableMapOf<Int, JobParameters>()

  override fun onStartJob(job: JobParameters): Boolean {
    val host = host ?: return false
    CallClock.hold(this)
    host.currentReactContext?.let { run(it, job) } ?: run {
      host.addReactInstanceEventListener(object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          host.removeReactInstanceEventListener(this)
          run(context, job)
        }
      })
      host.start()
    }
    return true
  }

  private fun run(app: ReactContext, job: JobParameters) {
    val tasks = HeadlessJsTaskContext.getInstance(app)
    tasks.addTaskEventListener(this)
    jobs[tasks.startTask(CarWork.task(job.extras))] = job
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    jobs.remove(taskId)?.let { jobFinished(it, false) }
  }

  /** Cut short, by the network going again among others: it is done anew, and the server takes one answer once. */
  override fun onStopJob(job: JobParameters): Boolean {
    jobs.values.removeAll { it.jobId == job.jobId }
    return true
  }

  override fun onDestroy() {
    host?.currentReactContext?.let { HeadlessJsTaskContext.getInstance(it).removeTaskEventListener(this) }
    CallClock.letGo(this)
    super.onDestroy()
  }
}
