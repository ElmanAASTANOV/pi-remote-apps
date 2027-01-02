package dev.piremote.bulud.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.DocumentsContract
import android.provider.Settings as PhoneSettings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piremote.bulud.App
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Order
import dev.piremote.bulud.data.t
import dev.piremote.bulud.data.Settings
import dev.piremote.bulud.data.Transfer
import dev.piremote.bulud.sync.Direction
import dev.piremote.bulud.sync.SyncState
import dev.piremote.bulud.sync.Work
import dev.piremote.bulud.sync.hasStorageAccess

/** Asks Android for access to the files, and only then changes the settings */
@Composable
fun rememberSyncSwitch(app: App): ((Settings) -> Settings) -> Unit {
    val context = LocalContext.current
    var wanted by remember { mutableStateOf<((Settings) -> Settings)?>(null) }
    fun apply() {
        val change = wanted ?: return
        wanted = null
        if (!hasStorageAccess(context)) return
        app.settings.change(change)
        Work.plan(app)
        Work.syncNow(app)
    }
    val askNews = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { apply() }
    fun askMore() = if (Build.VERSION.SDK_INT >= 33) askNews.launch(Manifest.permission.POST_NOTIFICATIONS) else apply()
    val askPage = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { askMore() }
    val askFiles = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { askMore() }
    return { change ->
        wanted = change
        when {
            hasStorageAccess(context) -> askMore()
            Build.VERSION.SDK_INT >= 30 -> askPage.launch(Intent(PhoneSettings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}")))
            else -> askFiles.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
    }
}

@Composable
fun SyncScreen(model: UiModel) {
    val app = model.app
    val context = LocalContext.current
    val settings by app.settings.all.collectAsStateWithLifecycle()
    val state by app.engine.state.collectAsStateWithLifecycle()
    val transfers by app.transfers.all.collectAsStateWithLifecycle()
    val switch = rememberSyncSwitch(app)
    fun hasLimit() = !context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
    var isLimited by remember { mutableStateOf(hasLimit()) }
    val askBattery = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { isLimited = hasLimit() }
    var isChoosing by remember { mutableStateOf(false) }
    fun change(work: (Settings) -> Settings) {
        app.settings.change(work)
        Work.plan(app)
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TitleBar(model, t("Sync", "Synchronisierung", "Sinxronlaşdırma"))
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { StatusCard(app, settings, state) }
            if (transfers.isNotEmpty()) item { TransfersCard(app, transfers) }
            item {
                Card(t("Files", "Dateien", "Fayllar")) {
                    SwitchRow(R.drawable.ic_refresh_cw, t("Keep my files on this phone", "Meine Dateien auf diesem Handy", "Fayllarım bu telefonda da olsun"), t("In the folder “Bulud”. New files come by themselves.", "Im Ordner „Bulud“. Neue Dateien kommen von selbst.", "“Bulud” qovluğunda. Yeni fayllar özü gəlir."), settings.syncs) { isOn ->
                        if (isOn) switch { it.copy(syncs = true) } else change { it.copy(syncs = false) }
                    }
                    if (settings.syncs) {
                        for ((direction, title, hint) in directions()) {
                            Row(Modifier.fillMaxWidth().clickable { change { it.copy(direction = direction) }; Work.syncNow(app) }.padding(start = 58.dp, end = 24.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                                RadioButton(settings.direction == direction, null, Modifier.padding(10.dp))
                                Column(Modifier.padding(vertical = 6.dp)) {
                                    Text(title)
                                    Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                        ActionRow(R.drawable.ic_folder, t("Choose folders", "Ordner auswählen", "Qovluqları seç"), if (settings.excludedIds.isEmpty()) t("All of them", "Alle", "Hamısı") else t(settings.excludedIds.size, "{n} left out", "{n} ausgelassen", "{n} kənarda qalıb")) { isChoosing = true }
                        ActionRow(R.drawable.ic_external_link, t("Open the folder", "Ordner öffnen", "Qovluğu aç"), t("Phone storage / Bulud", "Telefonspeicher / Bulud", "Telefon yaddaşı / Bulud")) {
                            val uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Bulud")
                            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)) }
                                .onFailure { model.tell(t("Open your file manager and look for “Bulud”.", "Öffne deinen Dateimanager und suche „Bulud“.", "Fayl menecerini açın və “Bulud” qovluğunu tapın.")) }
                        }
                        if (settings.direction.uploads) SwitchRow(R.drawable.ic_trash_2, t("Delete in Bulud too", "Auch in Bulud löschen", "Bulud-da da sil"), t("What you delete in this folder goes to the trash of Bulud", "Was du in diesem Ordner löschst, kommt in Buluds Papierkorb", "Bu qovluqda sildikləriniz Bulud-un zibil qutusuna düşür"), settings.deletesThere) { isOn -> change { it.copy(deletesThere = isOn) } }
                        ActionRow(R.drawable.ic_rotate_ccw, t("Bring back deleted files", "Gelöschte Dateien zurückholen", "Silinmiş faylları qaytar"), t("Everything you deleted only on this phone", "Alles, was du nur auf diesem Handy gelöscht hast", "Yalnız bu telefonda sildiyiniz hər şey")) { app.bringBackDeleted() }
                    }
                }
            }
            item {
                Card(t("Camera", "Kamera", "Kamera")) {
                    SwitchRow(R.drawable.ic_camera, t("Back up photos", "Fotos sichern", "Fotoları saxla"), t("To “My files” in Bulud, soon after you take them. If you edit one there, your gallery gets the new picture.", "Nach „Meine Dateien“ in Bulud, kurz nachdem du sie machst. Änderst du dort eins, bekommt deine Galerie das neue Bild.", "Çəkdikdən az sonra Bulud-da “Fayllarım” bölməsinə gedir. Orada birini dəyişsəniz, qalereyanız yeni şəkli alır."), settings.savesPhotos) { isOn ->
                        if (isOn) switch { it.copy(savesPhotos = true) } else change { it.copy(savesPhotos = false) }
                    }
                    if (settings.savesPhotos) SwitchRow(R.drawable.ic_film, t("Videos too", "Auch Videos", "Videolar da"), null, settings.savesVideos) { isOn -> change { it.copy(savesVideos = isOn) } }
                    if (settings.savesPhotos) ActionRow(R.drawable.ic_rotate_ccw, t("Upload all photos again", "Alle Fotos noch einmal hochladen", "Bütün fotoları yenidən yüklə"), t("Also those you deleted in Bulud. No doubles.", "Auch die in Bulud gelöschten. Nichts doppelt.", "Bulud-da sildikləriniz də. Təkrar olmur.")) {
                        app.backUpAgain()
                        model.tell(t("Looking for photos that are not in Bulud.", "Sucht Fotos, die nicht in Bulud sind.", "Bulud-da olmayan fotolar axtarılır."))
                    }
                }
            }
            item {
                Card(t("When", "Wann", "Nə vaxt")) {
                    Text(t("Look for changes every", "Nach Änderungen suchen alle", "Dəyişiklikləri yoxlama aralığı"), Modifier.padding(start = 24.dp, end = 24.dp, top = 4.dp), style = MaterialTheme.typography.bodyLarge)
                    Row(Modifier.padding(horizontal = 24.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
                        for (minutes in listOf(1, 5, 15, 60)) FilterChip(settings.everyMinutes == minutes, { change { it.copy(everyMinutes = minutes) } }, { Text(if (minutes == 60) t("1 hour", "1 Std.", "1 saat") else t("$minutes min", "$minutes Min.", "$minutes dəq")) })
                    }
                    Text(
                        t("What you do in this app syncs at once. For 1 and 5 minutes, Android shows a small notice all the time. While the phone sleeps, it waits longer.", "Was du in dieser App tust, wird sofort synchronisiert. Bei 1 und 5 Minuten zeigt Android immer einen kleinen Hinweis. Schläft das Handy, dauert es länger.", "Bu tətbiqdə etdikləriniz dərhal sinxronlaşır. 1 və 5 dəqiqə üçün Android daim kiçik bildiriş göstərir. Telefon yatanda daha çox gözləyir."),
                        Modifier.padding(start = 24.dp, end = 24.dp, bottom = 8.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (isLimited) ActionRow(R.drawable.ic_circle_alert, t("Allow sync in the background", "Sync im Hintergrund erlauben", "Arxa fonda sinxronlaşdırmaya icazə ver"), t("Otherwise Android may stop it while the app is closed", "Sonst hält Android sie vielleicht an, wenn die App zu ist", "Yoxsa tətbiq bağlı olanda Android onu dayandıra bilər")) {
                        askBattery.launch(Intent(PhoneSettings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")))
                    }
                    SwitchRow(R.drawable.ic_wifi, t("Only in Wi-Fi", "Nur im WLAN", "Yalnız Wi-Fi-da"), t("Saves your mobile data", "Spart deine mobilen Daten", "Mobil internetinizə qənaət edir"), settings.onlyWifi) { isOn -> change { it.copy(onlyWifi = isOn) } }
                }
            }
        }
    }
    if (isChoosing) FolderChoice(model, settings.excludedIds, { isChoosing = false }) { ids ->
        change { it.copy(excludedIds = ids) }
        Work.syncNow(app)
    }
}

private fun directions() = listOf(
    Triple(Direction.BOTH, t("Both ways", "In beide Richtungen", "Hər iki tərəfə"), t("Changes go from Bulud to the phone and back", "Änderungen gehen von Bulud zum Handy und zurück", "Dəyişikliklər Bulud-dan telefona və geriyə gedir")),
    Triple(Direction.FROM_SERVER, t("Only from Bulud", "Nur von Bulud", "Yalnız Bulud-dan"), t("The phone gets files and sends none", "Das Handy bekommt Dateien und sendet keine", "Telefon fayl alır, amma göndərmir")),
    Triple(Direction.TO_SERVER, t("Only to Bulud", "Nur zu Bulud", "Yalnız Bulud-a"), t("The phone sends files and gets none", "Das Handy sendet Dateien und bekommt keine", "Telefon fayl göndərir, amma almır")),
)

@Composable
fun Card(title: String, content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainer).animateContentSize().padding(vertical = 8.dp),
) {
    Text(title, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
    content()
}

@Composable
private fun StatusCard(app: App, settings: Settings, state: SyncState) {
    val context = LocalContext.current
    val isOn = settings.syncs || settings.savesPhotos
    val question = state.question
    val colors = MaterialTheme.colorScheme
    val (icon, title, text) = when {
        !isOn -> Triple(R.drawable.ic_cloud_off, t("Sync is off", "Synchronisierung ist aus", "Sinxronlaşdırma bağlıdır"), t("Turn it on, and new files from Bulud come to this phone by themselves.", "Schalte sie ein, dann kommen neue Dateien aus Bulud von selbst auf dieses Handy.", "Açsanız, Bulud-dakı yeni fayllar bu telefona özü gələcək."))
        question != null -> Triple(R.drawable.ic_circle_alert, t("Delete so many files?", "So viele Dateien löschen?", "Bu qədər fayl silinsin?"), questionText(question))
        state.isRunning -> Triple(R.drawable.ic_refresh_cw, t("Syncing", "Synchronisiert", "Sinxronlaşdırılır"), state.name ?: t("Looking for changes", "Sucht Änderungen", "Dəyişikliklər axtarılır"))
        state.problem != null -> Triple(R.drawable.ic_circle_alert, t("Sync stopped", "Synchronisierung angehalten", "Sinxronlaşdırma dayanıb"), problemText(state.problem) + if (state.failedCount > 1) " " + t(state.failedCount, "{n} files wait for the next try.", "{n} Dateien warten auf den nächsten Versuch.", "{n} fayl növbəti cəhdi gözləyir.") else "")
        state.lastAt == 0L -> Triple(R.drawable.ic_clock, t("Waiting for the first sync", "Wartet auf die erste Synchronisierung", "İlk sinxronlaşdırma gözlənilir"), if (settings.onlyWifi) t("It starts as soon as the phone is in a Wi-Fi.", "Sie beginnt, sobald das Handy im WLAN ist.", "Telefon Wi-Fi-a qoşulan kimi başlayır.") else t("It starts in a moment.", "Sie beginnt gleich.", "Bir azdan başlayır."))
        else -> Triple(R.drawable.ic_cloud_check, t("Everything is up to date", "Alles ist aktuell", "Hər şey yenidir"), formatWhen(context, state.lastAt).let { t("Last checked: $it", "Zuletzt geprüft: $it", "Son yoxlama: $it") })
    }
    val isTrouble = question != null || (state.problem != null && !state.isRunning)
    Column(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large)
            .background(if (isTrouble && isOn) colors.errorContainer else if (isOn) colors.primaryContainer else colors.surfaceContainer)
            .animateContentSize().padding(20.dp),
        Arrangement.spacedBy(14.dp),
    ) {
        val color = if (isTrouble && isOn) colors.onErrorContainer else if (isOn) colors.onPrimaryContainer else colors.onSurface
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp), Alignment.Center) {
                if (state.isRunning) CircularProgressIndicator(Modifier.fillMaxSize(), color, strokeWidth = 3.dp)
                Glyph(icon, size = if (state.isRunning) 20.dp else 30.dp, tint = color)
            }
            Column(Modifier.weight(1f)) {
                Text(title, color = color, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(text, color = color.copy(alpha = 0.85f), style = MaterialTheme.typography.bodyMedium, maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
        if (state.isRunning && state.total > 0) {
            LinearProgressIndicator({ state.done.toFloat() / state.total }, Modifier.fillMaxWidth().height(6.dp).clip(CircleShape), color)
            Text(t("${state.done} of ${state.total}", "${state.done} von ${state.total}", "${state.done} / ${state.total}"), color = color, style = MaterialTheme.typography.labelMedium)
        }
        if (question != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button({ Work.syncNow(app, isConfirmed = true) }) { Text(t("Yes, delete them", "Ja, löschen", "Bəli, sil")) }
            TextButton({ app.settings.change { it.copy(syncs = false) }; Work.plan(app); Work.syncNow(app) }) { Text(t("No, turn sync off", "Nein, Sync ausschalten", "Xeyr, sinxronu bağla"), color = color) }
        } else if (isOn && !state.isRunning) FilledTonalButton({ Work.syncNow(app) }) {
            Glyph(R.drawable.ic_refresh_cw, size = 18.dp)
            Text(t("Sync now", "Jetzt synchronisieren", "İndi sinxronlaşdır"), Modifier.padding(start = 8.dp))
        }
    }
}

private fun questionText(question: SyncState.Question) = listOfNotNull(
    question.countHere.takeIf { it > 0 }?.let { t(it, "{n} files are no longer in Bulud. The sync would delete them on this phone.", "{n} Dateien sind nicht mehr in Bulud. Die Synchronisierung würde sie auf diesem Handy löschen.", "{n} fayl artıq Bulud-da yoxdur. Sinxronlaşdırma onları bu telefonda silərdi.") },
    question.countThere.takeIf { it > 0 }?.let { t(it, "{n} files are no longer on this phone. The sync would put them into the trash of Bulud.", "{n} Dateien sind nicht mehr auf diesem Handy. Die Synchronisierung würde sie in Buluds Papierkorb legen.", "{n} fayl artıq bu telefonda yoxdur. Sinxronlaşdırma onları Bulud-un zibil qutusuna atardı.") },
).joinToString(" ")

private fun problemText(problem: SyncState.Problem) = when (problem) {
    SyncState.Problem.NO_ACCESS -> t("The app may not read the files of the phone. Turn the switch off and on again.", "Die App darf die Dateien des Handys nicht lesen. Schalte den Schalter aus und wieder ein.", "Tətbiqin telefondakı faylları oxumaq icazəsi yoxdur. Açarı bağlayıb yenidən açın.")
    SyncState.Problem.NO_SERVER -> t("Could not reach Bulud. The app tries again by itself.", "Bulud ist nicht erreichbar. Die App versucht es von selbst wieder.", "Bulud-a çatmaq olmur. Tətbiq özü yenidən cəhd edir.")
    SyncState.Problem.NO_SPACE -> t("The phone has less than 500 MB free.", "Auf dem Handy sind weniger als 500 MB frei.", "Telefonda 500 MB-dan az boş yer var.")
    SyncState.Problem.SERVER_FULL -> t("Your space in Bulud is full.", "Dein Speicher in Bulud ist voll.", "Bulud-dakı yaddaşınız doludur.")
    SyncState.Problem.SIGNED_OUT -> t("Please sign in again.", "Bitte melde dich neu an.", "Zəhmət olmasa, yenidən daxil olun.")
    SyncState.Problem.OTHER -> t("Something went wrong with a file.", "Mit einer Datei ging etwas schief.", "Bir faylla bağlı nəsə alınmadı.")
}

@Composable
private fun TransfersCard(app: App, transfers: List<Transfer>) {
    val progress by app.transfers.progress.collectAsStateWithLifecycle()
    Card(t("Uploads and downloads", "Uploads und Downloads", "Yükləmələr və endirmələr")) {
        for (transfer in transfers.takeLast(50).reversed()) {
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                val isFailed = transfer.state == Transfer.State.FAILED
                Glyph(
                    when {
                        transfer.state == Transfer.State.DONE -> R.drawable.ic_circle_check
                        isFailed -> R.drawable.ic_circle_alert
                        transfer.isUpload -> R.drawable.ic_upload
                        else -> R.drawable.ic_download
                    },
                    size = 20.dp,
                    tint = if (isFailed) MaterialTheme.colorScheme.error else if (transfer.state == Transfer.State.DONE) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
                    Text(transfer.name, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                    val done = progress[transfer.id] ?: 0
                    when (transfer.state) {
                        Transfer.State.RUNNING -> if (transfer.size > 0) LinearProgressIndicator({ done.toFloat() / transfer.size }, Modifier.fillMaxWidth().padding(top = 6.dp)) else LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 6.dp))
                        else -> Text(
                            when (transfer.state) {
                                Transfer.State.WAITING -> t("Waiting", "Wartet", "Gözləyir")
                                Transfer.State.FAILED -> explainWord(transfer.result.orEmpty())
                                else -> if (transfer.isUpload) t("In Bulud", "In Bulud", "Bulud-dadır") else t("In Downloads", "In Downloads", "Endirmələrdədir")
                            },
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (isFailed) IconButton({ app.transfers.retry(transfer) }) { Glyph(R.drawable.ic_refresh_cw, t("Try again", "Noch einmal", "Yenidən cəhd et"), size = 18.dp) }
                IconButton({ app.transfers.remove(transfer) }) { Glyph(R.drawable.ic_x, t("Take off the list", "Aus der Liste nehmen", "Siyahıdan çıxar"), size = 18.dp) }
            }
        }
        if (transfers.any { it.state == Transfer.State.DONE }) TextButton({ app.transfers.removeDone() }, Modifier.padding(start = 12.dp)) { Text(t("Clear finished", "Fertige entfernen", "Bitənləri sil")) }
    }
}

/** Which folders at the top come to this phone */
@Composable
private fun FolderChoice(model: UiModel, excludedIds: Set<String>, close: () -> Unit, onSave: (Set<String>) -> Unit) {
    var folders by remember { mutableStateOf<List<Item>?>(null) }
    var left by remember { mutableStateOf(excludedIds) }
    LaunchedEffect(Unit) {
        runCatching { folders = model.app.files.folder(null).items.filter { it.isFolder }.inOrder(Order.NAME) }
            .onFailure { model.tell(explain(it)); close() }
    }
    BottomSheet(close) {
        Text(t("Folders on this phone", "Ordner auf diesem Handy", "Bu telefondakı qovluqlar"), Modifier.padding(horizontal = 24.dp), style = MaterialTheme.typography.titleMedium)
        Text(t("Those you leave out go from the phone and stay in Bulud.", "Was du auslässt, verschwindet vom Handy und bleibt in Bulud.", "Seçmədikləriniz telefondan silinir, Bulud-da qalır."), Modifier.padding(horizontal = 24.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        Column(Modifier.heightIn(min = 120.dp, max = 420.dp).verticalScroll(rememberScrollState())) {
            val all = folders
            if (all == null) Box(Modifier.fillMaxWidth().height(120.dp), Alignment.Center) { CircularProgressIndicator() }
            else if (all.isEmpty()) Text(t("There are no folders yet.", "Es gibt noch keine Ordner.", "Hələ qovluq yoxdur."), Modifier.padding(24.dp))
            for (folder in all.orEmpty()) {
                val isIn = folder.id !in left
                val toggle = { left = if (isIn) left + folder.id else left - folder.id }
                Row(Modifier.fillMaxWidth().clickable(onClick = toggle).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Checkbox(isIn, { toggle() })
                    Glyph(R.drawable.ic_folder, size = 20.dp, tint = folder.kind.color)
                    Text(folder.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        Button({ close(); onSave(left) }, Modifier.fillMaxWidth().padding(horizontal = 24.dp).height(48.dp)) { Text(t("Save", "Speichern", "Saxla")) }
    }
}
