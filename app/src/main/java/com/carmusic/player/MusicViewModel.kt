package com.carmusic.player

import android.app.Application
import android.content.ComponentName
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MusicViewModel(app: Application) : AndroidViewModel(app) {
    private val library = Library(app)

    var sources by mutableStateOf(library.loadSources())
        private set
    var allSongs by mutableStateOf(library.loadCachedSongs())
        private set
    var loading by mutableStateOf(false)
        private set
    var errors by mutableStateOf<List<String>>(emptyList())
        private set

    var query by mutableStateOf("")
    var showHome by mutableStateOf(true)
    var showRadio by mutableStateOf(false)
    var nowTitle by mutableStateOf<String?>(null)
        private set
    var nowArtist by mutableStateOf<String?>(null)
        private set
    var radioError by mutableStateOf<String?>(null)
        private set
    var recentIds by mutableStateOf(library.loadRecent())
        private set
    var playCounts by mutableStateOf(library.loadCounts())
        private set
    var category by mutableStateOf<String?>(null)

    // מצב הנגן
    var isPlaying by mutableStateOf(false)
        private set
    var currentId by mutableStateOf<String?>(null)
        private set
    var shuffle by mutableStateOf(false)
        private set
    var position by mutableStateOf(0L)
        private set
    var duration by mutableStateOf(0L)
        private set

    private var controller: MediaController? = null

    // עדכון אוטומטי
    var update by mutableStateOf<Updater.Update?>(null)
        private set
    var updateProgress by mutableStateOf<Float?>(null)
        private set
    var updateError by mutableStateOf<String?>(null)
        private set
    val appVersion: Int = Updater.currentVersion(app)

    val categories: List<String> get() = allSongs.map { it.category }.distinct().sortedWith(compareBy<String>({ it == "כללי" }, { it }))

    val filtered: List<Song>
        get() {
            val q = query.trim()
            return allSongs.filter { s ->
                (category == null || s.category == category) &&
                    (q.isEmpty() || s.title.contains(q, true) || s.artist.contains(q, true))
            }
        }

    val current: Song? get() = allSongs.firstOrNull { it.id == currentId }

    init {
        connectPlayer()
        refresh()
        viewModelScope.launch { update = Updater.check(getApplication()) }
        viewModelScope.launch {
            while (true) {
                controller?.let { position = it.currentPosition; duration = it.duration.coerceAtLeast(0) }
                delay(500)
            }
        }
    }

    private fun connectPlayer() {
        val ctx = getApplication<Application>()
        val token = SessionToken(ctx, ComponentName(ctx, PlaybackService::class.java))
        val future = MediaController.Builder(ctx, token).buildAsync()
        future.addListener({
            val c = runCatching { future.get() }.getOrNull() ?: return@addListener
            controller = c
            c.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(playing: Boolean) { isPlaying = playing }
                override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                    currentId = item?.mediaId
                    nowTitle = item?.mediaMetadata?.title?.toString()
                    nowArtist = item?.mediaMetadata?.artist?.toString()
                    item?.mediaId?.takeIf { !it.startsWith("radio:") }?.let {
                        library.lastSongId = it
                        val (r, c) = library.recordPlay(it)
                        recentIds = r
                        playCounts = c
                    }
                }
                override fun onShuffleModeEnabledChanged(enabled: Boolean) { shuffle = enabled }
            })
            isPlaying = c.isPlaying
            currentId = c.currentMediaItem?.mediaId ?: library.lastSongId
            shuffle = c.shuffleModeEnabled
        }, ContextCompat.getMainExecutor(ctx))
    }

    /** כל המקורות: הקבועים + מה שהמשתמש הוסיף */
    val allSources: List<Source> get() = Library.builtIn + sources

    fun refresh() {
        viewModelScope.launch {
            loading = true
            val r = library.fetchAll(allSources)
            if (r.songs.isNotEmpty() || r.errors.isEmpty()) allSongs = r.songs
            errors = r.errors
            loading = false
        }
    }

    fun addSource(name: String, url: String) {
        val u = url.trim()
        if (!u.startsWith("http")) return
        sources = sources + Source(name.trim().ifBlank { "מקור ${sources.size + 1}" }, u)
        library.saveSources(sources)
        refresh()
    }

    fun removeSource(s: Source) {
        sources = sources - s
        library.saveSources(sources)
        allSongs = allSongs.filter { it.source != s.name }
        refresh()
    }

    // ---------- נתונים למסך הבית ----------
    fun songsIn(cats: Collection<String>): List<Song> =
        allSongs.filter { s -> cats.any { Categories.same(it, s.category) } }

    val recentSongs: List<Song>
        get() { val byId = allSongs.associateBy { it.id }; return recentIds.mapNotNull { byId[it] } }

    val topSongs: List<Song>
        get() = allSongs.filter { (playCounts[it.id] ?: 0) > 0 }.sortedByDescending { playCounts[it.id] ?: 0 }.take(30)

    /** קטגוריות לפי קבוצות, רק אלו שיש בהן שירים */
    val groupedCategories: List<Pair<String, List<String>>>
        get() {
            val cats = categories
            return Categories.groups.map { (g, _) -> g to cats.filter { Categories.groupOf(it) == g } }
                .filter { it.second.isNotEmpty() }
        }

    fun selectCategory(c: String?) { category = c; showHome = false; showRadio = false }
    fun goHome() { showHome = true; showRadio = false; query = "" }
    fun openRadio() { showRadio = true; showHome = false; query = "" }

    /** מנגן תחנת רדיו חי */
    fun playStation(st: Station) {
        val c = controller ?: return
        viewModelScope.launch {
            radioError = null
            val url = Radio.resolve(st)
            if (url == null) { radioError = "לא הצלחתי להתחבר ל${st.name}"; return@launch }
            c.shuffleModeEnabled = false
            c.setMediaItem(
                MediaItem.Builder().setMediaId("radio:${st.uuid}").setUri(url)
                    .setMediaMetadata(MediaMetadata.Builder().setTitle(st.name).setArtist("שידור חי · ${st.subtitle}").build())
                    .build()
            )
            c.prepare()
            c.play()
        }
    }

    /** מנגן רשימה מסוימת (שורה במסך הבית), מהשיר שנבחר או בערבוב */
    fun playList(list: List<Song>, start: Song? = null, shuffled: Boolean = false) {
        val c = controller ?: return
        if (list.isEmpty()) return
        c.shuffleModeEnabled = shuffled
        val index = start?.let { s -> list.indexOfFirst { it.id == s.id } }?.takeIf { it >= 0 }
            ?: if (shuffled) list.indices.random() else 0
        c.setMediaItems(list.map { it.toMediaItem() }, index, 0L)
        c.prepare()
        c.play()
    }

    /** מנגן שיר מתוך הרשימה המסוננת הנוכחית; כל הרשימה נכנסת לתור */
    fun play(song: Song) {
        val c = controller ?: return
        val list = filtered
        val index = list.indexOfFirst { it.id == song.id }.coerceAtLeast(0)
        c.setMediaItems(list.map { it.toMediaItem() }, index, 0L)
        c.prepare()
        c.play()
    }

    fun playAll(shuffled: Boolean) {
        val c = controller ?: return
        val list = filtered
        if (list.isEmpty()) return
        c.shuffleModeEnabled = shuffled
        val start = if (shuffled) list.indices.random() else 0
        c.setMediaItems(list.map { it.toMediaItem() }, start, 0L)
        c.prepare()
        c.play()
    }

    fun togglePlay() {
        val c = controller ?: return
        if (c.mediaItemCount == 0) {
            // אחרי הפעלה מחדש של הרכב – ממשיכים מהשיר האחרון
            val last = allSongs.firstOrNull { it.id == library.lastSongId } ?: filtered.firstOrNull() ?: return
            play(last); return
        }
        if (c.isPlaying) c.pause() else { if (c.playbackState == Player.STATE_IDLE) c.prepare(); c.play() }
    }

    fun installUpdate() {
        val u = update ?: return
        val ctx = getApplication<Application>()
        if (!Updater.canInstall(ctx)) {
            // פעם ראשונה בלבד: אנדרואיד מבקש לאשר לאפליקציה להתקין עדכונים
            Updater.openInstallPermission(ctx)
            return
        }
        viewModelScope.launch {
            updateError = null
            updateProgress = 0f
            runCatching {
                val apk = Updater.download(ctx, u) { updateProgress = it }
                Updater.install(ctx, apk)
            }.onFailure { updateError = it.message ?: "שגיאה בהורדה" }
            updateProgress = null
        }
    }

    fun dismissUpdate() { update = null; updateError = null }

    fun next() { controller?.seekToNextMediaItem() }
    fun previous() { controller?.seekToPreviousMediaItem() }
    fun seekTo(ms: Long) { controller?.seekTo(ms) }
    fun toggleShuffle() { controller?.let { it.shuffleModeEnabled = !it.shuffleModeEnabled } }

    override fun onCleared() {
        controller?.release()
        super.onCleared()
    }
}

private fun Song.toMediaItem(): MediaItem = MediaItem.Builder()
    .setMediaId(id)
    .setUri(url)
    .setMediaMetadata(
        MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist.ifBlank { null })
            .setAlbumTitle(category)
            .setIsPlayable(true)
            .setIsBrowsable(false)
            .build()
    )
    .build()
