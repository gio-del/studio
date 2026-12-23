package app.studio.shell

import java.net.URI

enum class LinkTarget { WEBVIEW, EXTERNAL }

/** Inside the WebView only pages of the same address (scheme, host, port); the rest goes to the system app. */
object LinkPolicy {
    fun decide(base: String, link: String): LinkTarget {
        val a = parse(base) ?: return LinkTarget.EXTERNAL
        val b = parse(link) ?: return LinkTarget.EXTERNAL
        return if (a == b) LinkTarget.WEBVIEW else LinkTarget.EXTERNAL
    }

    private fun parse(url: String): Triple<String, String, Int>? = try {
        val u = URI(url)
        val scheme = u.scheme?.lowercase()
        val host = u.host?.lowercase()
        if (scheme != "https" || host == null) null
        else Triple(scheme, host, if (u.port == -1) 443 else u.port)
    } catch (e: Exception) {
        null
    }
}
