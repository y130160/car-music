package com.carmusic.player

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class Song(
    val id: String,
    val title: String,
    val artist: String,
    val category: String,
    val source: String,
    val url: String,
)

/** מקור = קישור מרכזי אחד (סקריפט דרייב או Worker של R2) */
data class Source(val name: String, val url: String)

data class LoadResult(val songs: List<Song>, val errors: List<String>)

class Library(context: Context) {
    private val prefs = context.getSharedPreferences("car_music", Context.MODE_PRIVATE)

    // ---------- מקורות ----------
    fun loadSources(): List<Source> {
        val raw = prefs.getString("sources", null) ?: return emptyList()
        val arr = JSONArray(raw)
        return (0 until arr.length()).map {
            val o = arr.getJSONObject(it)
            Source(o.optString("name"), o.getString("url"))
        }
    }

    fun saveSources(list: List<Source>) {
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("name", it.name).put("url", it.url)) }
        prefs.edit().putString("sources", arr.toString()).apply()
    }

    // ---------- רשימת שירים שמורה (כדי שהאפליקציה תעלה מיד גם בלי קליטה) ----------
    fun loadCachedSongs(): List<Song> =
        prefs.getString("songs_cache", null)?.let { runCatching { parse(it, "") }.getOrNull() } ?: emptyList()

    private fun saveCachedSongs(songs: List<Song>) {
        val arr = JSONArray()
        songs.forEach {
            arr.put(
                JSONObject().put("id", it.id).put("title", it.title).put("artist", it.artist)
                    .put("category", it.category).put("source", it.source).put("url", it.url)
            )
        }
        prefs.edit().putString("songs_cache", arr.toString()).apply()
    }

    var lastSongId: String?
        get() = prefs.getString("last_song", null)
        set(v) { prefs.edit().putString("last_song", v).apply() }

    /** מושך את כל המקורות במקביל ומאחד לרשימה אחת */
    suspend fun fetchAll(sources: List<Source>): LoadResult = coroutineScope {
        val results = sources.map { src ->
            async(Dispatchers.IO) {
                runCatching { parse(httpGet(src.url), src.name) }
                    .fold(
                        { Pair<List<Song>, String?>(it, null) },
                        { Pair<List<Song>, String?>(emptyList(), "${src.name.ifBlank { src.url }}: ${it.message ?: "שגיאה"}") }
                    )
            }
        }.awaitAll()
        val songs = results.flatMap { it.first }.distinctBy { it.id }
        val errors = results.mapNotNull { it.second }
        if (songs.isNotEmpty() || errors.isEmpty()) withContext(Dispatchers.IO) { saveCachedSongs(songs) }
        LoadResult(songs, errors)
    }

    private fun httpGet(url: String): String {
        var current = URL(url)
        repeat(5) {
            val c = current.openConnection() as HttpURLConnection
            c.connectTimeout = 15000
            c.readTimeout = 60000
            c.instanceFollowRedirects = false
            c.setRequestProperty("Accept", "application/json")
            val code = c.responseCode
            if (code in 300..399) {
                val loc = c.getHeaderField("Location") ?: error("הפניה בלי כתובת")
                current = URL(current, loc)
                c.disconnect()
                return@repeat
            }
            if (code != 200) error("שרת החזיר $code")
            return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
        error("יותר מדי הפניות")
    }

    private fun parse(json: String, sourceName: String): List<Song> {
        val trimmed = json.trim()
        if (!trimmed.startsWith("[")) error("התשובה אינה רשימת שירים (בדוק שהקישור נכון ושהגישה היא Anyone)")
        val arr = JSONArray(trimmed)
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val url = o.optString("url")
            if (url.isBlank()) return@mapNotNull null
            Song(
                id = o.optString("id").ifBlank { url },
                title = o.optString("title").ifBlank { "ללא שם" },
                artist = o.optString("artist"),
                category = o.optString("category").ifBlank { "כללי" },
                source = o.optString("source").ifBlank { sourceName },
                url = url,
            )
        }
    }
}
