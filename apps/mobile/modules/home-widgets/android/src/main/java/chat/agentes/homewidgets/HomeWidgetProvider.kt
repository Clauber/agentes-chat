package chat.agentes.homewidgets

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.AtomicFile
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

/** What the widget draws from, out of the phone's backups: each file is there whole, or not at all. */
internal object WidgetFiles {
  private fun file(context: Context, name: String) = File(context.noBackupFilesDir, name)

  @Synchronized
  fun read(context: Context, name: String): String? = try {
    AtomicFile(file(context, name)).readFully().toString(Charsets.UTF_8)
  } catch (_: IOException) {
    null
  }

  /** Null takes the file away. */
  @Synchronized
  fun write(context: Context, name: String, text: String?): Boolean {
    val store = AtomicFile(file(context, name))
    try {
      if (text == null) {
        store.delete()
        return true
      }
      val out = store.startWrite()
      try {
        out.write(text.toByteArray(Charsets.UTF_8))
        store.finishWrite(out)
      } catch (failure: IOException) {
        store.failWrite(out)
        return false
      }
    } catch (_: IOException) {
      return false
    }
    return true
  }

  @Synchronized
  fun clear(context: Context, prefix: String) {
    context.noBackupFilesDir.listFiles { file -> file.name.startsWith(prefix) }?.forEach { it.delete() }
  }

  /** When a file was written, in ms since the epoch; 0 for one that isn't there. */
  fun savedAt(context: Context, name: String) = file(context, name).lastModified()
}

/** Only the snapshots are private data. The launcher's per-instance settings hold an opaque choice key. */
internal object HomeCards {
  private const val CARDS = "HomeCards.json"
  private fun choices(context: Context) = context.getSharedPreferences("home-widgets", Context.MODE_PRIVATE)

  fun read(context: Context): String? = WidgetFiles.read(context, CARDS)

  fun all(context: Context): List<JSONObject> = runCatching {
    val cards = JSONArray(read(context) ?: "[]")
    List(cards.length()) { cards.getJSONObject(it) }
  }.getOrDefault(emptyList())

  fun replace(context: Context, json: String): Boolean {
    if (!WidgetFiles.write(context, CARDS, json.takeIf { it != "[]" })) return false
    updateAll(context)
    // A card that came or went leaves more or fewer placements to the person's agents.
    HomeTeam.look(context, olderThanMs = HomeTeam.FRESH_MS)
    return true
  }

  fun owns(context: Context, id: Int): Boolean {
    val manager = AppWidgetManager.getInstance(context) ?: return false
    return id != AppWidgetManager.INVALID_APPWIDGET_ID &&
      manager.getAppWidgetInfo(id)?.provider == ComponentName(context, HomeWidgetProvider::class.java)
  }

  fun choose(context: Context, id: Int, key: String): Boolean {
    if (!owns(context, id) || (key != HomeTeam.KEY && all(context).none { it.optString("key") == key })) return false
    choices(context).edit().putString(id.toString(), key).apply()
    update(context, AppWidgetManager.getInstance(context), intArrayOf(id))
    HomeTeam.look(context, olderThanMs = HomeTeam.FRESH_MS)
    return true
  }

  fun forget(context: Context, ids: IntArray) {
    val edit = choices(context).edit()
    for (id in ids) edit.remove(id.toString())
    edit.apply()
    HomeTeam.look(context, olderThanMs = HomeTeam.FRESH_MS)
  }

  /** `press`: its button's, which opens the address the card keeps, else the widget (ADR 0324 §7). */
  private fun open(context: Context, key: String, press: Boolean = false) =
    open(context, Uri.parse("agenteschat://home-widget/${Uri.encode(key)}${if (press) "?press=button" else ""}"))

  fun open(context: Context, link: Uri): Intent = Intent(Intent.ACTION_VIEW, link)
    .setPackage(context.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

  private fun placements(context: Context, manager: AppWidgetManager) =
    manager.getAppWidgetIds(ComponentName(context, HomeWidgetProvider::class.java))

  fun updateAll(context: Context) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    update(context, manager, placements(context, manager))
  }

  /** The card on each placement; none where nothing was chosen, or what was is gone: never another in its place. */
  private fun cardOf(context: Context): (Int) -> JSONObject? {
    val cards = all(context).associateBy { it.optString("key") }
    val pinned = choices(context)
    return { id -> pinned.getString(id.toString(), null)?.let { cards[it] } }
  }

  /** How large each placement that shows the person's agents is. */
  fun teamSizes(context: Context): List<Size> {
    val manager = AppWidgetManager.getInstance(context) ?: return emptyList()
    val card = cardOf(context)
    return placements(context, manager).filter { card(it) == null }
      .map { widgetSize(context, manager.getAppWidgetOptions(it)) }.distinct()
  }

  /** One at a time: what a reading drew just before a sign-out never lands after what the sign-out left. */
  @Synchronized
  fun update(context: Context, manager: AppWidgetManager, ids: IntArray) {
    if (ids.isEmpty()) return
    val cardOn = cardOf(context)
    for (id in ids) {
      val options = manager.getAppWidgetOptions(id)
      val card = cardOn(id)
      if (card == null) {
        manager.updateAppWidget(id, HomeTeam.views(context, id, options))
        continue
      }
      val views = widgetViews(context, card, options)
      val key = card.optString("key")
      val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      views.setOnClickPendingIntent(
        android.R.id.background, PendingIntent.getActivity(context, id, open(context, key), flags))
      if (card.optJSONObject("button") != null) {
        val press = PendingIntent.getActivity(context, id, open(context, key, press = true), flags)
        views.setOnClickPendingIntent(R.id.home_widget_button, press)
      }
      manager.updateAppWidget(id, views)
    }
    nextTurn(context)
  }

  /**
   * A countdown switches to the system clock at 99:59:59 and says its words at zero (ADR 0324 §7), and the person's
   * agents have their words and light for the day ahead. Wake the provider at the next of those turns to draw it
   * again, without waking the phone for it.
   */
  private fun nextTurn(context: Context) {
    val now = System.currentTimeMillis()
    val clocks = all(context).mapNotNull { countdownAt(it) }.flatMap { listOf(it - CLOCK_WINDOW_MS, it) }
    val next = (clocks + HomeTeam.turns(context)).filter { it > now }.minOrNull()
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return
    val intent = Intent(context, HomeWidgetProvider::class.java).setAction(HomeWidgetProvider.TURN)
    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
    if (next == null) alarms.cancel(pending) else alarms.setAndAllowWhileIdle(AlarmManager.RTC, next, pending)
  }
}

/** Registered by the library manifest. The system can recreate a widget without opening React Native. */
class HomeWidgetProvider : AppWidgetProvider() {
  companion object {
    const val PINNED = "chat.agentes.homewidgets.PINNED"
    const val TURN = "chat.agentes.homewidgets.TURN"

    /** A push from an agent arrived (modules/push-faces): what the widget says of it may be old. */
    const val SPOKE = "chat.agentes.homewidgets.SPOKE"
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      PINNED -> {
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val key = intent.data?.lastPathSegment ?: return
        HomeCards.choose(context, id, key)
      }
      TURN -> HomeCards.updateAll(context)
      SPOKE -> HomeTeam.look(context)
      else -> super.onReceive(context, intent)
    }
  }

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    HomeCards.update(context, manager, ids)
    HomeTeam.look(context, olderThanMs = HomeTeam.FRESH_MS)
  }

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
    HomeCards.update(context, manager, intArrayOf(id))
    HomeTeam.look(context, olderThanMs = HomeTeam.FRESH_MS)
  }

  override fun onDeleted(context: Context, ids: IntArray) = HomeCards.forget(context, ids)
}
