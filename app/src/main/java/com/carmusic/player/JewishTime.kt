package com.carmusic.player

import android.icu.text.DateFormat
import android.icu.util.HebrewCalendar
import android.icu.util.ULocale
import android.icu.util.Calendar as IcuCalendar
import java.util.Calendar

/** לוח שנה עברי, חגים, ומצב שבת – הכל מחושב במכשיר, בלי אינטרנט */
object JewishTime {
    private const val DAY = 24L * 60 * 60 * 1000

    data class Holiday(
        val name: String,
        val categories: List<String>,   // שמות תיקיות שמתאימות לחג
        val month: Int, val day: Int,
        val days: Int,                  // כמה ימים החג נמשך
        val lead: Int                   // כמה ימים לפני להתחיל להציג את השירים
    )

    val holidays = listOf(
        Holiday("ימים נוראים", listOf("ימים נוראים", "סליחות", "ראש השנה", "יום כיפור"), HebrewCalendar.TISHRI, 1, 10, 30),
        Holiday("סוכות", listOf("סוכות", "שמחת תורה", "שמחת בית השואבה"), HebrewCalendar.TISHRI, 15, 9, 4),
        Holiday("חנוכה", listOf("חנוכה"), HebrewCalendar.KISLEV, 25, 8, 24),
        Holiday("ט״ו בשבט", listOf("טו בשבט"), HebrewCalendar.SHEVAT, 15, 1, 7),
        Holiday("פורים", listOf("פורים"), HebrewCalendar.ADAR, 14, 2, 30),
        Holiday("פסח", listOf("פסח"), HebrewCalendar.NISAN, 15, 8, 30),
        Holiday("ל״ג בעומר", listOf("לג בעומר"), HebrewCalendar.IYAR, 18, 1, 10),
        Holiday("שבועות", listOf("שבועות"), HebrewCalendar.SIVAN, 6, 2, 7),
        Holiday("תשעה באב", listOf("תשעה באב"), HebrewCalendar.AV, 9, 1, 0),
    )

    data class Occurrence(val holiday: Holiday, val start: Long, val end: Long)

    private fun occurrences(now: Long): List<Occurrence> {
        val cur = HebrewCalendar().apply { timeInMillis = now }.get(IcuCalendar.YEAR)
        val out = mutableListOf<Occurrence>()
        for (y in cur - 1..cur + 1) for (h in holidays) {
            val c = HebrewCalendar()
            c.clear()
            c.set(y, h.month, h.day)
            val start = c.timeInMillis
            out += Occurrence(h, start, start + h.days * DAY)
        }
        return out.sortedBy { it.start }
    }

    /** חגים שהעונה שלהם פעילה עכשיו (לפני החג או בזמן החג) */
    fun activeSeasons(now: Long = System.currentTimeMillis()): List<Occurrence> =
        occurrences(now).filter { now >= it.start - it.holiday.lead * DAY && now < it.end }

    /** החג הבא שעוד לא התחיל, ובעוד כמה ימים */
    fun nextHoliday(now: Long = System.currentTimeMillis()): Pair<Holiday, Int>? {
        val o = occurrences(now).firstOrNull { it.start > now } ?: return null
        val days = ((o.start - startOfDay(now)) / DAY).toInt()
        return o.holiday to days
    }

    /** תאריך עברי, למשל "כ״ג בכסלו תשפ״ז" */
    fun hebrewDate(now: Long = System.currentTimeMillis()): String = runCatching {
        val cal = HebrewCalendar().apply { timeInMillis = now }
        DateFormat.getDateInstance(cal, DateFormat.LONG, ULocale("he_IL@calendar=hebrew;numbers=hebr")).format(cal.time)
    }.getOrDefault("")

    enum class ShabbatMode { NONE, SHABBAT, MOTZASH }

    /** שירי שבת: מחמישי בלילה (18:00) עד מוצאי שבת. מלווה מלכה: מוצאי שבת עד הבוקר */
    fun shabbatMode(now: Long = System.currentTimeMillis()): ShabbatMode {
        val c = Calendar.getInstance().apply { timeInMillis = now }
        val dow = c.get(Calendar.DAY_OF_WEEK)
        val h = c.get(Calendar.HOUR_OF_DAY)
        return when {
            dow == Calendar.THURSDAY && h >= 18 -> ShabbatMode.SHABBAT
            dow == Calendar.FRIDAY -> ShabbatMode.SHABBAT
            dow == Calendar.SATURDAY && h < 18 -> ShabbatMode.SHABBAT
            dow == Calendar.SATURDAY -> ShabbatMode.MOTZASH
            dow == Calendar.SUNDAY && h < 4 -> ShabbatMode.MOTZASH
            else -> ShabbatMode.NONE
        }
    }

    fun greeting(now: Long = System.currentTimeMillis()): String {
        val h = Calendar.getInstance().apply { timeInMillis = now }.get(Calendar.HOUR_OF_DAY)
        return when (h) {
            in 5..11 -> "בוקר טוב"
            in 12..16 -> "צהריים טובים"
            in 17..21 -> "ערב טוב"
            else -> "לילה טוב"
        }
    }

    private fun startOfDay(t: Long): Long = Calendar.getInstance().apply {
        timeInMillis = t; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis
}

/** קבוצות הקטגוריות (כמו בזינג). תיקייה שלא מופיעה כאן נכנסת ל"סגנונות" */
object Categories {
    val groups: List<Pair<String, List<String>>> = listOf(
        "סגנונות" to listOf("חסידי", "קצבי", "אידיש", "אקפלה", "ווקאלי", "רגוע", "חתונות", "מזרחי", "קרליבך", "אינסטרומנטלי", "ישראלי"),
        "שבת ותפילה" to listOf("שבת", "מלווה מלכה", "ראש חודש", "חזנות", "תפילות"),
        "חגים ומועדים" to JewishTime.holidays.flatMap { it.categories },
        "ילדים" to listOf("ילדים", "שירי ילדים", "סיפורי ילדים"),
        "שיעורים" to listOf("שיעורים", "שיעורי תורה", "פודקאסטים"),
    )

    /** משווה שמות בלי גרשיים ורווחים מיותרים: ט"ו בשבט = ט״ו בשבט = טו בשבט */
    fun norm(s: String) = s.replace(Regex("[\"'״׳`]"), "").replace(Regex("\\s+"), " ").trim()

    fun same(a: String, b: String) = norm(a) == norm(b)

    fun groupOf(category: String): String =
        groups.drop(1).firstOrNull { (_, l) -> l.any { same(it, category) } }?.first ?: "סגנונות"
}
