package com.carmusic.player

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL

/**
 * תחנות רדיו יהודיות – רשימה סגורה ונבחרת (לא חיפוש פתוח, כדי שלא ייכנס תוכן לא מתאים).
 * כתובת השידור מתעדכנת מהמאגר הפתוח Radio Browser לפי מזהה התחנה; אם הוא לא זמין – כתובת גיבוי.
 */
data class Station(
    val name: String,
    val subtitle: String,
    val uuid: String,
    val fallbackUrl: String?,
)

object Radio {
    val stations = listOf(
        Station("קול חי מיוזיק", "מוזיקה יהודית ללא דיבורים", "7390f369-9957-4ec2-bd83-cb28bac23302", "https://media2.93fm.co.il/livemusic"),
        Station("Chabad.org Music", "ניגונים ומוזיקה חסידית", "4b95137f-1367-464a-8fc1-18492cbb0964", "https://stream.radio.co/sdfd68a101/listen"),
        Station("JewishMusic Stream", "מוזיקה יהודית מכל הסגנונות", "c8028314-5c82-4194-9f6b-677bee41e883", null),
        Station("קול חי", "רדיו חרדי – מוזיקה ותוכניות", "22cb6f71-ca0e-4f53-9093-c4760e646d2d", "https://media2.93fm.co.il/live-new"),
        Station("Chabad.org שיעורים", "שיעורי תורה", "a4926e73-3056-4279-b57d-6549393fdf63", "https://streams.radio.co/s9f35c3afc/listen"),
    )

    private val mirrors = listOf("de1", "nl1", "at1", "fi1")

    /** מחזיר כתובת שידור עדכנית לתחנה */
    suspend fun resolve(s: Station): String? = withContext(Dispatchers.IO) {
        for (m in mirrors) {
            val url = runCatching {
                val c = URL("https://$m.api.radio-browser.info/json/stations/byuuid/${s.uuid}").openConnection() as HttpURLConnection
                c.connectTimeout = 6000
                c.readTimeout = 8000
                c.setRequestProperty("User-Agent", "CarMusic/1.0")
                val arr = JSONArray(c.inputStream.bufferedReader().use { it.readText() })
                arr.optJSONObject(0)?.optString("url_resolved")?.takeIf { it.startsWith("http") }
            }.getOrNull()
            if (url != null) return@withContext url
        }
        s.fallbackUrl
    }
}
