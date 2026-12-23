package app.studio.shell

import android.content.Context
import android.webkit.CookieManager
import java.net.HttpURLConnection
import java.net.URL

/** The only read of GET /api/overview (WebView session cookie): used by the widget and the reminder, the data is in WidgetStore. */
object OverviewSync {
    private const val MAX_BODY = 512 * 1024
    /** Data read less than this long ago is not read again (widget and reminder do not make two requests for the same data). */
    const val FRESH_MS = 5L * 60 * 1000

    /** Any error: the failure is recorded and the last data stays. */
    fun fetchAndStore(context: Context) {
        val store = WidgetStore(context)
        val base = Settings(context).serverUrl
        if (base == null) { store.markFailed(); return }
        var conn: HttpURLConnection? = null
        try {
            val cookie = CookieManager.getInstance().getCookie(base)
            if (cookie.isNullOrEmpty()) { store.markFailed(); return }
            conn = URL(base + "api/overview").openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            conn.setRequestProperty("Cookie", cookie)
            conn.setRequestProperty("Accept", "application/json")
            if (conn.responseCode != 200) { store.markFailed(); return }
            val body = conn.inputStream.use { readLimited(it) }.toString(Charsets.UTF_8)
            if (StreakParser.parse(body) == null) store.markFailed() else store.save(body, System.currentTimeMillis())
        } catch (e: Exception) {
            store.markFailed()
        } finally {
            conn?.disconnect()
        }
    }

    /** Reads again only if the last data is older than FRESH_MS. */
    fun fetchIfStale(context: Context) {
        val store = WidgetStore(context)
        val age = System.currentTimeMillis() - store.fetchedAt
        if (store.json != null && store.lastOk && age in 0..FRESH_MS) return
        fetchAndStore(context)
    }

    private fun readLimited(input: java.io.InputStream): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (out.size() < MAX_BODY) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }
}
