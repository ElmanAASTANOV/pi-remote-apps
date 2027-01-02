package dev.piremote.bulud.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import dev.piremote.bulud.R
import dev.piremote.bulud.App
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Order
import dev.piremote.bulud.data.t
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FilesScreen(model: UiModel, place: Place) {
    val list = model.listOf(place)
    val settings by model.app.settings.all.collectAsStateWithLifecycle()
    val changes by model.app.changes.collectAsStateWithLifecycle()
    LaunchedEffect(changes, list) { list.refreshIfOld(changes) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(list) {
        // Others change these files too
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(30_000)
                list.refresh()
            }
        }
    }
    BackHandler(list.selected.isNotEmpty()) { list.selected.clear() }

    // These two have an order of their own: the newest first
    val all = remember(list.items, settings.order) { list.items.orEmpty().let { if (place == Place.Recent || place == Place.Trash) it else it.inOrder(settings.order) } }
    val selected = all.filter { it.id in list.selected }
    val isHome = model.isAtTop && place == UiModel.HOME

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            when {
                selected.isNotEmpty() -> SelectionBar(model, list, selected)
                isHome -> HomeBar(model)
                else -> TitleBar(model, titleOf(place)) {
                    if (place == Place.Trash && all.isNotEmpty()) TextButton({ model.sheet = Sheet.EmptyTrash }) { Text(t("Empty trash", "Leeren", "Boşalt")) }
                }
            }
            PullToRefreshBox(list.isRefreshing, { list.refresh(isAsked = true) }, Modifier.fillMaxSize()) {
                LazyVerticalGrid(
                    if (settings.isGrid) GridCells.Adaptive(150.dp) else GridCells.Fixed(1), Modifier.fillMaxSize(), list.scroll,
                    PaddingValues(start = if (settings.isGrid) 12.dp else 0.dp, end = if (settings.isGrid) 12.dp else 0.dp, bottom = 104.dp),
                    verticalArrangement = Arrangement.spacedBy(if (settings.isGrid) 10.dp else 0.dp), horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val whole: androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
                    if (isHome && selected.isEmpty()) item("hero", span = whole) { Hero(model, Modifier.padding(horizontal = if (settings.isGrid) 2.dp else 14.dp)) }
                    if (list.items == null) {
                        item(span = whole) {
                            val problem = list.problem
                            if (problem != null) Message(R.drawable.ic_cloud_off, t("No files right now", "Gerade keine Dateien", "Hazırda fayl yoxdur"), problem, action = t("Try again", "Noch einmal", "Yenidən cəhd et"), onAction = { list.refresh() }) {
                                // At home, a router may have given the device another number
                                TextButton({ model.open(Screen.Account()) }) { Text(t("Change the address", "Adresse ändern", "Ünvanı dəyiş")) }
                            }
                            else Box(Modifier.fillMaxWidth().height(280.dp), Alignment.Center) { CircularProgressIndicator() }
                        }
                    } else if (all.isEmpty()) {
                        item(span = whole) { EmptyList(place) }
                    } else {
                        item(span = whole) {
                            Row(Modifier.fillMaxWidth().padding(start = if (settings.isGrid) 4.dp else 16.dp, end = 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                                if (place == Place.Recent || place == Place.Trash) Text(t(all.size, "1 thing¦{n} things", "1 Ding¦{n} Dinge", "{n} element"), Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                else Box(Modifier.weight(1f)) { OrderButton(settings.order) { order -> model.app.settings.change { it.copy(order = order) } } }
                                IconButton({ model.app.settings.change { it.copy(isGrid = !it.isGrid) } }) {
                                    Glyph(if (settings.isGrid) R.drawable.ic_list else R.drawable.ic_layout_grid, if (settings.isGrid) t("Show as a list", "Als Liste zeigen", "Siyahı kimi göstər") else t("Show as a grid", "Als Raster zeigen", "Şəbəkə kimi göstər"), size = 20.dp)
                                }
                            }
                        }
                        // Files begin in a row of their own
                        val (folders, files) = if (settings.isGrid) all.partition { it.isFolder } else all to emptyList()
                        for ((index, group) in listOf(folders, files).withIndex()) {
                            if (index == 1 && folders.isNotEmpty() && files.isNotEmpty()) item(span = whole) {}
                            items(group, { it.id }) { item ->
                                val isSelected = item.id in list.selected
                                val onSelect = { if (isSelected) list.selected.remove(item.id) else list.selected.add(item.id); Unit }
                                val onOpen = { if (selected.isNotEmpty()) onSelect() else model.openItem(item, all) }
                                val onMore = { model.openActions(item) }.takeIf { selected.isEmpty() }
                                Box(Modifier.animateItem()) {
                                    if (settings.isGrid) ItemCard(item, isSelected, onOpen, onSelect, onMore)
                                    else ItemRow(item, place, isSelected, onOpen, onSelect, onMore)
                                }
                            }
                        }
                    }
                }
            }
        }
        if (place is Place.Folder && list.canEdit && selected.isEmpty()) {
            FloatingActionButton(
                { model.sheet = Sheet.Add(place) },
                Modifier.align(Alignment.BottomEnd).padding(16.dp).then(if (model.isAtTop) Modifier else Modifier.navigationBarsPadding()),
                containerColor = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary, shape = MaterialTheme.shapes.large,
            ) { Glyph(R.drawable.ic_plus, t("Add", "Hinzufügen", "Əlavə et")) }
        }
    }
}

fun titleOf(place: Place) = when (place) {
    is Place.Folder -> place.name
    Place.Recent -> t("Recent", "Zuletzt", "Son dəyişənlər")
    Place.Shared -> t("Shared with me", "Mit mir geteilt", "Mənimlə paylaşılan")
    Place.Starred -> t("Starred", "Mit Stern", "Ulduzlu")
    Place.Trash -> t("Trash", "Papierkorb", "Zibil qutusu")
}

@Composable
private fun EmptyList(place: Place) = when (place) {
    is Place.Folder -> Message(R.drawable.ic_folder, t("Nothing here yet", "Noch nichts hier", "Burada hələ heç nə yoxdur"), t("Press + to upload files, take a photo or make a folder.", "Drücke +, um Dateien hochzuladen, ein Foto zu machen oder einen Ordner anzulegen.", "Fayl yükləmək, foto çəkmək və ya qovluq yaratmaq üçün + düyməsini basın."))
    Place.Recent -> Message(R.drawable.ic_clock, t("Nothing here yet", "Noch nichts hier", "Burada hələ heç nə yoxdur"), t("The files that changed last show up here.", "Hier erscheinen die Dateien, die sich zuletzt geändert haben.", "Son dəyişən fayllar burada görünür."))
    Place.Shared -> Message(R.drawable.ic_users, t("Nobody shared anything with you yet", "Noch hat niemand etwas mit dir geteilt", "Hələ heç kim sizinlə nəsə paylaşmayıb"), t("Files and folders that others share with you show up here.", "Dateien und Ordner, die andere mit dir teilen, erscheinen hier.", "Başqalarının sizinlə paylaşdığı fayl və qovluqlar burada görünür."))
    Place.Starred -> Message(R.drawable.ic_star, t("No stars yet", "Noch keine Sterne", "Hələ ulduz yoxdur"), t("Give a star to the files and folders that you need often.", "Gib Dateien und Ordnern einen Stern, die du oft brauchst.", "Tez-tez lazım olan fayl və qovluqlara ulduz verin."))
    Place.Trash -> Message(R.drawable.ic_trash_2, t("The trash is empty", "Der Papierkorb ist leer", "Zibil qutusu boşdur"), t("What you delete waits here for 30 days.", "Was du löschst, wartet hier 30 Tage.", "Sildikləriniz burada 30 gün gözləyir."))
}

@Composable
fun TitleBar(model: UiModel, title: String, actions: @Composable () -> Unit = {}) =
    Row(Modifier.fillMaxWidth().height(64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!model.isAtTop) IconButton({ model.back() }) { Glyph(R.drawable.ic_arrow_left, t("Back", "Zurück", "Geri")) }
        Text(title, Modifier.weight(1f).padding(start = if (model.isAtTop) 16.dp else 8.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Medium)
        actions()
    }

@Composable
private fun HomeBar(model: UiModel) = Row(
    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
) {
    Row(
        Modifier.weight(1f).height(50.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .clickable { model.open(Screen.Search) }.padding(horizontal = 16.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        val tint = MaterialTheme.colorScheme.onSurfaceVariant
        Glyph(R.drawable.ic_search, size = 20.dp, tint = tint)
        Text(t("Search all files", "Alle Dateien durchsuchen", "Bütün fayllarda axtar"), color = tint)
    }
    IconButton({ model.open(Screen.News) }) {
        val count = model.me?.news ?: 0
        BadgedBox({ if (count > 0) Badge { Text(if (count > 99) "99+" else "$count") } }) {
            Glyph(R.drawable.ic_bell, t("News", "Neuigkeiten", "Yeniliklər"), size = 22.dp)
        }
    }
    val person by model.app.account.person.collectAsStateWithLifecycle()
    Avatar(person?.label.orEmpty(), Modifier.clickable(onClickLabel = t("Settings", "Einstellungen", "Tənzimləmələr")) { model.open(Screen.Settings) }, photoOf = person?.let { it.id to it.photo })
}

/** @param photoOf the id of the person, and when they chose their photo. 0: there is none. */
@Composable
fun Avatar(name: String, modifier: Modifier = Modifier, size: Int = 40, photoOf: Pair<String, Long>? = null) {
    val context = LocalContext.current
    val app = context.applicationContext as App
    Box(Modifier.size(size.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer).then(modifier), Alignment.Center) {
        val initials = name.split(' ').filter(String::isNotEmpty).let { words -> if (words.size > 1) "${words.first().first()}${words.last().first()}" else name.take(2) }
        Text(initials.uppercase(), color = MaterialTheme.colorScheme.onPrimaryContainer, style = if (size > 44) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge)
        val owner by app.account.person.collectAsStateWithLifecycle()
        val person = owner
        if (photoOf != null && photoOf.second > 0 && person != null) {
            val key = "person ${person.serverId} ${photoOf.first} ${photoOf.second}"
            AsyncImage(
                remember(key, person.server) { ImageRequest.Builder(context).data(app.api.url("photo/${photoOf.first}", "v" to photoOf.second).toString()).memoryCacheKey(key).diskCacheKey(key).build() },
                null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop,
            )
        }
    }
}

/** The same greeting as on the first page of Bulud, with the picture that the person chose there */
@Composable
private fun Hero(model: UiModel, modifier: Modifier) {
    val context = LocalContext.current
    val person by model.app.account.person.collectAsStateWithLifecycle()
    val me = model.me
    val back = me?.back
    val isDark = back?.dark ?: isNight()
    val ink = if (isDark) Color.White else Color(0xFF10202E)
    Box(modifier.padding(top = 4.dp, bottom = 10.dp).fillMaxWidth().height(172.dp).clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.primaryContainer)) {
        if (back == null) Image(painterResource(if (isDark) R.drawable.sky_night else R.drawable.sky_day), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else {
            val key = "back ${person?.owner} ${back.made}"
            AsyncImage(
                remember(key, person?.server) { ImageRequest.Builder(context).data(model.app.api.url("back", "v" to back.made).toString()).memoryCacheKey(key).diskCacheKey(key).build() },
                null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = BiasAlignment(back.x / 50f - 1, back.y / 50f - 1),
            )
            // So that the words can be read on any picture
            val veil = if (isDark) Color(0xFF080E16) else Color.White
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(veil.copy(alpha = 0f), veil.copy(alpha = 0.6f)))))
        }
        Column(Modifier.align(Alignment.BottomStart).padding(20.dp), Arrangement.spacedBy(4.dp)) {
            val name = person?.run { name.ifBlank { username } }.orEmpty()
            val hour = java.time.LocalTime.now().hour
            Text(
                when (hour) {
                    in 5..11 -> t("Good morning, $name", "Guten Morgen, $name", "Sabahınız xeyir, $name")
                    in 12..17 -> t("Hello, $name", "Hallo, $name", "Salam, $name")
                    else -> t("Good evening, $name", "Guten Abend, $name", "Axşamınız xeyir, $name")
                },
                color = ink, style = MaterialTheme.typography.headlineMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (me != null) {
                val free = formatSize(minOf(me.most - me.used, me.disk ?: Long.MAX_VALUE).coerceAtLeast(0))
                Text(t("$free free", "$free frei", "$free boşdur"), color = ink, style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

@Composable
private fun OrderButton(order: Order, onChoose: (Order) -> Unit) {
    var isOpen by remember { mutableStateOf(false) }
    fun nameOf(order: Order) = when (order) {
        Order.NAME -> t("Name", "Name", "Ad")
        Order.NEWEST -> t("Newest first", "Neueste zuerst", "Əvvəlcə yenilər")
        Order.LARGEST -> t("Largest first", "Größte zuerst", "Əvvəlcə böyüklər")
    }
    TextButton({ isOpen = true }) {
        Text(nameOf(order), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Glyph(R.drawable.ic_chevron_down, size = 16.dp, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    DropdownMenu(isOpen, { isOpen = false }) {
        for (one in Order.entries) DropdownMenuItem({ Text(nameOf(one)) }, { isOpen = false; onChoose(one) }, trailingIcon = { if (one == order) Glyph(R.drawable.ic_check, size = 18.dp) })
    }
}

@Composable
private fun SelectionBar(model: UiModel, list: ListModel, items: List<Item>) = Row(
    Modifier.fillMaxWidth().height(64.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically,
) {
    fun run(work: () -> Unit) {
        work()
        list.selected.clear()
    }
    IconButton({ list.selected.clear() }) { Glyph(R.drawable.ic_x, t("Choose nothing", "Nichts auswählen", "Seçimi ləğv et")) }
    Text("${items.size}", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.titleLarge)
    if (list.place == Place.Trash) {
        IconButton({ run { model.restore(items) } }) { Glyph(R.drawable.ic_rotate_ccw, t("Restore", "Wiederherstellen", "Bərpa et"), size = 22.dp) }
        IconButton({ run { model.sheet = Sheet.DeleteForever(items) } }) { Glyph(R.drawable.ic_trash_2, t("Delete for good", "Endgültig löschen", "Həmişəlik sil"), size = 22.dp) }
    } else {
        val isStarred = items.all { it.isStarred }
        IconButton({ list.items?.let { all -> list.selected.clear(); list.selected += all.map { it.id } } }) { Glyph(R.drawable.ic_circle_check, t("Choose all", "Alle auswählen", "Hamısını seç"), size = 22.dp) }
        IconButton({ run { model.download(items) } }) { Glyph(R.drawable.ic_download, t("Download", "Herunterladen", "Endir"), size = 22.dp) }
        if (items.all { it.isOwn }) {
            IconButton({ run { model.setStarred(items, !isStarred) } }) { Glyph(R.drawable.ic_star, if (isStarred) t("Remove star", "Stern entfernen", "Ulduzu götür") else t("Add star", "Stern geben", "Ulduz ver"), size = 22.dp) }
            IconButton({ run { model.sheet = Sheet.Move(items) } }) { Glyph(R.drawable.ic_folder_input, t("Move", "Verschieben", "Köçür"), size = 22.dp) }
        }
        // What others gave as it is stays with them
        if (items.all { it.canEdit && !it.isGiven }) IconButton({ run { model.trash(items) } }) { Glyph(R.drawable.ic_trash_2, t("Move to trash", "In den Papierkorb", "Zibil qutusuna at"), size = 22.dp) }
    }
}
