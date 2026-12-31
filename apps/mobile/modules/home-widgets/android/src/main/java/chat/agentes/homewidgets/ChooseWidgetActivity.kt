package chat.agentes.homewidgets

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle

/** Adding from Widgets or changing a placement in the launcher. A direct pin uses the success callback instead. */
class ChooseWidgetActivity : Activity() {
  private var dialog: AlertDialog? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setResult(RESULT_CANCELED)
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    if (intent.action != AppWidgetManager.ACTION_APPWIDGET_CONFIGURE || !HomeCards.owns(this, id)) {
      finish()
      return
    }

    fun choose(key: String) {
      if (HomeCards.choose(this, id, key)) {
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
      }
    }
    val cards = HomeCards.all(this)
    // With no widget allowed on this phone there is nothing to pick: the person's agents.
    if (cards.isEmpty()) {
      choose(HomeTeam.KEY)
      finish()
      return
    }
    val names = listOf(getString(R.string.home_team_name)) + cards.map { it.optString("title") }
    val keys = listOf(HomeTeam.KEY) + cards.map { it.optString("key") }
    dialog = AlertDialog.Builder(this)
      .setTitle(R.string.home_widget_choose)
      .setItems(names.toTypedArray()) { _, index -> choose(keys[index]) }
      .setNegativeButton(android.R.string.cancel, null)
      .setOnDismissListener { finish() }
      .show()
  }

  override fun onDestroy() {
    // A theme change or rotation recreates this activity. Dismissing the old window must not finish its replacement.
    dialog?.setOnDismissListener(null)
    dialog?.dismiss()
    super.onDestroy()
  }
}
