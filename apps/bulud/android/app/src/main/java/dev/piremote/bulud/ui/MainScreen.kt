package dev.piremote.bulud.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Transfer
import dev.piremote.bulud.data.t
import kotlinx.coroutines.delay

@Composable
fun MainScreen(model: UiModel, isDark: Boolean, canLock: Boolean) {
    val app = model.app
    val screen = model.screen
    val settings by app.settings.all.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val changes by app.changes.collectAsStateWithLifecycle()
    // Changes of the app come here at once, and those of others each minute
    LaunchedEffect(changes) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                model.loadMe()
                delay(60_000)
            }
        }
    }
    LaunchedEffect(Unit) { app.updates.look() }
    BackHandler(model.canGoBack) { model.back() }
    // Each screen is where it was when somebody comes back to it
    val kept = rememberSaveableStateHolder()
    LaunchedEffect(model.tab, model.depth) {
        for (depth in model.depth + 1..model.depth + 20) kept.removeState("${model.tab} $depth")
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        Box(Modifier.weight(1f)) {
            kept.SaveableStateProvider("${model.tab} ${model.depth}") {
                when (screen) {
                    is Screen.Files -> FilesScreen(model, screen.place)
                    Screen.Sync -> SyncScreen(model)
                    Screen.Search -> SearchScreen(model)
                    Screen.News -> NewsScreen(model)
                    is Screen.Account -> AccountScreen(model, screen)
                    Screen.Settings -> SettingsScreen(model, canLock)
                    is Screen.Viewer -> ViewerScreen(model, screen)
                    is Screen.Web -> WebScreen(model, screen, isDark)
                    is Screen.FileWindow -> FileWindowScreen(model, screen, isDark)
                }
            }
            SnackbarHost(model.snackbar, Modifier.align(Alignment.BottomCenter).then(if (model.isAtTop) Modifier else Modifier.navigationBarsPadding()))
        }
        if (model.isAtTop) Tabs(model)
    }
    Sheets(model)
    when {
        model.given.isNotEmpty() -> {
            val uris = model.given
            FolderPicker(model, t(uris.size, "Save the file to¦Save {n} files to", "Datei speichern in¦{n} Dateien speichern in", "Faylı saxla¦{n} faylı saxla"), t("Save here", "Hier speichern", "Burada saxla"), emptySet(), { model.given = emptyList() }) { id, _ ->
                model.upload(uris, id, isLent = true)
            }
        }
        !settings.isIntroduced -> Introduction(model)
    }
}

@Composable
private fun Tabs(model: UiModel) {
    val transfers by model.app.transfers.all.collectAsStateWithLifecycle()
    val state by model.app.engine.state.collectAsStateWithLifecycle()
    val waiting = transfers.count { it.state == Transfer.State.WAITING || it.state == Transfer.State.RUNNING }
    NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
        for ((tab, icon, name) in tabs()) {
            NavigationBarItem(model.tab == tab, { model.choose(tab) }, {
                BadgedBox({
                    if (tab == Tab.SYNC && waiting > 0) Badge { Text("$waiting") }
                    else if (tab == Tab.SYNC && (state.question != null || state.problem != null)) Badge()
                }) { Glyph(icon, size = 22.dp) }
            }, label = { Text(name) })
        }
    }
}

private fun tabs() = listOf(
    Triple(Tab.FILES, R.drawable.ic_folder, t("Files", "Dateien", "Fayllar")),
    Triple(Tab.SHARED, R.drawable.ic_users, t("Shared", "Geteilt", "Paylaşılan")),
    Triple(Tab.STARRED, R.drawable.ic_star, t("Starred", "Mit Stern", "Ulduzlu")),
    Triple(Tab.SYNC, R.drawable.ic_refresh_cw, t("Sync", "Sync", "Sinxron")),
)

/** Once, after the first sign-in */
@Composable
private fun Introduction(model: UiModel) {
    val app = model.app
    val switch = rememberSyncSwitch(app)
    var savesPhotos by remember { mutableStateOf(true) }
    val close = { app.settings.change { it.copy(isIntroduced = true) } }
    BottomSheet(close) {
        Column(Modifier.padding(horizontal = 24.dp), Arrangement.spacedBy(8.dp)) {
            Glyph(R.drawable.ic_smartphone, size = 40.dp, tint = MaterialTheme.colorScheme.primary)
            Text(t("Keep your files on this phone?", "Deine Dateien auf diesem Handy?", "Fayllarınız bu telefonda da olsun?"), style = MaterialTheme.typography.headlineSmall)
            Text(
                t("New files from Bulud come to the folder “Bulud” by themselves, and what you put there goes to Bulud. Android asks for access to your files first.", "Neue Dateien aus Bulud kommen von selbst in den Ordner „Bulud“, und was du dort hineinlegst, geht zu Bulud. Android fragt zuerst nach dem Zugriff auf deine Dateien.", "Bulud-dakı yeni fayllar özü “Bulud” qovluğuna gəlir, oraya qoyduqlarınız isə Bulud-a gedir. Android əvvəlcə fayllarınıza giriş icazəsi istəyir."),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // From another server, or from before the app was installed again
        val hasFiles = remember { app.engine.root.list()?.any { !it.startsWith('.') } == true }
        if (hasFiles) Text(
            t("The folder “Bulud” on this phone has files already. They go to Bulud too. Empty the folder first if you don't want that.", "Im Ordner „Bulud“ auf diesem Handy sind schon Dateien. Auch sie gehen zu Bulud. Leere den Ordner zuerst, wenn du das nicht willst.", "Bu telefondakı “Bulud” qovluğunda artıq fayllar var. Onlar da Bulud-a gedəcək. İstəmirsinizsə, əvvəlcə qovluğu boşaldın."),
            Modifier.padding(horizontal = 24.dp, vertical = 8.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
        )
        SwitchRow(R.drawable.ic_camera, t("Back up photos too", "Auch Fotos sichern", "Fotoları da saxla"), t("To “My files” in Bulud", "Nach „Meine Dateien“ in Bulud", "Bulud-da “Fayllarım” bölməsinə"), savesPhotos) { savesPhotos = it }
        Button({
            switch { it.copy(syncs = true, savesPhotos = savesPhotos, isIntroduced = true) }
        }, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).height(50.dp)) { Text(t("Turn on sync", "Sync einschalten", "Sinxronlaşdırmanı aç")) }
        TextButton(close, Modifier.fillMaxWidth().padding(horizontal = 24.dp)) { Text(t("Not now", "Nicht jetzt", "İndi yox")) }
    }
}

@Composable
fun LockScreen(onUnlock: () -> Unit) = Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerLow), Alignment.Center) {
    Message(R.drawable.ic_lock, t("Bulud is locked", "Bulud ist gesperrt", "Bulud kilidlidir"), t("Only you can open it.", "Nur du kannst es öffnen.", "Onu yalnız siz aça bilərsiniz."), action = t("Unlock", "Entsperren", "Kilidi aç"), onAction = onUnlock)
}
