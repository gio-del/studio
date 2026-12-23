package app.studio.shell

import android.app.Activity
import android.content.res.Configuration
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/** Space (left, top, right, bottom) to give a container so that it does not end up under the system bars. */
object InsetPadding {
    fun compute(
        left: Int, top: Int, right: Int, bottom: Int,
        viewX: Int, viewY: Int, viewW: Int, viewH: Int,
        rootW: Int, rootH: Int,
    ): IntArray = intArrayOf(
        maxOf(0, left - viewX),
        maxOf(0, top - viewY),
        maxOf(0, right - (rootW - viewX - viewW)),
        maxOf(0, bottom - (rootH - viewY - viewH)),
    )

    /**
     * Android 15 draws the app under the system bars and the keyboard: the page stays in the
     * free space (only the part of the bars that the view really covers is removed).
     */
    fun install(activity: Activity, view: View) {
        val night = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(activity.window, view).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
        val mask = WindowInsetsCompat.Type.systemBars() or
            WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
        val base = intArrayOf(view.paddingLeft, view.paddingTop, view.paddingRight, view.paddingBottom)
        ViewCompat.setOnApplyWindowInsetsListener(view) { v, insets ->
            val bars = insets.getInsets(mask)
            val loc = IntArray(2)
            v.getLocationInWindow(loc)
            val root = v.rootView
            val p = compute(
                bars.left, bars.top, bars.right, bars.bottom,
                loc[0], loc[1], v.width, v.height, root.width, root.height,
            )
            v.setPadding(base[0] + p[0], base[1] + p[1], base[2] + p[2], base[3] + p[3])
            insets
        }
        var lastTop = Int.MIN_VALUE
        view.addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
            val loc = IntArray(2)
            v.getLocationInWindow(loc)
            if (loc[1] != lastTop) {
                lastTop = loc[1]
                ViewCompat.requestApplyInsets(v)
            }
        }
    }
}
