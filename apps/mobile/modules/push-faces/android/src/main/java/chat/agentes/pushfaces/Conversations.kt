package chat.agentes.pushfaces

import android.app.Notification
import android.app.Person
import android.content.Context
import android.content.LocusId
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/**
 * A push from someone as their conversation (ADR 0071, addendum of 2026-12-10): expo-notifications' notification, its
 * tap, buttons, channel and data unchanged, with the sender's name as the title, what they did over the text
 * (`line`), and their face where the app's icon was. From Android 9 a `MessagingStyle` with the sender as its `Person`;
 * from Android 11 backed by a long-lived shortcut per sender, which is what makes it a conversation (the face in the
 * icon's place, the conversations' section). Earlier, the face as the large icon.
 *
 * Where the push names its workspace (addendum of 2026-12-23), the title is the workspace and the sender's name goes
 * before what they said, as a group's messages read. Beside the name, one of the two was cut on most phones, and
 * Android leaves the header's own line (`subText`) out of a conversation.
 *
 * Somebody's words can be heard and answered from Android Auto (`car`, ADR 0354). With the phone on a car's screen the
 * text is what its voice reads, whole, after what was said in that conversation before and nobody heard yet, and the
 * face goes with it, since a car shows no conversation's icon.
 */
internal object Conversations {
  fun dress(
    context: Context,
    built: Notification,
    from: Sender,
    now: Long,
    face: Bitmap = Faces.of(context, from),
    car: CarNotice? = null,
  ): Notification {
    // Expo built it as a long text, with AndroidX, which leaves that style's name behind and believes it before the
    // style itself: whoever reads the notification with it (a car does) would find no conversation, and stay silent.
    // It goes before the builder is made: the builder writes what it was made from over its own extras.
    built.extras.remove(NotificationCompat.EXTRA_COMPAT_TEMPLATE)
    val builder = Notification.Builder.recoverBuilder(context, built)
    val inCar = car != null && CarNotice.inCar(context)
    val short = built.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }
    val said = car?.spoken?.takeIf { inCar } ?: short
    val text = listOfNotNull(from.line, said).joinToString("\n")
    builder.setContentTitle(from.name).setContentText(text)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      // Its header still says the workspace (`subText`, expo-notifications').
      return builder.setLargeIcon(face).setStyle(Notification.BigTextStyle().bigText(text)).build()
    }
    val sender = Person.Builder().setKey(from.key).setName(from.name).setIcon(Icon.createWithBitmap(face)).build()
    val me = Person.Builder().setName(context.applicationInfo.loadLabel(context.packageManager)).build()
    val unheard = car?.takeIf { inCar }?.unheard(context).orEmpty()
    val names = (unheard.mapNotNull { it.person?.name?.toString() } + from.name).distinct()
    val title = from.workspace ?: names.joinToString(", ").takeIf { names.size > 1 }
    val style = Notification.MessagingStyle(me).setGroupConversation(title != null)
    if (title != null) {
      style.setConversationTitle(title)
      builder.setContentTitle(title).setSubText(null)
    }
    val newest = Notification.MessagingStyle.Message(text, car?.at ?: now, sender)
    (unheard.map { Notification.MessagingStyle.Message(it.text ?: "", it.timestamp, personOf(context, it)) } + newest)
      // Firebase may bring a push twice.
      .distinctBy { it.timestamp to it.text.toString() }
      .sortedBy { it.timestamp }
      .forEach { style.addMessage(it) }
    builder.setStyle(style)
    val shortcut = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && names.size == 1 && publish(context, from, face)
    if (shortcut) builder.setShortcutId(from.key).setLocusId(LocusId(from.key))
    if (!shortcut || inCar) builder.setLargeIcon(face)
    if (car != null) builder.addExtras(car.actions(context))
    return builder.build()
  }

  /** Who said a message of a notification that is already there. */
  @RequiresApi(Build.VERSION_CODES.P)
  private fun personOf(context: Context, message: NotificationCompat.MessagingStyle.Message): Person? =
    message.person?.let {
      Person.Builder().setKey(it.key).setName(it.name).setIcon(it.icon?.toIcon(context)).build()
    }

  /** Their conversation's shortcut, published (or refreshed) before the notification that names it. */
  private fun publish(context: Context, from: Sender, face: Bitmap): Boolean {
    return runCatching {
      val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return false
      val icon = IconCompat.createWithBitmap(face)
      val person =
        androidx.core.app.Person.Builder().setKey(from.key).setName(from.name).setIcon(icon).build()
      val shortcut =
        ShortcutInfoCompat.Builder(context, from.key)
          // The system writes this label over the notification's title.
          .setShortLabel(from.workspace ?: from.name)
          .setLongLived(true)
          .setPerson(person)
          .setIcon(icon)
          .setIntent(open)
          .setLocusId(LocusIdCompat(from.key))
          .build()
      ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
      true
    }.getOrDefault(false)
  }
}
