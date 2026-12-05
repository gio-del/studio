package app.studio.shell

import org.junit.Assert.*
import org.junit.Test

class ReminderPlannerTest {
    private fun json(plan: String, date: String = "2026-12-05") =
        """{"date":"$date","todayPlan":$plan,"areas":[{"area":"algoritmi","title":"Algoritmi"},{"area":"sistemi","title":"Sistemi"}]}"""
    private val two = json("""[{"area":"sistemi","time":"08:00","minutes":30},{"area":"algoritmi","time":"19:00","minutes":60}]""")
    private fun min(h: Int, m: Int) = h * 60 + m

    @Test fun parsesEntriesWithTitles() {
        val p = ReminderPlanner.parse(two)!!
        assertEquals(listOf("Sistemi", "Algoritmi"), p.entries.map { it.title })
        assertEquals(60, p.entries[1].minutes)
    }

    @Test fun emptyCalendarOrRestOrDoneMeansNothing() {
        val p = ReminderPlanner.parse(json("[]"))
        assertNull(ReminderPlanner.due(p, "2026-12-05", min(8, 0), null))
        assertNull(ReminderPlanner.minutesUntilNext(p, "2026-12-05", min(7, 0)))
    }

    @Test fun notifiesWhenTimeArrivesOnce() {
        val p = ReminderPlanner.parse(two)
        assertNull(ReminderPlanner.due(p, "2026-12-05", min(7, 59), null))
        assertEquals("sistemi", ReminderPlanner.due(p, "2026-12-05", min(8, 0), null)?.area)
        assertEquals("sistemi", ReminderPlanner.due(p, "2026-12-05", min(8, 15), null)?.area)
        assertNull(ReminderPlanner.due(p, "2026-12-05", min(8, 15), "2026-12-05|sistemi|08:00"))
    }

    @Test fun pastTimeIsNotNotified() {
        val p = ReminderPlanner.parse(two)
        assertNull(ReminderPlanner.due(p, "2026-12-05", min(8, 21), null))
        assertNull(ReminderPlanner.due(p, "2026-12-05", min(22, 0), null))
        assertNull(ReminderPlanner.minutesUntilNext(p, "2026-12-05", min(22, 0)))
    }

    @Test fun nextEntryDistance() {
        val p = ReminderPlanner.parse(two)
        assertEquals(60, ReminderPlanner.minutesUntilNext(p, "2026-12-05", min(7, 0)))
        assertEquals(min(19, 0) - min(8, 30), ReminderPlanner.minutesUntilNext(p, "2026-12-05", min(8, 30)))
    }

    @Test fun dataOfAnotherDayIsIgnored() {
        val p = ReminderPlanner.parse(two)
        assertNull(ReminderPlanner.due(p, "2026-12-06", min(8, 0), null))
        assertNull(ReminderPlanner.minutesUntilNext(p, "2026-12-06", min(7, 0)))
    }

    @Test fun badInputDoesNotCrash() {
        assertNull(ReminderPlanner.parse(null))
        assertNull(ReminderPlanner.parse("<html>"))
        assertNull(ReminderPlanner.parse("""{"date":"2026-12-05"}"""))
        val p = ReminderPlanner.parse(json("""[{"area":"x","time":"25:99","minutes":30},{"area":"x","time":"09:00","minutes":0},"a",{"area":"y","time":"10:00","minutes":15}]"""))!!
        assertEquals(listOf("y"), p.entries.map { it.area })
    }
}
