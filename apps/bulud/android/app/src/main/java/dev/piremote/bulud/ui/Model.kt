package dev.piremote.bulud.ui

import android.app.Application
import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import android.net.Uri
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.piremote.bulud.App
import dev.piremote.bulud.data.Act
import dev.piremote.bulud.data.Acts
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Me
import dev.piremote.bulud.data.Order
import dev.piremote.bulud.data.t
import dev.piremote.bulud.sync.Transfers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

enum class Tab { FILES, SHARED, STARRED, SYNC }

/** A list of files on the server */
sealed interface Place {
    data class Folder(val id: String?, val name: String, val canEdit: Boolean = true) : Place
    data object Shared : Place
    data object Starred : Place
    data object Recent : Place
    data object Trash : Place
}

sealed interface Screen {
    data class Files(val place: Place) : Screen
    data object Sync : Screen
    data object Search : Screen
    data object News : Screen
    data object Settings : Screen
    /** The address of Bulud, and who signs in. [server] comes from a link. */
    data class Account(val server: String? = null) : Screen
    /** @param versionId an earlier version, by itself */
    data class Viewer(val items: List<Item>, val index: Int, val versionId: String? = null) : Screen
    /** A page of Bulud */
    data class Web(val path: String, val title: String) : Screen
    /** A file as the page of Bulud shows and changes it */
    data class FileWindow(val item: Item, val edits: Boolean = false) : Screen
}

/** What lies on top of the screen */
sealed interface Sheet {
    data class Actions(val item: Item) : Sheet
    data class Share(val item: Item) : Sheet
    data class Versions(val item: Item) : Sheet
    data class Rename(val item: Item) : Sheet
    data class Move(val items: List<Item>) : Sheet
    data class Copy(val items: List<Item>) : Sheet
    data class NewFolder(val parentId: String?) : Sheet
    data class Add(val folder: Place.Folder) : Sheet
    data class DeleteForever(val items: List<Item>) : Sheet
    data object EmptyTrash : Sheet
    /** Files of the same name are there already */
    data class SameNames(val picks: List<Transfers.Pick>, val folderId: String?, val found: Map<String, String>) : Sheet
}

/** "Photo 2" comes before "Photo 10", and "ə" where it belongs */
private val names by lazy { (Collator.getInstance() as RuleBasedCollator).apply { numericCollation = true } }
fun List<Item>.inOrder(order: Order): List<Item> {
    val byName = Comparator<Item> { a, b -> names.compare(a.name, b.name) }
    val rest = when (order) {
        Order.NAME -> byName
        Order.NEWEST -> compareByDescending<Item> { it.changedAt }.then(byName)
        Order.LARGEST -> compareByDescending<Item> { it.size }.then(byName)
    }
    return sortedWith(compareBy<Item> { !it.isFolder }.then(rest))
}

/** One list, with its place on the screen */
class ListModel(private val app: App, val place: Place, private val model: UiModel) {
    var items by mutableStateOf<List<Item>?>(null)
    /** Whoever shares a folder may have changed this meanwhile */
    var canEdit by mutableStateOf((place as? Place.Folder)?.canEdit == true)
    var problem by mutableStateOf<String?>(null)
    var isRefreshing by mutableStateOf(false)
    val selected = mutableStateListOf<String>()
    val scroll = LazyGridState()
    private var job: Job? = null
    private var version = -1

    private suspend fun load(): List<Item> = when (place) {
        is Place.Folder -> app.files.folder(place.id).also { canEdit = it.canEdit }.items
        Place.Shared -> app.files.shared()
        Place.Starred -> app.files.starred()
        Place.Recent -> app.files.all(app.account.person.value?.owner.orEmpty(), isFresh = true).filter { !it.isFolder }.sortedByDescending { it.changedAt }.take(100)
        Place.Trash -> app.files.trashed()
    }

    fun refresh(isAsked: Boolean = false) {
        job?.cancel()
        if (isAsked) isRefreshing = true
        version = app.changes.value
        job = model.viewModelScope.launch {
            try {
                val found = load()
                items = found
                problem = null
                selected.retainAll(found.mapTo(HashSet()) { it.id })
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                problem = explain(error)
                if (isAsked && items != null) model.tell(problem!!)
            } finally {
                isRefreshing = false
            }
        }
    }

    fun refreshIfOld(version: Int) {
        if (version != this.version) refresh()
    }
}

class UiModel(application: Application) : AndroidViewModel(application) {
    val app = application as App
    var tab by mutableStateOf(Tab.FILES)
        private set
    private val stack = mutableStateListOf<Screen>()
    var sheet by mutableStateOf<Sheet?>(null)
    val snackbar = SnackbarHostState()
    /** Who is signed in, with the room they have and how much is new */
    var me by mutableStateOf<Me?>(null)
    var news by mutableStateOf<List<Act>?>(null)
    /** Files that another app gave us, until somebody chose a folder */
    var given by mutableStateOf<List<Uri>>(emptyList())
    /** The address in a link "Open in the app", until somebody is signed in */
    var offered by mutableStateOf<String?>(null)
    private val lists = HashMap<Place, ListModel>()

    val screen: Screen
        get() = stack.lastOrNull() ?: when (tab) {
            Tab.FILES -> Screen.Files(HOME)
            Tab.SHARED -> Screen.Files(Place.Shared)
            Tab.STARRED -> Screen.Files(Place.Starred)
            Tab.SYNC -> Screen.Sync
        }
    val canGoBack get() = stack.isNotEmpty() || tab != Tab.FILES
    val isAtTop get() = stack.isEmpty()
    val depth get() = stack.size

    fun listOf(place: Place) = lists.getOrPut(place) { ListModel(app, place, this) }

    fun open(screen: Screen) {
        stack += screen
    }

    fun back() {
        if (stack.isEmpty()) tab = Tab.FILES
        else (stack.removeAt(stack.lastIndex) as? Screen.Files)?.let { lists -= it.place }
    }

    fun choose(tab: Tab) {
        stack.clear()
        this.tab = tab
    }

    /** For another person */
    fun reset() {
        stack.clear()
        lists.clear()
        tab = Tab.FILES
        sheet = null
        me = null
        news = null
    }

    /** Opens a folder, or shows a file the best way there is */
    fun openItem(item: Item, others: List<Item> = listOf(item)) {
        when {
            item.trashedAt != null -> sheet = Sheet.Actions(item)
            item.isFolder -> open(Screen.Files(Place.Folder(item.id, item.name, item.canEdit)))
            item.isForViewer -> {
                val shown = others.filter(Item::isForViewer)
                open(Screen.Viewer(shown, shown.indexOfFirst { it.id == item.id }.coerceAtLeast(0)))
            }
            item.isForPage -> open(Screen.FileWindow(item))
            else -> sheet = Sheet.Actions(item)
        }
    }

    fun openById(id: String) = work { openItem(app.files.find(id)) }

    /** What one may do with something of somebody else, only Bulud knows */
    fun openActions(item: Item) {
        sheet = Sheet.Actions(item)
        if (!item.isOwn && !item.isGiven) viewModelScope.launch {
            runCatching { app.files.find(item.id) }.onSuccess { if ((sheet as? Sheet.Actions)?.item?.id == item.id) sheet = Sheet.Actions(it.copy(isGiven = item.isGiven)) }
        }
    }

    fun tell(text: String, action: String? = null, onAction: () -> Unit = {}) {
        viewModelScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar(text, action, duration = SnackbarDuration.Short)
            if (result == SnackbarResult.ActionPerformed) onAction()
        }
    }

    /** Goes on when the screen closes, and says what went wrong */
    fun work(done: String? = null, action: suspend () -> Unit) {
        app.scope.launch {
            try {
                action()
                done?.let { tell(it) }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                tell(explain(error))
            }
        }
    }

    /** Lists and the folder on the phone follow, also if only a part of it worked */
    private fun change(items: List<Item>, done: (() -> Unit)? = null, action: suspend (List<String>) -> Unit) = work {
        try {
            action(items.map { it.id })
            done?.invoke()
        } finally {
            app.onDone()
        }
    }

    fun setStarred(items: List<Item>, isStarred: Boolean) = change(items.filter { it.isOwn }) { app.files.star(it, isStarred) }

    fun trash(items: List<Item>) = change(items, {
        val text = if (items.size == 1) items[0].name.let { t("“$it” is in the trash", "„$it“ ist im Papierkorb", "“$it” zibil qutusundadır") } else t(items.size, "{n} things are in the trash", "{n} Dinge sind im Papierkorb", "{n} element zibil qutusundadır")
        if (items.all { it.isOwn }) tell(text, t("Undo", "Rückgängig", "Geri al")) { restore(items) } else tell(text)
    }) { app.files.trash(it) }

    fun restore(items: List<Item>) = change(items, { tell(t(items.size, "It is back¦{n} things are back", "Ist wieder da¦{n} Dinge sind wieder da", "Qaytarıldı¦{n} element qaytarıldı")) }) { app.files.restore(it) }
    fun deleteForever(items: List<Item>) = change(items) { app.files.deleteForever(it) }
    fun emptyTrash() = change(emptyList()) { app.files.emptyTrash() }
    fun rename(item: Item, name: String) = change(listOf(item)) { app.files.rename(item.id, name) }
    fun leave(item: Item) = change(listOf(item)) { app.files.dropShared(item.id) }

    fun createFolder(name: String, parentId: String?, onCreate: () -> Unit = {}) = change(emptyList(), onCreate) { app.files.createFolder(name, parentId) }

    fun move(items: List<Item>, folderId: String?, folderName: String) =
        change(items, { tell(t("Moved to “$folderName”", "Nach „$folderName“ verschoben", "“$folderName” qovluğuna köçürüldü")) }) { app.files.move(it, folderId) }

    fun copy(items: List<Item>, folderId: String?, folderName: String) =
        change(items, { tell(t("Copied to “$folderName”", "Nach „$folderName“ kopiert", "“$folderName” qovluğuna kopyalandı")) }) { app.files.copy(it, folderId) }

    fun download(items: List<Item>) {
        app.transfers.download(items)
        tell(
            if (items.size == 1) items[0].name.let { t("Saving “$it” to Downloads", "„$it“ kommt in Downloads", "“$it” Endirmələr qovluğuna saxlanılır") }
            else t(items.size, "Saving {n} things to Downloads", "{n} Dinge kommen in Downloads", "{n} element Endirmələr qovluğuna saxlanılır"),
        )
    }

    /** Asks first if a file of the same name is there */
    fun upload(uris: List<Uri>, folderId: String?, isLent: Boolean = false) = work {
        val picks = uris.map { app.transfers.look(it, isLent) }
        // To Bulud, "a.txt" and "A.txt" are the same
        val there = app.files.folder(folderId).items.filter { !it.isFolder }.associateBy { it.name.lowercase() }
        val found = picks.mapNotNull { pick -> there[pick.name.lowercase()]?.let { pick.name to it.id } }.toMap()
        if (found.isEmpty()) send(picks, folderId) else sheet = Sheet.SameNames(picks, folderId, found)
    }

    fun send(picks: List<Transfers.Pick>, folderId: String?, replaced: Map<String, String> = emptyMap()) {
        if (picks.isEmpty()) return
        picks.forEach { app.transfers.upload(it, folderId, replaced[it.name]) }
        val text = if (picks.size == 1) picks[0].name.let { t("Uploading “$it”", "Lädt „$it“ hoch", "“$it” yüklənir") } else t(picks.size, "Uploading {n} files", "Lädt {n} Dateien hoch", "{n} fayl yüklənir")
        tell(text, t("Show", "Zeigen", "Göstər")) { choose(Tab.SYNC) }
    }

    suspend fun loadMe() {
        runCatching { app.api.get<Me>("me") }.onSuccess {
            me = it
            app.account.update(it)
        }
    }

    suspend fun loadNews() {
        runCatching { app.api.get<Acts>("activity", "others" to 1).acts }.onSuccess { news = it }.onFailure { if (news == null) news = emptyList() }
    }

    companion object {
        val HOME get() = Place.Folder(null, t("My files", "Meine Dateien", "Fayllarım"))
    }
}
