package app.studio.shell

import org.json.JSONArray
import org.json.JSONObject

data class PlanEntry(val area: String, val title: String, val time: String, val minutes: Int) {
    /** Minuti dalla mezzanotte, o -1 se l'ora non è HH:MM. */
    val minuteOfDay: Int get() {
        val m = Regex("""(\d{2}):(\d{2})""").matchEntire(time) ?: return -1
        val h = m.groupValues[1].toInt(); val mi = m.groupValues[2].toInt()
        return if (h > 23 || mi > 59) -1 else h * 60 + mi
    }
    val key: String get() = "$area|$time"
}

/** Voci di oggi di /api/overview (`todayPlan`, già senza riposo e «Fatto per oggi») e la data a cui si riferiscono. */
data class Plan(val date: String, val entries: List<PlanEntry>)

/** Calcolo puro «quando notificare»: nessun accesso ad Android. */
object ReminderPlanner {
    /** Quanto dopo l'ora una voce si può ancora notificare (il lavoro in background non è puntuale). */
    const val WINDOW_MIN = 20

    fun parse(text: String?): Plan? {
        if (text.isNullOrBlank()) return null
        val root = try { JSONObject(text) } catch (e: Exception) { return null }
        val date = root.opt("date") as? String ?: return null
        val arr = root.opt("todayPlan") as? JSONArray ?: return null
        val titles = HashMap<String, String>()
        val areas = root.opt("areas") as? JSONArray
        if (areas != null) for (i in 0 until areas.length()) {
            val a = areas.opt(i) as? JSONObject ?: continue
            val id = a.opt("area") as? String ?: continue
            titles[id] = (a.opt("title") as? String)?.takeIf { it.isNotBlank() } ?: id
        }
        val out = ArrayList<PlanEntry>()
        for (i in 0 until arr.length()) {
            val o = arr.opt(i) as? JSONObject ?: continue
            val area = o.opt("area") as? String ?: continue
            val time = o.opt("time") as? String ?: continue
            val minutes = (o.opt("minutes") as? Number)?.toInt() ?: continue
            val e = PlanEntry(area, titles[area] ?: area, time, minutes)
            if (e.minuteOfDay >= 0 && minutes > 0) out.add(e)
        }
        return Plan(date, out.sortedBy { it.minuteOfDay })
    }

    /** La voce da notificare adesso: l'ora è passata da non più di WINDOW_MIN minuti e non è già stata mostrata. Dato di un altro giorno: nessuna. */
    fun due(plan: Plan?, today: String, nowMinute: Int, lastShown: String?): PlanEntry? {
        if (plan == null || plan.date != today) return null
        return plan.entries.lastOrNull { nowMinute >= it.minuteOfDay && nowMinute - it.minuteOfDay <= WINDOW_MIN && "$today|${it.key}" != lastShown }
    }

    /** Minuti fino alla prossima voce di oggi (> 0), o null se non ce ne sono (calendario vuoto, riposo, già fatto, ore passate). */
    fun minutesUntilNext(plan: Plan?, today: String, nowMinute: Int): Int? {
        if (plan == null || plan.date != today) return null
        return plan.entries.firstOrNull { it.minuteOfDay > nowMinute }?.let { it.minuteOfDay - nowMinute }
    }
}
