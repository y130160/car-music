package com.carmusic.player

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel

private val Bg = Color(0xFF14121F)
private val Panel = Color(0xFF1E1B2E)
private val PanelHi = Color(0xFF2A2640)
private val Accent = Color(0xFFF5B841)
private val TextMain = Color(0xFFF2F0F7)
private val TextDim = Color(0xFF9C97B3)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
            LaunchedEffect(Unit) {
                if (Build.VERSION.SDK_INT >= 33) perm.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            MaterialTheme(colorScheme = darkColorScheme(primary = Accent, background = Bg, surface = Panel)) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    CarMusicScreen(viewModel())
                }
            }
        }
    }
}

@Composable
fun CarMusicScreen(vm: MusicViewModel) {
    var showSettings by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().background(Bg)) {
        Row(Modifier.weight(1f).fillMaxWidth()) {
            CategoryPanel(vm, onSettings = { showSettings = true })
            SongPanel(vm, Modifier.weight(1f))
        }
        NowPlayingBar(vm)
    }
    if (showSettings) SourcesDialog(vm) { showSettings = false }
    vm.update?.let { u -> UpdateDialog(vm, u) }
}

@Composable
private fun UpdateDialog(vm: MusicViewModel, u: Updater.Update) {
    val busy = vm.updateProgress != null
    AlertDialog(
        onDismissRequest = { if (!busy) vm.dismissUpdate() },
        title = { Text("יש גרסה חדשה") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("גרסה ${u.version} זמינה (מותקנת: ${vm.appVersion}).", fontSize = 17.sp)
                vm.updateProgress?.let { LinearProgressIndicator(progress = { it }, modifier = Modifier.fillMaxWidth()) }
                vm.updateError?.let { Text("⚠ $it", color = Color(0xFFFF8A80)) }
                Text("בפעם הראשונה אנדרואיד יבקש לאשר התקנה מהאפליקציה. מאשרים, חוזרים ולוחצים שוב \"עדכן\".",
                    color = TextDim, fontSize = 13.sp)
            }
        },
        confirmButton = { Button(onClick = { vm.installUpdate() }, enabled = !busy) { Text(if (busy) "מוריד..." else "עדכן עכשיו") } },
        dismissButton = { TextButton(onClick = { vm.dismissUpdate() }, enabled = !busy) { Text("אחר כך") } }
    )
}

@Composable
private fun CategoryPanel(vm: MusicViewModel, onSettings: () -> Unit) {
    Column(
        Modifier.width(230.dp).fillMaxHeight().background(Panel).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text("מוזיקה לרכב", color = Accent, fontSize = 22.sp, fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(start = 6.dp))
        Text("גרסה ${vm.appVersion} ✓", color = TextDim, fontSize = 14.sp,
            modifier = Modifier.padding(bottom = 8.dp, start = 6.dp))
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { CategoryChip("🏠  בית", vm.showHome) { vm.goHome() } }
            item { CategoryChip("📻  שידור חי", vm.showRadio) { vm.openRadio() } }
            item { CategoryChip("הכל (${vm.allSongs.size})", !vm.showHome && !vm.showRadio && vm.category == null) { vm.selectCategory(null) } }
            vm.groupedCategories.forEach { (group, cats) ->
                item {
                    Text(group, color = Accent, fontSize = 14.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(top = 10.dp, start = 6.dp))
                }
                items(cats) { c ->
                    val n = vm.allSongs.count { it.category == c }
                    CategoryChip("$c ($n)", !vm.showHome && !vm.showRadio && vm.category == c) { vm.selectCategory(c) }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            SmallIconButton(Icons.Default.Refresh, "רענון") { vm.refresh() }
            SmallIconButton(Icons.Default.Settings, "מקורות") { onSettings() }
        }
    }
}

@Composable
private fun CategoryChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Text(
        label,
        color = if (selected) Bg else TextMain,
        fontSize = 18.sp,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
        maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (selected) Accent else PanelHi)
            .clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp)
    )
}

@Composable
private fun SongPanel(vm: MusicViewModel, modifier: Modifier) {
    Column(modifier.fillMaxHeight().padding(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = vm.query, onValueChange = { vm.query = it; if (it.isNotEmpty()) { vm.showHome = false; vm.showRadio = false } },
                placeholder = { Text("חיפוש שיר או זמר") },
                leadingIcon = { Icon(Icons.Default.Search, null) },
                trailingIcon = { if (vm.query.isNotEmpty()) IconButton({ vm.query = "" }) { Icon(Icons.Default.Close, "נקה") } },
                singleLine = true, modifier = Modifier.weight(1f),
                textStyle = LocalTextStyle.current.copy(fontSize = 18.sp, color = TextMain)
            )
            if (!vm.showHome && !vm.showRadio) {
                Button(onClick = { vm.playAll(false) }) { Icon(Icons.Default.PlayArrow, null); Text(" נגן הכל", fontSize = 16.sp) }
                Button(onClick = { vm.playAll(true) }) { Icon(Icons.Default.Shuffle, null); Text(" ערבב", fontSize = 16.sp) }
            }
        }
        if (vm.loading) LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 6.dp))
        vm.errors.forEach { Text("⚠ $it", color = Color(0xFFFF8A80), fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp)) }

        vm.radioError?.let { Text("⚠ $it", color = Color(0xFFFF8A80), fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp)) }
        if (vm.showRadio) {
            RadioScreen(vm)
            return@Column
        }
        if (vm.showHome) {
            HomeScreen(vm)
            return@Column
        }
        val list = vm.filtered
        if (list.isEmpty() && !vm.loading) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "לא נמצאו שירים",
                    color = TextDim, fontSize = 18.sp
                )
            }
        } else {
            LazyColumn(Modifier.fillMaxSize().padding(top = 8.dp), state = rememberLazyListState(),
                verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(list, key = { it.id }) { s -> SongRow(s, s.id == vm.currentId, vm.isPlaying) { vm.play(s) } }
            }
        }
    }
}

/** מסך בית בסגנון זינג: ברכה + תאריך עברי, שבת/עונה, ניגנת לאחרונה, הכי מנוגנים, ושורה לכל קטגוריה */
@Composable
private fun HomeScreen(vm: MusicViewModel) {
    val now = remember { System.currentTimeMillis() }
    val next = remember { JewishTime.nextHoliday(now) }
    val seasons = remember { JewishTime.activeSeasons(now) }
    val shabbat = remember { JewishTime.shabbatMode(now) }

    data class Section(val title: String, val subtitle: String?, val songs: List<Song>)
    val sections = buildList {
        when (shabbat) {
            JewishTime.ShabbatMode.SHABBAT -> add(Section("שבת קודש", "שירי שבת", vm.songsIn(listOf("שבת"))))
            JewishTime.ShabbatMode.MOTZASH -> add(Section("מוצאי שבת", "מלווה מלכה", vm.songsIn(listOf("מלווה מלכה"))))
            else -> {}
        }
        seasons.forEach { o -> add(Section("מוזיקה עונתית · ${o.holiday.name}", null, vm.songsIn(o.holiday.categories))) }
        add(Section("ניגנת לאחרונה", null, vm.recentSongs))
        add(Section("הכי מנוגנים אצלך", null, vm.topSongs))
        vm.groupedCategories.forEach { (_, cats) -> cats.forEach { c -> add(Section(c, null, vm.songsIn(listOf(c)))) } }
    }.filter { it.songs.isNotEmpty() }

    LazyColumn(Modifier.fillMaxSize().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item {
            Column {
                Text(JewishTime.greeting(now), color = TextMain, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                Text(JewishTime.hebrewDate(now), color = TextDim, fontSize = 16.sp)
                next?.let { (h, d) ->
                    Text(
                        "החג הבא: ${h.name} · " + when (d) { 0 -> "היום"; 1 -> "מחר"; 2 -> "בעוד יומיים"; else -> "בעוד $d ימים" },
                        color = Accent, fontSize = 15.sp, modifier = Modifier.padding(top = 2.dp)
                    )
                }
            }
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("שידור חי", color = TextMain, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(Radio.stations, key = { it.uuid }) { st ->
                        StationCard(st, vm.currentId == "radio:${st.uuid}") { vm.playStation(st) }
                    }
                }
            }
        }
        if (sections.isEmpty()) item {
            Text(
                "אין עדיין שירים. מעלים בדף הניהול: car-music.32218gk.workers.dev/admin",
                color = TextDim, fontSize = 18.sp
            )
        }
        items(sections, key = { it.title }) { sec ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(sec.title, color = TextMain, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        Text((sec.subtitle?.let { "$it · " } ?: "") + "${sec.songs.size} שירים", color = TextDim, fontSize = 13.sp)
                    }
                    TextButton(onClick = { vm.playList(sec.songs, shuffled = true) }) {
                        Icon(Icons.Default.Shuffle, null, tint = Accent); Text(" ערבב", color = Accent)
                    }
                    TextButton(onClick = { vm.playList(sec.songs) }) {
                        Icon(Icons.Default.PlayArrow, null, tint = Accent); Text(" נגן", color = Accent)
                    }
                }
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(sec.songs.take(30), key = { it.id }) { s ->
                        SongCard(s, s.id == vm.currentId) { vm.playList(sec.songs, start = s) }
                    }
                }
            }
        }
    }
}

@Composable
private fun RadioScreen(vm: MusicViewModel) {
    LazyColumn(Modifier.fillMaxSize().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Text("שידור חי", color = TextMain, fontSize = 26.sp, fontWeight = FontWeight.Bold)
            Text("תחנות מוזיקה יהודית נבחרות", color = TextDim, fontSize = 15.sp)
        }
        items(Radio.stations, key = { it.uuid }) { st ->
            val on = vm.currentId == "radio:${st.uuid}"
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (on) Accent.copy(alpha = 0.25f) else PanelHi)
                    .clickable { vm.playStation(st) }.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(if (on && vm.isPlaying) Icons.Default.GraphicEq else Icons.Default.Radio, null, tint = Accent, modifier = Modifier.size(34.dp))
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(st.name, color = if (on) Accent else TextMain, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Text(st.subtitle, color = TextDim, fontSize = 15.sp)
                }
                Icon(Icons.Default.PlayArrow, null, tint = TextMain, modifier = Modifier.size(32.dp))
            }
        }
    }
}

@Composable
private fun StationCard(st: Station, on: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.width(170.dp).clip(RoundedCornerShape(14.dp))
            .background(if (on) Accent.copy(alpha = 0.25f) else PanelHi)
            .clickable(onClick = onClick).padding(12.dp)
    ) {
        Box(
            Modifier.fillMaxWidth().height(70.dp).clip(RoundedCornerShape(10.dp)).background(Panel),
            contentAlignment = Alignment.Center
        ) { Icon(Icons.Default.Radio, null, tint = Accent, modifier = Modifier.size(34.dp)) }
        Spacer(Modifier.height(8.dp))
        Text(st.name, color = if (on) Accent else TextMain, fontSize = 16.sp, fontWeight = FontWeight.Bold,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(st.subtitle, color = TextDim, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun SongCard(s: Song, isCurrent: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.width(170.dp).clip(RoundedCornerShape(14.dp))
            .background(if (isCurrent) Accent.copy(alpha = 0.25f) else PanelHi)
            .clickable(onClick = onClick).padding(12.dp)
    ) {
        Box(
            Modifier.fillMaxWidth().height(70.dp).clip(RoundedCornerShape(10.dp)).background(Panel),
            contentAlignment = Alignment.Center
        ) { Icon(Icons.Default.MusicNote, null, tint = Accent, modifier = Modifier.size(34.dp)) }
        Spacer(Modifier.height(8.dp))
        Text(s.title, color = if (isCurrent) Accent else TextMain, fontSize = 16.sp, fontWeight = FontWeight.Bold,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(s.artist.ifBlank { s.category }, color = TextDim, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun SongRow(s: Song, isCurrent: Boolean, playing: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
            .background(if (isCurrent) PanelHi else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            if (isCurrent && playing) Icons.Default.GraphicEq else Icons.Default.MusicNote, null,
            tint = if (isCurrent) Accent else TextDim, modifier = Modifier.size(26.dp)
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(s.title, color = if (isCurrent) Accent else TextMain, fontSize = 19.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (s.artist.isNotBlank()) Text(s.artist, color = TextDim, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(s.category, color = TextDim, fontSize = 13.sp)
    }
}

@Composable
private fun NowPlayingBar(vm: MusicViewModel) {
    val song = vm.current
    Column(Modifier.fillMaxWidth().background(Panel).padding(horizontal = 16.dp, vertical = 8.dp)) {
        if (vm.duration > 0) {
            Slider(
                value = vm.position.toFloat().coerceIn(0f, vm.duration.toFloat()),
                onValueChange = { vm.seekTo(it.toLong()) },
                valueRange = 0f..vm.duration.toFloat(),
                modifier = Modifier.fillMaxWidth().height(24.dp)
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(song?.title ?: vm.nowTitle ?: "לא מתנגן כרגע", color = TextMain, fontSize = 20.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOfNotNull((song?.artist ?: vm.nowArtist)?.ifBlank { null }, if (vm.duration > 0) "${fmt(vm.position)} / ${fmt(vm.duration)}" else null)
                    .joinToString("  ·  "), color = TextDim, fontSize = 15.sp, maxLines = 1)
            }
            BigButton(Icons.Default.Shuffle, "ערבוב", tint = if (vm.shuffle) Accent else TextDim) { vm.toggleShuffle() }
            // ב-RTL "הקודם" מימין ו"הבא" משמאל
            BigButton(Icons.Default.SkipNext, "הקודם") { vm.previous() }
            BigButton(if (vm.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow, "נגן/עצור", big = true) { vm.togglePlay() }
            BigButton(Icons.Default.SkipPrevious, "הבא") { vm.next() }
        }
    }
}

@Composable
private fun BigButton(icon: ImageVector, desc: String, big: Boolean = false, tint: Color = TextMain, onClick: () -> Unit) {
    val size = if (big) 72.dp else 58.dp
    Box(
        Modifier.padding(horizontal = 6.dp).size(size).clip(RoundedCornerShape(50))
            .background(if (big) Accent else PanelHi).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) { Icon(icon, desc, tint = if (big) Bg else tint, modifier = Modifier.size(size * 0.55f)) }
}

@Composable
private fun SmallIconButton(icon: ImageVector, desc: String, onClick: () -> Unit) {
    Box(
        Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).background(PanelHi).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) { Icon(icon, desc, tint = TextMain) }
}

@Composable
private fun SourcesDialog(vm: MusicViewModel, onClose: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton(onClose) { Text("סגור") } },
        title = { Text("מקורות שירים") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("כל חשבון דרייב או Cloudflare = קישור מרכזי אחד.  (גרסה ${vm.appVersion})", color = TextDim, fontSize = 14.sp)
                Library.builtIn.forEach { s ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(s.name + "  ·  קבוע", color = TextMain, fontWeight = FontWeight.Bold)
                            Text(s.url, color = TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Icon(Icons.Default.Lock, "קבוע", tint = TextDim)
                    }
                }
                vm.sources.forEach { s ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(s.name, color = TextMain, fontWeight = FontWeight.Bold)
                            Text(s.url, color = TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton({ vm.removeSource(s) }) { Icon(Icons.Default.Delete, "מחק", tint = Color(0xFFFF8A80)) }
                    }
                }
                HorizontalDivider()
                OutlinedTextField(name, { name = it }, label = { Text("שם (למשל: דרייב 1)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(url, { url = it }, label = { Text("קישור מרכזי (https://...)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(
                    onClick = { vm.addSource(name, url); name = ""; url = "" },
                    enabled = url.trim().startsWith("http"),
                    modifier = Modifier.fillMaxWidth()
                ) { Icon(Icons.Default.Add, null); Text(" הוסף מקור") }
            }
        }
    )
}

private fun fmt(ms: Long): String {
    val s = ms / 1000
    return "%d:%02d".format(s / 60, s % 60)
}
