package chat.agentes.edgegrip

import android.content.Context
import android.graphics.Rect
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

/**
 * Something a finger drags near a side of the screen (ADR 0339). A finger that lands there and goes inwards is the
 * system's way back, which takes it from the app: the system leaves alone what a view says is its own, as its own
 * handles of a text do. The view draws nothing, and wherever it goes on the screen what it keeps goes with it.
 */
class EdgeGripModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("EdgeGrip")

    View(EdgeGripView::class) {}
  }
}

class EdgeGripView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    // The gesture itself came with Android 10.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    systemGestureExclusionRects = listOf(Rect(0, 0, right - left, bottom - top))
  }
}
