package dev.piremote.bulud.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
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
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Order
import dev.piremote.bulud.data.Person
import dev.piremote.bulud.data.Sharing
import dev.piremote.bulud.data.Step
import dev.piremote.bulud.data.Version
import dev.piremote.bulud.data.jsonOf
import dev.piremote.bulud.data.t
import dev.piremote.bulud.sync.Transfers
import dev.piremote.bulud.sync.toLocalName
import java.io.File
import kotlinx.coroutines.launch

@Composable
fun Sheets(model: UiModel) {
    val close = { model.sheet = null }
    when (val sheet = model.sheet) {
        null -> {}
        is Sheet.Actions -> ActionsSheet(model, sheet.item, close)
        is Sheet.Add -> AddSheet(model, sheet.folder, close)
        is Sheet.Share -> ShareSheet(model, sheet.item, close)
        is Sheet.Versions -> VersionsSheet(model, sheet.item, close)
        is Sheet.Move -> FolderPicker(model, nameOf(sheet.items).let { t("Move $it", "$it verschieben", "$it: köçür") }, t("Move here", "Hierher", "Bura köçür"), sheet.items.map { it.id }.toSet(), close) { id, name ->
            model.move(sheet.items, id, name)
        }
        is Sheet.Copy -> FolderPicker(model, nameOf(sheet.items).let { t("Copy $it", "$it kopieren", "$it: kopyala") }, t("Copy here", "Hierher kopieren", "Bura kopyala"), emptySet(), close) { id, name ->
            model.copy(sheet.items, id, name)
        }
        is Sheet.Rename -> NameDialog(t("Rename", "Umbenennen", "Adını dəyiş"), t("Save", "Speichern", "Saxla"), sheet.item.name, close) { model.rename(sheet.item, it) }
        is Sheet.NewFolder -> NameDialog(t("New folder", "Neuer Ordner", "Yeni qovluq"), t("Create", "Anlegen", "Yarat"), "", close) { model.createFolder(it, sheet.parentId) }
        is Sheet.DeleteForever -> Question(
            t("Delete for good?", "Endgültig löschen?", "Həmişəlik silinsin?"), nameOf(sheet.items).let { t("$it: nobody can bring this back.", "$it: Das kann niemand zurückholen.", "$it: bunu heç kim qaytara bilməz.") },
            t("Delete for good", "Endgültig löschen", "Həmişəlik sil"), close,
        ) { model.deleteForever(sheet.items) }
        Sheet.EmptyTrash -> Question(t("Empty the trash?", "Papierkorb leeren?", "Zibil qutusu boşaldılsın?"), t("Nobody can bring back what is in it.", "Was darin ist, kann niemand zurückholen.", "İçindəkiləri heç kim qaytara bilməz."), t("Empty trash", "Papierkorb leeren", "Zibil qutusunu boşalt"), close) { model.emptyTrash() }
        is Sheet.SameNames -> SameNamesDialog(model, sheet, close)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BottomSheet(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp), content = content)
    }

@Composable
fun ActionRow(icon: Int, text: String, hint: String? = null, isDangerous: Boolean = false, onClick: () -> Unit) {
    val color = if (isDangerous) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 24.dp, vertical = 14.dp), Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
        Glyph(icon, size = 22.dp, tint = if (isDangerous) color else MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(text, color = color, style = MaterialTheme.typography.bodyLarge)
            if (hint != null) Text(hint, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun ActionsSheet(model: UiModel, item: Item, close: () -> Unit) {
    val context = LocalContext.current
    fun next(work: () -> Unit): () -> Unit = { close(); work() }
    BottomSheet(close) {
        Row(Modifier.padding(start = 24.dp, end = 24.dp, bottom = 12.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            Thumbnail(item, Modifier.size(48.dp).clip(RoundedCornerShape(10.dp)))
            Column {
                Text(item.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                val size = if (item.isFolder) t("Folder", "Ordner", "Qovluq") else formatSize(item.size)
                Text("$size · ${formatWhen(context, item.changedAt)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (item.trashedAt != null) {
                ActionRow(R.drawable.ic_rotate_ccw, t("Restore", "Wiederherstellen", "Bərpa et"), onClick = next { model.restore(listOf(item)) })
                ActionRow(R.drawable.ic_trash_2, t("Delete for good", "Endgültig löschen", "Həmişəlik sil"), isDangerous = true) { model.sheet = Sheet.DeleteForever(listOf(item)) }
                return@Column
            }
            if (item.canEditPicture) ActionRow(R.drawable.ic_pencil, t("Edit", "Bearbeiten", "Redaktə et"), onClick = next { model.open(Screen.FileWindow(item, edits = true)) })
            else if (item.isForPage) ActionRow(R.drawable.ic_eye, if (item.canEdit) t("Open and edit", "Öffnen und bearbeiten", "Aç və redaktə et") else t("Open", "Öffnen", "Aç"), onClick = next { model.open(Screen.FileWindow(item)) })
            if (item.isOwn) ActionRow(R.drawable.ic_user_plus, t("Share", "Teilen", "Paylaş"), t("With people, or by a link", "Mit Personen oder über einen Link", "İnsanlarla və ya linklə")) { model.sheet = Sheet.Share(item) }
            ActionRow(R.drawable.ic_download, t("Download", "Herunterladen", "Endir"), if (item.isFolder) t("As a zip", "Als Zip", "Zip kimi") else null, onClick = next { model.download(listOf(item)) })
            if (!item.isFolder) {
                ActionRow(R.drawable.ic_external_link, t("Open in another app", "In einer anderen App öffnen", "Başqa tətbiqdə aç"), onClick = next { model.handOver(context, item, Intent.ACTION_VIEW) })
                ActionRow(R.drawable.ic_send, t("Send a copy", "Kopie senden", "Kopyasını göndər"), onClick = next { model.handOver(context, item, Intent.ACTION_SEND) })
            }
            if (item.isOwn) ActionRow(R.drawable.ic_star, if (item.isStarred) t("Remove star", "Stern entfernen", "Ulduzu götür") else t("Add star", "Stern geben", "Ulduz ver"), onClick = next { model.setStarred(listOf(item), !item.isStarred) })
            if (item.canEdit) ActionRow(R.drawable.ic_pencil, t("Rename", "Umbenennen", "Adını dəyiş")) { model.sheet = Sheet.Rename(item) }
            if (!item.isFolder) ActionRow(R.drawable.ic_history, t("Earlier versions", "Frühere Versionen", "Əvvəlki versiyalar")) { model.sheet = Sheet.Versions(item) }
            if (item.isOwn) ActionRow(R.drawable.ic_folder_input, t("Move", "Verschieben", "Köçür")) { model.sheet = Sheet.Move(listOf(item)) }
            ActionRow(R.drawable.ic_copy, t("Copy", "Kopieren", "Kopyala")) { model.sheet = Sheet.Copy(listOf(item)) }
            if (item.isGiven) ActionRow(R.drawable.ic_x, t("Remove from my list", "Aus meiner Liste nehmen", "Siyahımdan çıxar"), onClick = next { model.leave(item) })
            else if (item.canEdit) ActionRow(R.drawable.ic_trash_2, t("Move to trash", "In den Papierkorb", "Zibil qutusuna at"), isDangerous = true, onClick = next { model.trash(listOf(item)) })
        }
    }
}

private fun nameOf(items: List<Item>) = items.singleOrNull()?.let { t("“${it.name}”", "„${it.name}“", "“${it.name}”") } ?: t(items.size, "{n} things", "{n} Dinge", "{n} element")

/** Gives a copy to another app */
fun UiModel.handOver(context: Context, item: Item, action: String, version: Version? = null) = work {
    val folder = File(context.cacheDir, "open/${item.id}-${version?.id ?: item.contentId}")
    val file = File(folder, toLocalName(item.name))
    val size = version?.size ?: item.size
    if (!file.exists() || file.length() != size) {
        tell(item.name.let { t("Getting “$it”", "Holt „$it“", "“$it” gətirilir") })
        app.files.download(version?.id?.let { app.files.address(item.id, it) } ?: app.files.address(item), file, size)
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val type = context.contentResolver.getType(uri) ?: "application/octet-stream"
    val intent = Intent(action).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (action == Intent.ACTION_SEND) intent.setType(type).putExtra(Intent.EXTRA_STREAM, uri).clipData = ClipData.newRawUri(null, uri)
    else intent.setDataAndType(uri, type)
    context.startActivity(Intent.createChooser(intent, item.name))
}

@Composable
private fun AddSheet(model: UiModel, folder: Place.Folder, close: () -> Unit) {
    val context = LocalContext.current
    fun send(uris: List<Uri>, isLent: Boolean = false) {
        close()
        if (uris.isNotEmpty()) model.upload(uris, folder.id, isLent)
    }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { send(it) }
    val pickMedia = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { send(it) }
    var photo by rememberSaveable { mutableStateOf<String?>(null) }
    val takePhoto = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { isTaken ->
        send(listOfNotNull(photo?.takeIf { isTaken }?.let(Uri::parse)), isLent = true)
    }
    BottomSheet(close) {
        Text(folder.name.let { t("Add to “$it”", "Zu „$it“ hinzufügen", "“$it” qovluğuna əlavə et") }, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), style = MaterialTheme.typography.titleMedium)
        ActionRow(R.drawable.ic_upload, t("Upload files", "Dateien hochladen", "Fayl yüklə")) { pickFiles.launch(arrayOf("*/*")) }
        ActionRow(R.drawable.ic_image, t("Upload photos and videos", "Fotos und Videos hochladen", "Foto və video yüklə")) {
            pickMedia.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
        }
        ActionRow(R.drawable.ic_camera, t("Take a photo", "Foto machen", "Foto çək")) {
            val name = "${t("Photo", "Foto", "Foto")} ${java.time.LocalDateTime.now().toString().take(19).replace('T', ' ').replace(':', '.')}.jpg"
            val file = File(context.cacheDir, "camera/$name").apply { parentFile!!.mkdirs() }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
            photo = uri.toString()
            takePhoto.launch(uri)
        }
        ActionRow(R.drawable.ic_folder_plus, t("New folder", "Neuer Ordner", "Yeni qovluq")) { model.sheet = Sheet.NewFolder(folder.id) }
    }
}

@Composable
fun Question(title: String, text: String, yes: String, close: () -> Unit, onYes: () -> Unit) = AlertDialog(
    close, { TextButton({ close(); onYes() }) { Text(yes, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(close) { Text(t("Cancel", "Abbrechen", "Ləğv et")) } }, title = { Text(title) }, text = { Text(text) },
)

@Composable
private fun NameDialog(title: String, yes: String, name: String, close: () -> Unit, onYes: (String) -> Unit) {
    // Everything but the ending is selected, ready to type over
    val end = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
    var value by remember { mutableStateOf(TextFieldValue(name, TextRange(0, end))) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val text = value.text.trim()
    AlertDialog(
        close, { TextButton({ close(); onYes(text) }, enabled = text.isNotEmpty() && text != name) { Text(yes) } },
        dismissButton = { TextButton(close) { Text(t("Cancel", "Abbrechen", "Ləğv et")) } }, title = { Text(title) },
        text = { OutlinedTextField(value, { value = it }, Modifier.fillMaxWidth().focusRequester(focus), label = { Text(t("Name", "Name", "Ad")) }, singleLine = true) },
    )
}

@Composable
private fun SameNamesDialog(model: UiModel, sheet: Sheet.SameNames, close: () -> Unit) {
    val same = sheet.picks.filter { it.name in sheet.found }
    AlertDialog(
        close,
        { TextButton({ close(); model.send(sheet.picks, sheet.folderId, sheet.found) }) { Text(t("Save as new version", "Als neue Version", "Yeni versiya kimi saxla")) } },
        dismissButton = { TextButton({ close(); model.send(sheet.picks, sheet.folderId) }) { Text(t("Keep both", "Beide behalten", "Hər ikisini saxla")) } },
        title = { Text(if (same.size == 1) same[0].name.let { t("“$it” is there already", "„$it“ gibt es schon", "“$it” artıq var") } else t(same.size, "{n} files are there already", "{n} Dateien gibt es schon", "{n} fayl artıq var")) },
        text = { Text(t("A new version takes the place of the file, and the old one stays under Earlier versions.", "Eine neue Version ersetzt die Datei, und die alte bleibt unter Frühere Versionen.", "Yeni versiya faylı əvəz edir, köhnəsi isə Əvvəlki versiyalarda qalır.")) },
    )
}

/** Goes through the folders on the server, and lets somebody choose one */
@Composable
fun FolderPicker(model: UiModel, title: String, yes: String, hiddenIds: Set<String>, close: () -> Unit, onYes: (id: String?, name: String) -> Unit) {
    val path = remember { mutableStateListOf<Step>() }
    val current = path.lastOrNull()
    var folders by remember { mutableStateOf<List<Item>?>(null) }
    var version by remember { mutableStateOf(0) }
    var isNaming by remember { mutableStateOf(false) }
    LaunchedEffect(current, version) {
        folders = null
        folders = runCatching { model.app.files.folder(current?.id?.toString()).items.filter { it.isFolder && it.id !in hiddenIds }.inOrder(Order.NAME) }.getOrDefault(emptyList())
    }
    BottomSheet(close) {
        Text(title, Modifier.padding(horizontal = 24.dp), maxLines = 1, overflow = TextOverflow.MiddleEllipsis, style = MaterialTheme.typography.titleMedium)
        Row(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (current != null) IconButton({ path.removeAt(path.lastIndex) }) { Glyph(R.drawable.ic_arrow_left, t("Up", "Nach oben", "Yuxarı")) }
            Text(current?.name ?: UiModel.HOME.name, Modifier.weight(1f).padding(start = 12.dp), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            IconButton({ isNaming = true }) { Glyph(R.drawable.ic_folder_plus, t("New folder", "Neuer Ordner", "Yeni qovluq")) }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Box(Modifier.fillMaxWidth().height(320.dp)) {
            val all = folders
            when {
                all == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                all.isEmpty() -> Text(t("No folders in here", "Hier sind keine Ordner", "Burada qovluq yoxdur"), Modifier.align(Alignment.Center), color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> LazyColumn {
                    items(all, { it.id }) { folder -> ActionRow(R.drawable.ic_folder, folder.name) { path += Step(folder.id.toLong(), folder.name) } }
                }
            }
        }
        Button({ close(); onYes(current?.id?.toString(), current?.name ?: UiModel.HOME.name) }, Modifier.fillMaxWidth().padding(horizontal = 24.dp).height(48.dp)) { Text(yes) }
    }
    if (isNaming) NameDialog(t("New folder", "Neuer Ordner", "Yeni qovluq"), t("Create", "Anlegen", "Yarat"), "", { isNaming = false }) { name ->
        model.createFolder(name, current?.id?.toString()) { version++ }
    }
}

@Composable
private fun ShareSheet(model: UiModel, item: Item, close: () -> Unit) {
    val context = LocalContext.current
    val api = model.app.api
    val server = remember { model.app.account.person.value?.server }
    var people by remember { mutableStateOf<List<Person>>(emptyList()) }
    var sharing by remember { mutableStateOf<Sharing?>(null) }
    /** Who is chosen, and whether they may change it. Nobody gets anything before the button. */
    val picked = remember { mutableStateMapOf<Long, Boolean>() }
    var isAdding by remember { mutableStateOf(false) }
    var isTypingPassword by remember { mutableStateOf(false) }
    var isChoosingDays by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        runCatching {
            people = api.get("people")
            sharing = api.get("items/${item.id}/sharing")
        }.onFailure { model.tell(explain(it)); close() }
    }
    fun say(vararg values: Pair<String, Any?>) = model.work {
        try { sharing = api.post<Sharing>("items/${item.id}/sharing", jsonOf(*values)) } finally { model.app.refresh() }
    }
    fun nameOf(canChange: Boolean) = if (canChange) t("Can change", "Darf ändern", "Dəyişə bilər") else t("Can look", "Darf ansehen", "Baxa bilər")

    BottomSheet(close) {
        Text(item.name.let { t("Share “$it”", "„$it“ teilen", "“$it”: paylaş") }, Modifier.padding(horizontal = 24.dp), maxLines = 1, overflow = TextOverflow.MiddleEllipsis, style = MaterialTheme.typography.titleLarge)
        val now = sharing
        if (now == null) {
            Box(Modifier.fillMaxWidth().height(200.dp), Alignment.Center) { CircularProgressIndicator() }
            return@BottomSheet
        }
        @Composable
        fun PersonRow(id: Long, name: String, photo: Long, hint: String?, canChange: Boolean, onChange: (Boolean) -> Unit, onRemove: () -> Unit) {
            var isOpen by remember { mutableStateOf(false) }
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Avatar(name, size = 40, photoOf = "$id" to photo)
                Column(Modifier.weight(1f)) {
                    Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Box {
                    TextButton({ isOpen = true }) { Text(nameOf(canChange)); Glyph(R.drawable.ic_chevron_down, size = 16.dp) }
                    DropdownMenu(isOpen, { isOpen = false }) {
                        for (one in listOf(false, true)) DropdownMenuItem({ Text(nameOf(one)) }, { isOpen = false; onChange(one) })
                        DropdownMenuItem({ Text(if (hint == null) t("Stop sharing", "Nicht mehr teilen", "Paylaşmağı dayandır") else t("Take out", "Herausnehmen", "Çıxar"), color = MaterialTheme.colorScheme.error) }, { isOpen = false; onRemove() })
                    }
                }
            }
        }
        Column(Modifier.heightIn(max = 560.dp).verticalScroll(rememberScrollState()).padding(top = 12.dp)) {
            for (share in now.people) PersonRow(
                share.id, share.label, people.find { it.id == share.id }?.photo ?: 0, null, share.change,
                { say("do" to "give", "person" to share.id, "change" to it) }, { say("do" to "take", "person" to share.id) },
            )
            val chosen = people.filter { it.id in picked }
            for (person in chosen) PersonRow(
                person.id, person.label, person.photo, t("Not shared yet", "Noch nicht geteilt", "Hələ paylaşılmayıb"), picked[person.id] == true,
                { picked[person.id] = it }, { picked -= person.id },
            )
            val others = people.filter { person -> now.people.none { it.id == person.id } && person.id !in picked }
            if (people.isEmpty() || others.isNotEmpty()) Box {
                ActionRow(R.drawable.ic_user_plus, t("Add a person", "Person hinzufügen", "Şəxs əlavə et"), if (people.isEmpty()) t("There are no other accounts on this device yet.", "Auf diesem Gerät gibt es noch keine anderen Konten.", "Bu cihazda hələ başqa hesab yoxdur.") else null) { isAdding = others.isNotEmpty() }
                DropdownMenu(isAdding, { isAdding = false }) {
                    for (person in others) DropdownMenuItem({ Text(person.label) }, { isAdding = false; picked[person.id] = false })
                }
            }
            if (chosen.isNotEmpty()) {
                val who = chosen.singleOrNull()?.label ?: t(chosen.size, "{n} people", "{n} Personen", "{n} nəfər")
                Button({
                    model.work(t("Shared with $who", "Mit $who geteilt", "$who ilə paylaşıldı")) {
                        try {
                            for (person in chosen) {
                                sharing = api.post<Sharing>("items/${item.id}/sharing", jsonOf("do" to "give", "person" to person.id, "change" to (picked[person.id] == true)))
                                picked -= person.id
                            }
                        } finally { model.app.refresh() }
                    }
                }, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp).height(50.dp), shape = MaterialTheme.shapes.medium) { Text(t("Share with $who", "Mit $who teilen", "$who ilə paylaş"), maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)

            val link = now.link
            SwitchRow(R.drawable.ic_link, "Link", t("Whoever has it can look and download, without an account", "Wer ihn hat, kann ansehen und herunterladen, ohne Konto", "Linki olan hər kəs hesabsız baxa və endirə bilər"), link != null) { isOn ->
                if (isOn) say("do" to "link", "days" to 7) else say("do" to "unlink")
            }
            if (link != null) {
                val address = "$server/s/${link.token}"
                ActionRow(R.drawable.ic_copy, t("Copy link", "Link kopieren", "Linki kopyala"), address) {
                    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("link", address))
                    model.tell(t("Copied", "Kopiert", "Kopyalandı"))
                }
                ActionRow(R.drawable.ic_share_2, t("Send link", "Link senden", "Linki göndər")) {
                    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, address), item.name))
                }
                fun daysOf(n: Int) = if (n == 0) t("For good", "Immer", "Həmişə") else t(n, "{n} day¦{n} days", "{n} Tag¦{n} Tage", "{n} gün")
                Box {
                    ActionRow(R.drawable.ic_clock, t("Works until", "Gilt bis", "Bitmə vaxtı"), if (link.until > 0) formatDay(context, link.until) else daysOf(0)) { isChoosingDays = true }
                    DropdownMenu(isChoosingDays, { isChoosingDays = false }) {
                        for (n in listOf(1, 7, 30, 0)) DropdownMenuItem({ Text(daysOf(n)) }, { isChoosingDays = false; say("do" to "link", "days" to n) })
                    }
                }
                // Bulud counts the days from now on, so this gives the link the same days again
                val days = if (link.until > 0) maxOf(1, Math.round((link.until - System.currentTimeMillis()) / 86_400_000.0).toInt()) else 0
                SwitchRow(R.drawable.ic_lock, t("Ask for a password", "Passwort verlangen", "Parol istə"), null, link.locked) { isOn ->
                    if (isOn) isTypingPassword = true else say("do" to "link", "days" to days, "password" to "")
                }
                if (isTypingPassword) NameDialog(t("Password for the link", "Passwort für den Link", "Link üçün parol"), t("Save", "Speichern", "Saxla"), "", { isTypingPassword = false }) { say("do" to "link", "days" to days, "password" to it) }
            }
        }
    }
}

@Composable
fun SwitchRow(icon: Int, title: String, hint: String?, isOn: Boolean, isEnabled: Boolean = true, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(isEnabled) { onChange(!isOn) }.padding(horizontal = 24.dp, vertical = 12.dp), Arrangement.spacedBy(20.dp), Alignment.CenterVertically,
) {
    Glyph(icon, size = 22.dp, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    Column(Modifier.weight(1f)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Switch(isOn, onChange, enabled = isEnabled)
}

@Composable
private fun VersionsSheet(model: UiModel, item: Item, close: () -> Unit) {
    val context = LocalContext.current
    var versions by remember { mutableStateOf<List<Version>?>(null) }
    var count by remember { mutableStateOf(0) }
    LaunchedEffect(count) {
        runCatching { versions = model.app.files.versions(item) }.onFailure { model.tell(explain(it)); close() }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) model.work {
            close()
            val found = model.app.transfers.look(uri, isLent = false)
            model.app.transfers.upload(Transfers.Pick(found.uri, item.name, found.size, found.changedAt), null, item.id)
        }
    }
    BottomSheet(close) {
        Text(t("Earlier versions", "Frühere Versionen", "Əvvəlki versiyalar"), Modifier.padding(horizontal = 24.dp), style = MaterialTheme.typography.titleLarge)
        Text(t("Bulud keeps up to ten. They take room in your space.", "Bulud behält bis zu zehn. Sie brauchen Platz in deinem Speicher.", "Bulud on versiyaya qədər saxlayır. Onlar yaddaşınızda yer tutur."), Modifier.padding(horizontal = 24.dp, vertical = 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        LazyColumn(Modifier.heightIn(max = 480.dp)) {
            items(versions.orEmpty(), { it.id ?: "now" }) { version ->
                var isOpen by remember { mutableStateOf(false) }
                val id = version.id
                Box {
                    ActionRow(
                        if (id == null) R.drawable.ic_circle_check else R.drawable.ic_history,
                        formatWhen(context, version.changedAt) + if (id == null) " · ${t("now", "jetzt", "indi")}" else "", listOfNotNull(formatSize(version.size), version.by).joinToString(" · "),
                    ) { isOpen = true }
                    DropdownMenu(isOpen, { isOpen = false }) {
                        DropdownMenuItem({ Text(t("Look at it", "Ansehen", "Bax")) }, {
                            close()
                            when {
                                id == null -> model.openItem(item)
                                item.kind == Kind.IMAGE && item.isForViewer -> model.open(Screen.Viewer(listOf(item.copy(size = version.size)), 0, id))
                                else -> model.handOver(context, item, Intent.ACTION_VIEW, version)
                            }
                        })
                        if (id != null && item.canEdit) DropdownMenuItem({ Text(t("Bring it back", "Zurückholen", "Qaytar")) }, {
                            isOpen = false
                            model.work(t("This version is back", "Diese Version ist wieder da", "Bu versiya qaytarıldı")) { model.app.files.restoreVersion(item.id, id); model.app.onDone(); count++ }
                        })
                        if (id != null && item.isOwn) DropdownMenuItem({ Text(t("Delete", "Löschen", "Sil"), color = MaterialTheme.colorScheme.error) }, {
                            isOpen = false
                            model.work { model.app.files.deleteVersion(item.id, id); model.app.refresh(); count++ }
                        })
                    }
                }
            }
        }
        if (item.canEdit) ActionRow(R.drawable.ic_upload, t("Upload a new version", "Neue Version hochladen", "Yeni versiya yüklə")) { pick.launch(arrayOf("*/*")) }
        Spacer(Modifier.height(4.dp))
    }
}
