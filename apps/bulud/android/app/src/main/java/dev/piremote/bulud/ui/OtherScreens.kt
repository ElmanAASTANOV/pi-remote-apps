package dev.piremote.bulud.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piremote.bulud.R
import dev.piremote.bulud.BuildConfig
import dev.piremote.bulud.data.Address
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.t
import dev.piremote.bulud.sync.Work
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

private fun types() = listOf(
    t("Folders", "Ordner", "Qovluqlar") to Kind.FOLDER, t("Pictures", "Bilder", "Şəkillər") to Kind.IMAGE, t("Films", "Filme", "Videolar") to Kind.VIDEO, "PDF" to Kind.PDF,
    t("Documents", "Dokumente", "Sənədlər") to Kind.DOCUMENT, t("Tables", "Tabellen", "Cədvəllər") to Kind.SHEET, t("Slides", "Folien", "Təqdimatlar") to Kind.SLIDES,
    t("Sound", "Ton", "Səs") to Kind.AUDIO, t("Archives", "Archive", "Arxivlər") to Kind.ARCHIVE,
)
private fun days() = listOf(t("Last 7 days", "Letzte 7 Tage", "Son 7 gün") to 7L, t("Last 30 days", "Letzte 30 Tage", "Son 30 gün") to 30L, t("This year", "Dieses Jahr", "Bu il") to null)

@Composable
fun SearchScreen(model: UiModel) {
    var text by rememberSaveable { mutableStateOf("") }
    var type by rememberSaveable { mutableStateOf<String?>(null) }
    var time by rememberSaveable { mutableStateOf<String?>(null) }
    var found by remember { mutableStateOf<List<Item>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val changes by model.app.changes.collectAsStateWithLifecycle()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (found == null) focus.requestFocus() }
    LaunchedEffect(text, type, time, changes) {
        problem = null
        if (text.isBlank() && type == null && time == null) {
            found = null
            return@LaunchedEffect
        }
        delay(250) // until somebody stops typing
        val since = days().find { it.first == time }?.let { (_, days) ->
            val day = if (days == null) LocalDate.now().withDayOfYear(1) else LocalDate.now().minusDays(days)
            day.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        } ?: 0
        val kind = types().find { it.first == type }?.second
        val words = text.trim()
        runCatching {
            val files = model.app.files
            val hits = if (words.isEmpty()) emptyList() else files.search(words)
            // Bulud gives at most 200, which may all be of another type. With a filter, the phone looks through all by itself.
            val own = if (type == null && time == null) emptyList()
            else files.all(model.app.account.person.value?.owner.orEmpty(), isFresh = true).filter { it.name.contains(words, ignoreCase = true) }
            (hits + own).distinctBy { it.id }.filter { (kind == null || it.kind == kind) && (since == 0L || (!it.isFolder && it.changedAt >= since)) }
                .let { all -> if (words.isEmpty()) all.sortedByDescending { it.changedAt } else all }.take(500)
        }
            .onSuccess { found = it }
            .onFailure { if (it !is kotlinx.coroutines.CancellationException) problem = explain(it) }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton({ model.back() }) { Glyph(R.drawable.ic_arrow_left, t("Back", "Zurück", "Geri")) }
            TextField(
                text, { text = it }, Modifier.weight(1f).padding(end = 8.dp).focusRequester(focus), placeholder = { Text(t("Search all files", "Alle Dateien durchsuchen", "Bütün fayllarda axtar")) }, singleLine = true, shape = CircleShape,
                trailingIcon = { if (text.isNotEmpty()) IconButton({ text = "" }) { Glyph(R.drawable.ic_x, t("Clear", "Leeren", "Təmizlə"), size = 20.dp) } },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
            )
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp)) {
            for ((name, kind) in types()) FilterChip(type == name, { type = if (type == name) null else name }, { Text(name) }, leadingIcon = { Glyph(kind.icon, size = 16.dp, tint = kind.color) })
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp)) {
            for ((name, _) in days()) FilterChip(time == name, { time = if (time == name) null else name }, { Text(name) })
        }
        val items = found
        when {
            problem != null -> Message(R.drawable.ic_cloud_off, t("Search does not work right now", "Die Suche geht gerade nicht", "Axtarış hazırda işləmir"), problem!!)
            items == null -> Message(R.drawable.ic_search, t("Find anything", "Finde alles", "Hər şeyi tapın"), t("By name, by type, or by the day it changed.", "Nach Name, nach Art oder nach dem Tag der Änderung.", "Ada, növə və ya dəyişdiyi günə görə."))
            items.isEmpty() -> Message(R.drawable.ic_search, t("Nothing found", "Nichts gefunden", "Heç nə tapılmadı"), t("Try a shorter word.", "Versuche ein kürzeres Wort.", "Daha qısa söz yoxlayın."))
            else -> LazyColumn(contentPadding = PaddingValues(top = 4.dp, bottom = 48.dp)) {
                items(items, { it.id }) { item -> ItemRow(item, null, false, { model.openItem(item, items) }, { model.openActions(item) }) { model.openActions(item) } }
            }
        }
    }
}

/** What others did, the newest first */
@Composable
fun NewsScreen(model: UiModel) {
    val context = LocalContext.current
    val person by model.app.account.person.collectAsStateWithLifecycle()
    // What was new when the screen opened stays marked while somebody reads
    val fresh = remember { model.me?.news ?: 0 }
    LaunchedEffect(Unit) {
        model.loadNews()
        if (fresh == 0) return@LaunchedEffect
        delay(1500)
        runCatching { model.app.api.change("POST", "me/looked") }.onSuccess { model.me = model.me?.copy(news = 0) }
    }
    val news = model.news
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TitleBar(model, t("News", "Neuigkeiten", "Yeniliklər")) {
            val title = t("Activity", "Aktivität", "Fəaliyyət")
            TextButton({ model.open(Screen.Web("/activity", title)) }) { Text(t("Show all", "Alles zeigen", "Hamısını göstər")) }
        }
        when {
            news == null -> Waiting()
            news.isEmpty() -> Message(R.drawable.ic_bell, t("Nothing new", "Nichts Neues", "Yenilik yoxdur"), t("When somebody shares a file with you or changes one of yours, you see it here.", "Wenn jemand eine Datei mit dir teilt oder eine von deinen ändert, siehst du es hier.", "Kimsə sizinlə fayl paylaşanda və ya sizin faylı dəyişəndə burada görürsünüz."))
            else -> LazyColumn(contentPadding = PaddingValues(bottom = 48.dp)) {
                itemsIndexed(news) { index, act ->
                    val (title, text) = describe(act, person?.id.orEmpty())
                    val item = act.item
                    Row(
                        Modifier.fillMaxWidth().clickable(item != null) { model.openById("${item!!.id}") }.padding(horizontal = 20.dp, vertical = 12.dp),
                        Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
                    ) {
                        Avatar(act.who?.label ?: "?", size = 44, photoOf = act.who?.let { "${it.id}" to it.photo })
                        Column(Modifier.weight(1f)) {
                            Text(title, fontWeight = if (index >= fresh) FontWeight.Normal else FontWeight.SemiBold)
                            Text("$text · ${formatWhen(context, act.made)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (index < fresh) Box(Modifier.size(9.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                    }
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(model: UiModel, canLock: Boolean) {
    val app = model.app
    val person by app.account.person.collectAsStateWithLifecycle()
    val settings by app.settings.all.collectAsStateWithLifecycle()
    val update by app.updates.state.collectAsStateWithLifecycle()
    var isLeaving by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { model.loadMe() }
    fun page(path: String, title: String): () -> Unit = { model.open(Screen.Web(path, title)) }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
        TitleBar(model, t("Settings", "Einstellungen", "Tənzimləmələr"))
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp)) {
            val profile = t("Profile", "Profil", "Profil")
            Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainer)) {
                Row(
                    Modifier.fillMaxWidth().clickable(onClick = page("/profile", profile)).padding(20.dp),
                    Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
                ) {
                    Avatar(person?.label.orEmpty(), size = 60, photoOf = person?.let { it.id to it.photo })
                    Column(Modifier.weight(1f)) {
                        Text(person?.label.orEmpty(), style = MaterialTheme.typography.titleLarge)
                        Text(t("Name, photo, password", "Name, Foto, Passwort", "Ad, foto, parol"), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Glyph(R.drawable.ic_chevron_right, size = 20.dp)
                }
                ActionRow(R.drawable.ic_server, t("Server and account", "Server und Konto", "Server və hesab"), "${Address.short(person?.server.orEmpty())} · ${person?.username}") { model.open(Screen.Account()) }
            }
            if (update.found != null) UpdateCard(model)
            model.me?.let { me ->
                val title = t("Space", "Speicher", "Yaddaş")
                Card(title) {
                    Column(Modifier.fillMaxWidth().clickable(onClick = page("/space", title)).padding(horizontal = 24.dp, vertical = 8.dp), Arrangement.spacedBy(10.dp)) {
                        val (used, most) = formatSize(me.used) to formatSize(me.most)
                        Text(t("$used of $most used", "$used von $most belegt", "$most yaddaşdan $used istifadə olunub"))
                        val share = (me.used.toFloat() / me.most.coerceAtLeast(1)).coerceIn(0f, 1f)
                        LinearProgressIndicator(
                            { share }, Modifier.fillMaxWidth().height(8.dp).clip(CircleShape),
                            if (share > 0.9f) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.primaryContainer, drawStopIndicator = {},
                        )
                        Text(t("See what takes up room", "Sieh, was Platz braucht", "Nəyin yer tutduğuna baxın"), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
            Card(t("Files", "Dateien", "Fayllar")) {
                ActionRow(R.drawable.ic_clock, titleOf(Place.Recent)) { model.open(Screen.Files(Place.Recent)) }
                ActionRow(R.drawable.ic_trash_2, titleOf(Place.Trash)) { model.open(Screen.Files(Place.Trash)) }
                val title = t("Activity", "Aktivität", "Fəaliyyət")
                ActionRow(R.drawable.ic_activity, title, t("What happened, and when", "Was passiert ist, und wann", "Nə baş verib və nə vaxt"), onClick = page("/activity", title))
            }
            Card(t("This phone", "Dieses Handy", "Bu telefon")) {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp)) {
                    listOf("system" to t("Automatic", "Automatisch", "Avtomatik"), "light" to t("Light", "Hell", "Açıq"), "dark" to t("Dark", "Dunkel", "Tünd")).forEachIndexed { index, (look, name) ->
                        SegmentedButton(settings.look == look, { app.settings.change { it.copy(look = look) } }, SegmentedButtonDefaults.itemShape(index, 3), icon = {}) { Text(name, maxLines = 1, style = MaterialTheme.typography.labelMedium) }
                    }
                }
                SwitchRow(R.drawable.ic_fingerprint_pattern, t("Lock the app", "App sperren", "Tətbiqi kilidlə"), if (canLock) t("Asks for your finger, face or PIN", "Fragt nach Finger, Gesicht oder PIN", "Barmaq izi, üz və ya PIN istəyir") else t("Set a screen lock on the phone first", "Richte zuerst eine Displaysperre ein", "Əvvəlcə telefonda ekran kilidi qoyun"), settings.isLocked, canLock) { isOn -> app.settings.change { it.copy(isLocked = isOn) } }
                SwitchRow(R.drawable.ic_bell, t("Notifications", "Benachrichtigungen", "Bildirişlər"), t("When somebody shares or changes files", "Wenn jemand Dateien teilt oder ändert", "Kimsə fayl paylaşanda və ya dəyişəndə"), settings.notifies) { isOn ->
                    app.settings.change { it.copy(notifies = isOn) }
                    Work.plan(app)
                }
            }
            Card(t("Account", "Konto", "Hesab")) {
                val title = t("Devices", "Geräte", "Cihazlar")
                ActionRow(R.drawable.ic_monitor, title, t("Where you are signed in, and drives on computers", "Wo du angemeldet bist, und Laufwerke auf Computern", "Harada daxil olduğunuz və kompüterlərdəki disklər"), onClick = page("/devices", title))
                ActionRow(R.drawable.ic_log_out, t("Sign out", "Abmelden", "Çıxış"), isDangerous = true) { isLeaving = true }
            }
            Card(t("About the app", "Über die App", "Tətbiq haqqında")) {
                ActionRow(
                    R.drawable.ic_cloud, "Bulud ${BuildConfig.VERSION_NAME}",
                    when {
                        update.isLooking -> t("Looking", "Sucht", "Axtarılır")
                        update.progress != null -> t("Loading ${update.found?.version}", "Lädt ${update.found?.version}", "${update.found?.version} yüklənir") + ", ${((update.progress ?: 0f) * 100).toInt()} %"
                        update.problem != null -> update.problem
                        update.found != null -> t("Version ${update.found?.version} is here. Press to install it", "Version ${update.found?.version} ist da. Drücke, um sie zu installieren", "${update.found?.version} versiyası çıxıb. Quraşdırmaq üçün basın")
                        update.isNewest -> t("This is the newest version", "Das ist die neueste Version", "Ən yeni versiyadır")
                        else -> t("Press to look for a new version", "Drücke, um eine neue Version zu suchen", "Yeni versiya axtarmaq üçün basın")
                    },
                ) { app.scope.launch { if (update.found != null) app.updates.install() else app.updates.look(isAsked = true) } }
            }
        }
    }
    if (isLeaving) Question(
        t("Sign out?", "Abmelden?", "Hesabdan çıxılsın?"), t("Files in the folder “Bulud” stay on this phone, but the sync stops.", "Dateien im Ordner „Bulud“ bleiben auf diesem Handy, aber die Synchronisierung hält an.", "“Bulud” qovluğundakı fayllar bu telefonda qalır, amma sinxronlaşdırma dayanır."),
        t("Sign out", "Abmelden", "Çıxış"), { isLeaving = false },
    ) { model.work { app.signOut() } }
}

/** A new version of this app */
@Composable
fun UpdateCard(model: UiModel, modifier: Modifier = Modifier) {
    val update by model.app.updates.state.collectAsStateWithLifecycle()
    val found = update.found ?: return
    Column(modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.primaryContainer).padding(20.dp), Arrangement.spacedBy(10.dp)) {
        Text(t("Version ${found.version} is here", "Version ${found.version} ist da", "${found.version} versiyası çıxıb"), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
        Text(update.problem ?: formatSize(found.size).let { t("$it, from GitHub. Android asks before it installs it.", "$it, von GitHub. Android fragt, bevor es sie installiert.", "$it, GitHub-dan. Android quraşdırmazdan əvvəl soruşur.") }, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
        val progress = update.progress
        if (progress != null) LinearProgressIndicator({ progress }, Modifier.fillMaxWidth().height(8.dp).clip(CircleShape))
        else Button({ model.app.scope.launch { model.app.updates.install() } }) { Text(t("Update", "Aktualisieren", "Yenilə")) }
    }
}

@Composable
fun Waiting() = Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
