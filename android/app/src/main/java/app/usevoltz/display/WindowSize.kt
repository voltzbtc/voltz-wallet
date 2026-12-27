package app.usevoltz.display

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import com.facebook.react.ReactRootView
import com.facebook.react.views.modal.ReactModalHostView

/**
 * The size of the activity's window and of the Modals open over it, sent to React Native again.
 *
 * React Native lays out in dp, and learns a window's size only when its pixels change: the root view
 * when it is measured, a Modal's when it changes size. With density in the activity's configChanges the
 * pixels can stay while the dp moves, or arrive before the new density does, and what is on screen keeps
 * the other display's width. ReactHostImpl.onConfigurationChanged asks for the measure itself only when it
 * sees the text size move, which it misses when the density was read earlier.
 *
 * Called after React Native has read the new density. The same size again changes nothing on screen.
 */
object WindowSize {
  fun sendAgain(activity: Activity) = visit(activity.window.decorView)

  // A Modal's host answers with the views drawn in the Modal's own window as its children, so the walk
  // goes on through them to a Modal opened from inside another.
  private fun visit(view: View) {
    if (view is ReactRootView) {
      view.requestLayout()
    }
    if (view is ReactModalHostView) {
      val root = view.getChildAt(0)?.parent
      if (root is ReactModalHostView.DialogRootViewGroup && root.width > 0) {
        root.updateState(root.width, root.height)
      }
    }
    if (view is ViewGroup) {
      for (index in 0 until view.childCount) {
        view.getChildAt(index)?.let { visit(it) }
      }
    }
  }
}
