package app.studio.shell

/** Recovery after a network error: remembers the page that did not load and says what to reload with «Try again». */
class LoadState(private val base: String) {
    var failedUrl: String? = null
        private set

    val hasError: Boolean get() = failedUrl != null

    fun onError(url: String?) {
        failedUrl = url?.takeIf { LinkPolicy.decide(base, it) == LinkTarget.WEBVIEW } ?: base
    }

    fun onSuccess() {
        failedUrl = null
    }

    /** Address to reload, and clears the error; null if there was no error. */
    fun retry(): String? {
        val target = failedUrl
        failedUrl = null
        return target
    }
}
