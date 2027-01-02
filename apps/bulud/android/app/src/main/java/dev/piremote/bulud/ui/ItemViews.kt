package dev.piremote.bulud.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piremote.bulud.App
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.t
import coil3.compose.AsyncImage
import coil3.network.HttpException
import coil3.request.ImageRequest

/** What Bulud has no small picture of. It asks once for each, as long as the app runs. */
private val without = java.util.Collections.synchronizedSet(HashSet<String>())

@Composable
fun thumbnailOf(item: Item): ImageRequest? {
    val context = LocalContext.current
    val app = context.applicationContext as App
    val owner by app.account.person.collectAsStateWithLifecycle()
    val person = owner ?: return null
    // Two Buluds may have files with the same number
    val key = "small ${person.owner} ${item.id} ${item.contentId}"
    if (key in without) return null
    return remember(key, person.server) {
        ImageRequest.Builder(context).data(app.files.smallAddress(item).toString()).memoryCacheKey(key).diskCacheKey(key)
            .listener(onError = { _, result -> if ((result.throwable as? HttpException)?.response?.code == 404) without += key }).build()
    }
}

/** The small picture of a file, or its icon */
@Composable
fun Thumbnail(item: Item, modifier: Modifier = Modifier, iconSize: Dp = 24.dp) {
    val kind = item.kind
    val picture = if (item.isFolder || item.trashedAt != null || kind in setOf(Kind.ARCHIVE, Kind.AUDIO, Kind.OTHER)) null else thumbnailOf(item)
    Box(modifier.background(kind.color.copy(alpha = 0.12f)), Alignment.Center) {
        Glyph(kind.icon, size = iconSize, tint = kind.color)
        // A page is read from its top
        if (picture != null) AsyncImage(
            picture, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop,
            alignment = if (kind == Kind.IMAGE || kind == Kind.VIDEO) Alignment.Center else Alignment.TopCenter,
        )
    }
}

private fun describe(context: android.content.Context, item: Item, place: Place?): String = when {
    item.trashedAt != null -> formatWhen(context, item.trashedAt).let { t("Deleted: $it", "Gelöscht: $it", "Silinib: $it") }
    place == Place.Shared -> item.owner?.label.orEmpty().let { t("From $it", "Von $it", "$it paylaşıb") }
    item.isFolder -> when (item.count) { null -> t("Folder", "Ordner", "Qovluq"); 0 -> t("Empty", "Leer", "Boş"); else -> t(item.count, "1 thing¦{n} things", "1 Ding¦{n} Dinge", "{n} element") }
    else -> listOf(formatWhen(context, item.changedAt), formatSize(item.size), item.way).filter(String::isNotEmpty).joinToString(" · ")
}

@Composable
private fun Marks(item: Item) {
    val tint = MaterialTheme.colorScheme.onSurfaceVariant
    if (item.isStarred) Glyph(R.drawable.ic_star, t("Starred", "Mit Stern", "Ulduzlu"), size = 14.dp, tint = Color(0xFFC98A1F))
    if (item.isShared || !item.isOwn) Glyph(R.drawable.ic_users, t("Shared", "Geteilt", "Paylaşılıb"), size = 14.dp, tint = tint)
    if (item.hasLink) Glyph(R.drawable.ic_link, t("Has a link", "Hat einen Link", "Linki var"), size = 14.dp, tint = tint)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRow(item: Item, place: Place?, isSelected: Boolean, onOpen: () -> Unit, onSelect: () -> Unit, onMore: (() -> Unit)?) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).clip(MaterialTheme.shapes.medium)
            .background(if (isSelected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
            .combinedClickable(onLongClick = onSelect, onClick = onOpen).semantics { selected = isSelected }
            .padding(start = 8.dp, top = 8.dp, bottom = 8.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        if (isSelected) Tick() else Thumbnail(item, Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)))
        Column(Modifier.weight(1f)) {
            Text(item.name, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, style = MaterialTheme.typography.bodyLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Marks(item)
                Text(describe(LocalContext.current, item, place), maxLines = 1, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (onMore != null) IconButton(onMore) { Glyph(R.drawable.ic_ellipsis_vertical, t("More for ${item.name}", "Mehr für ${item.name}", "${item.name} üçün daha çox"), size = 20.dp) }
    }
}

@Composable
private fun Tick() = Box(Modifier.size(44.dp).background(MaterialTheme.colorScheme.primary, CircleShape), Alignment.Center) {
    Glyph(R.drawable.ic_check, size = 22.dp, tint = MaterialTheme.colorScheme.onPrimary)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemCard(item: Item, isSelected: Boolean, onOpen: () -> Unit, onSelect: () -> Unit, onMore: (() -> Unit)?) {
    Column(
        Modifier.clip(MaterialTheme.shapes.medium)
            .background(if (isSelected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer)
            .combinedClickable(onLongClick = onSelect, onClick = onOpen).semantics { selected = isSelected },
    ) {
        Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (isSelected) Glyph(R.drawable.ic_circle_check, size = 18.dp, tint = MaterialTheme.colorScheme.primary)
            else Glyph(item.kind.icon, size = 18.dp, tint = item.kind.color)
            Text(
                item.name, Modifier.weight(1f).padding(start = 8.dp, top = 12.dp, bottom = 12.dp), maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium,
            )
            if (onMore != null) IconButton(onMore, Modifier.size(40.dp)) { Glyph(R.drawable.ic_ellipsis_vertical, t("More for ${item.name}", "Mehr für ${item.name}", "${item.name} üçün daha çox"), size = 18.dp) }
            else Box(Modifier.size(12.dp))
        }
        if (!item.isFolder) {
            Box(Modifier.padding(start = 6.dp, end = 6.dp, bottom = 6.dp)) {
                Thumbnail(item, Modifier.fillMaxWidth().aspectRatio(1.25f).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surface), 40.dp)
                Row(Modifier.align(Alignment.BottomEnd).padding(6.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surface.copy(alpha = 0.85f)).padding(if (item.isStarred || item.isShared || item.hasLink || !item.isOwn) 5.dp else 0.dp), Arrangement.spacedBy(4.dp)) { Marks(item) }
            }
        }
    }
}

/** For a list with nothing in it, and for trouble */
@Composable
fun Message(icon: Int, title: String, text: String, modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}, more: @Composable ColumnScope.() -> Unit = {}) =
    Column(modifier.fillMaxWidth().padding(32.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Box(Modifier.size(88.dp).background(MaterialTheme.colorScheme.surfaceContainer, CircleShape), Alignment.Center) {
            Glyph(icon, size = 36.dp, tint = MaterialTheme.colorScheme.primary)
        }
        Text(title, Modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
        if (action != null) Button(onAction, Modifier.padding(top = 8.dp)) { Text(action) }
        more()
    }
