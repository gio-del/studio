package app.studio.shell

import android.content.Context

class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("studio", Context.MODE_PRIVATE)
    var serverUrl: String?
        get() = prefs.getString("server_url", null)
        set(v) = prefs.edit().putString("server_url", v).apply()
    var remindersOn: Boolean
        get() = prefs.getBoolean("reminders_on", false)
        set(v) = prefs.edit().putBoolean("reminders_on", v).apply()
    /** Chiave `data|ora|area` dell'ultimo promemoria mostrato: una voce non suona due volte. */
    var lastReminder: String?
        get() = prefs.getString("last_reminder", null)
        set(v) = prefs.edit().putString("last_reminder", v).apply()
}
