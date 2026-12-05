package app.studio.shell

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Promemoria dello studio: lavoro WorkManager (nessuna sveglia esatta, nessun permesso speciale) che a ogni giro legge il dato
 * condiviso con il widget, mostra la voce di calendario di cui è l'ora e si riprogramma per la prossima (al massimo tra 30 minuti).
 */
class ReminderWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val app = applicationContext
        val settings = Settings(app)
        if (!settings.remindersOn) return Result.success()
        try {
            OverviewSync.fetchIfStale(app)
            StreakWidgetProvider.requestUpdate(app)
            val plan = ReminderPlanner.parse(WidgetStore(app).json)
            val cal = Calendar.getInstance()
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
            val due = ReminderPlanner.due(plan, today, nowMin, settings.lastReminder)
            if (due != null && canNotify(app)) {
                notify(app, due)
                settings.lastReminder = "$today|${due.key}"
            }
        } catch (e: Exception) {
            // mai far cadere l'app: si riprova al prossimo giro
        }
        schedule(app, ReminderPlanner.minutesUntilNext(
            ReminderPlanner.parse(WidgetStore(app).json),
            SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date()),
            Calendar.getInstance().let { it.get(Calendar.HOUR_OF_DAY) * 60 + it.get(Calendar.MINUTE) }), replace = true)
        return Result.success()
    }

    companion object {
        private const val WORK = "promemoria_studio"
        private const val CHANNEL = "promemoria_studio"
        private const val MAX_WAIT_MIN = 30L

        fun canNotify(context: Context): Boolean =
            Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        /** Attiva: programma il primo giro. Disattiva: toglie ogni lavoro. */
        fun setEnabled(context: Context, on: Boolean) {
            Settings(context).remindersOn = on
            if (on) schedule(context, 1, replace = false) else WorkManager.getInstance(context).cancelUniqueWork(WORK)
        }

        /** All'apertura dell'app: se è acceso, il lavoro c'è (KEEP non sposta quello già in coda). */
        fun ensureScheduled(context: Context) {
            if (Settings(context).remindersOn) schedule(context, 1, replace = false)
        }

        private fun schedule(context: Context, untilNextMin: Int?, replace: Boolean) {
            val wait = minOf(untilNextMin?.toLong() ?: MAX_WAIT_MIN, MAX_WAIT_MIN).coerceAtLeast(1)
            val req = OneTimeWorkRequestBuilder<ReminderWorker>().setInitialDelay(wait, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniqueWork(WORK, if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, req)
        }

        private fun notify(context: Context, e: PlanEntry) {
            val nm = context.getSystemService(NotificationManager::class.java)
            if (Build.VERSION.SDK_INT >= 26) {
                nm.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.reminder_channel), NotificationManager.IMPORTANCE_DEFAULT))
            }
            val open = Intent(context, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_TODAY, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val pi = PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val n = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_flame_on)
                .setContentTitle(context.getString(R.string.reminder_title, e.title, e.minutes))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            nm.notify(1, n)
        }
    }
}
