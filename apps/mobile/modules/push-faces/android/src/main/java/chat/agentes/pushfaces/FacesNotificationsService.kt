package chat.agentes.pushfaces

import android.content.Context
import android.content.Intent
import chat.agentes.homewidgets.HomeWidgetProvider
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoHandlingDelegate
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import expo.modules.notifications.service.interfaces.HandlingDelegate
import expo.modules.notifications.service.interfaces.PresentationDelegate
import kotlinx.coroutines.runBlocking
import expo.modules.notifications.notifications.model.Notification as ExpoNotification

/**
 * expo-notifications' receiver with two changes: a push from someone is presented as their conversation, with their face
 * (`Conversations`; ADR 0071, addendum of 2026-12-10), and a call rings by itself (`CallRings`, ADR 0298). Declared in
 * this module's manifest ahead of expo's own by its intent filter's priority, so expo-notifications sends its work here;
 * everything else (taps, buttons, categories, scheduling, dismissing) is expo's, unchanged.
 */
class FacesNotificationsService : NotificationsService() {
  override fun getPresentationDelegate(context: Context): PresentationDelegate = FacesPresentationDelegate(context)

  override fun getHandlingDelegate(context: Context): HandlingDelegate = RingsHandlingDelegate(context)
}

/** A call's pushes first (`CallRings.push`). The rest is expo's: the open app's code hears it, or it is shown. */
internal class RingsHandlingDelegate(
  private val context: Context,
  private val expo: ExpoHandlingDelegate = ExpoHandlingDelegate(context),
) : HandlingDelegate by expo {
  override fun handleNotification(notification: ExpoNotification) {
    val act = runCatching { CallRings.push(context, notification) }.getOrDefault(RingBook.Act.AS_TODAY)
    if (act == RingBook.Act.NOTHING) return
    // Over the lock screen only the call shows, though to expo-notifications the app is in front.
    if (CallRings.inFront()) return expo.handleNotification(notification)
    val content = notification.notificationRequest.content
    if (content.title.isNullOrEmpty() && content.text.isNullOrEmpty()) return
    NotificationsService.present(context, notification)
  }
}

internal class FacesPresentationDelegate(context: Context) : ExpoPresentationDelegate(context) {
  override fun presentNotification(notification: ExpoNotification, behavior: NotificationBehaviorRecord?) {
    val data = CallRings.dataOf(notification)
    if (data == null || !CallRings.isRing(data) || behavior?.shouldPresentAlert == false) {
      return super.presentNotification(notification, behavior)
    }
    // Before this answers, so the process stays until it rings.
    CallRings.ring(context, data, runBlocking { plain(notification, behavior) }, behavior?.shouldPlaySound == false)
  }

  /** Android gives expo-notifications no way to a ring its service holds (`CallRings.numberOf`). */
  override fun dismissNotifications(identifiers: Collection<String>) {
    super.dismissNotifications(identifiers)
    for (id in identifiers) CallRings.takeDown(context, id)
  }

  /** expo-notifications' own notification for a push. */
  private suspend fun plain(notification: ExpoNotification, behavior: NotificationBehaviorRecord?) =
    super.createNotification(notification, behavior)

  override suspend fun createNotification(
    notification: ExpoNotification,
    notificationBehavior: NotificationBehaviorRecord?,
  ): android.app.Notification {
    val built = super.createNotification(notification, notificationBehavior)
    val trigger = notification.notificationRequest.trigger as? FirebaseNotificationTrigger
    val from = trigger?.let { Sender.of(it.remoteMessage) }
    // It just finished something or needs the person, so what the Home Screen says of it may be old (ADR 0307).
    if (from?.agent == true) {
      context.sendBroadcast(Intent(context, HomeWidgetProvider::class.java).setAction(HomeWidgetProvider.SPOKE))
    }
    // A face is never worth the push: anything that fails leaves expo's notification as it was.
    val made =
      from?.let { runCatching { Conversations.dress(context, built, it, System.currentTimeMillis()) }.getOrNull() }
    CallRings.said()
    return made ?: built
  }
}
