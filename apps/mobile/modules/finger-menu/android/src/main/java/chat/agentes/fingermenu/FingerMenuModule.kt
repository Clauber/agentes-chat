package chat.agentes.fingermenu

import android.view.View
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Where the app's Material 3 menu grows from. The menu itself is Compose's, drawn by the app through Expo UI. */
class FingerMenuModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FingerMenu")

    Constant("available") { true }

    // In the window's points. React Native measures a view in a sheet from the sheet's corner.
    AsyncFunction("place") { tag: Int ->
      val view = appContext.findView<View>(tag)?.takeIf { it.isAttachedToWindow }
      view?.let {
        val at = IntArray(2)
        it.getLocationInWindow(at)
        val density = it.resources.displayMetrics.density.toDouble()
        mapOf(
          "x" to at[0] / density,
          "y" to at[1] / density,
          "width" to it.width / density,
          "height" to it.height / density,
        )
      }
    }.runOnQueue(Queues.MAIN)
  }
}
