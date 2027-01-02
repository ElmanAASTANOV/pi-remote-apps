package dev.piremote.bulud.ui

import androidx.activity.compose.LocalActivity
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import dev.piremote.bulud.App
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.t
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.size.Precision
import kotlinx.coroutines.launch

/** Pictures, films and sound. Swipe to see the next one. */
@Composable
fun ViewerScreen(model: UiModel, screen: Screen.Viewer) {
    val pager = rememberPagerState(screen.index) { screen.items.size }
    var hasBars by remember { mutableStateOf(true) }
    val item = screen.items[pager.currentPage]

    // White signs on black, also in the light look
    val window = LocalActivity.current?.window
    DisposableEffect(window) {
        val bars = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
        val wasLight = bars?.isAppearanceLightStatusBars == true
        fun set(isLight: Boolean) {
            bars?.isAppearanceLightStatusBars = isLight
            bars?.isAppearanceLightNavigationBars = isLight
        }
        set(false)
        onDispose { set(wasLight) }
    }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { screen.items[it].id }) { page ->
            val shown = screen.items[page]
            if (shown.kind == Kind.IMAGE) Picture(shown, screen.versionId) { hasBars = !hasBars }
            else if (page == pager.settledPage) Film(shown) { hasBars = it }
            else Box(Modifier.fillMaxSize())
        }
        AnimatedVisibility(hasBars, enter = fadeIn(), exit = fadeOut()) {
            CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides Color.White) {
                Row(Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.55f)).statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton({ model.back() }) { Glyph(R.drawable.ic_arrow_left, t("Back", "Zurück", "Geri")) }
                    Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                        Text(item.name, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, style = MaterialTheme.typography.titleMedium)
                        val position = if (screen.items.size > 1) (pager.currentPage + 1).let { t(" · $it of ${screen.items.size}", " · $it von ${screen.items.size}", " · $it / ${screen.items.size}") } else ""
                        Text(formatSize(item.size) + position, style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.75f))
                    }
                    if (screen.versionId == null) {
                        if (item.canEditPicture) IconButton({ model.back(); model.open(Screen.FileWindow(item, edits = true)) }) { Glyph(R.drawable.ic_pencil, t("Edit", "Bearbeiten", "Redaktə et")) }
                        IconButton({ model.openActions(item) }) { Glyph(R.drawable.ic_ellipsis_vertical, t("More", "Mehr", "Daha çox")) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Picture(item: Item, versionId: String?, onTap: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext as App
    var isLoading by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf<String?>(null) }
    val request = remember(item.id, item.contentId, versionId) {
        val key = "${app.account.person.value?.owner} ${item.id} ${versionId?.let { "version $it" } ?: item.contentId}"
        val address = versionId?.let { app.files.address(item.id, it) } ?: app.files.address(item)
        ImageRequest.Builder(context).data(address.toString()).size(3072, 3072).precision(Precision.INEXACT).memoryCacheKey(key).diskCacheKey(key).build()
    }
    val small = if (versionId == null) thumbnailOf(item) else null

    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    val scope = rememberCoroutineScope()
    Box(
        Modifier.fillMaxSize()
            .pointerInput(Unit) {
                detectTapGestures(onTap = { onTap() }, onDoubleTap = { at ->
                    val (from, to) = scale to if (scale > 1.05f) 1f else 2.5f
                    val start = offset
                    val end = if (to == 1f) Offset.Zero else (Offset(size.width / 2f, size.height / 2f) - at) * (to - 1)
                    scope.launch {
                        Animatable(0f).animateTo(1f) {
                            scale = from + (to - from) * value
                            offset = start + (end - start) * value
                        }
                    }
                })
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        // One finger on a small picture belongs to the pager
                        if (event.changes.count { it.pressed } > 1 || scale > 1.01f) {
                            val center = Offset(size.width / 2f, size.height / 2f)
                            val next = (scale * event.calculateZoom()).coerceIn(1f, 8f)
                            val fingers = event.calculateCentroid(useCurrent = false).takeIf { it != Offset.Unspecified } ?: center
                            val moved = (offset + center - fingers) * (next / scale) - center + fingers + event.calculatePan()
                            val limit = Offset(size.width * (next - 1) / 2, size.height * (next - 1) / 2)
                            scale = next
                            offset = Offset(moved.x.coerceIn(-limit.x, limit.x), moved.y.coerceIn(-limit.y, limit.y))
                            event.changes.forEach { it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                }
            },
        Alignment.Center,
    ) {
        if (isLoading && small != null) AsyncImage(small, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit, alpha = 0.6f)
        AsyncImage(
            request, item.name,
            Modifier.fillMaxSize().graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = offset.x
                translationY = offset.y
            },
            contentScale = ContentScale.Fit, onSuccess = { isLoading = false },
            onError = { isLoading = false; problem = t("This phone can't show the picture.", "Dieses Handy kann das Bild nicht zeigen.", "Bu telefon şəkli göstərə bilmir.") },
        )
        if (isLoading) CircularProgressIndicator(color = Color.White)
        problem?.let { Text(it, color = Color.White) }
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun Film(item: Item, onBars: (Boolean) -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext as App
    var problem by remember { mutableStateOf<String?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    val player = remember(item.id) {
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(app.api.http))).build().apply {
            addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) { problem = t("This phone can't play the file. Try another app.", "Dieses Handy kann die Datei nicht abspielen. Versuche eine andere App.", "Bu telefon faylı oxuda bilmir. Başqa tətbiqi yoxlayın.") }
                override fun onPlaybackStateChanged(state: Int) { isLoading = state == Player.STATE_BUFFERING }
            })
        }
    }
    LaunchedEffect(player) {
        runCatching { app.files.address(item) }
            .onSuccess {
                player.setMediaItem(MediaItem.fromUri(it.toString()))
                player.prepare()
                player.play()
            }
            .onFailure { problem = explain(it) }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    androidx.lifecycle.compose.LifecycleStartEffect(player) { onStopOrDispose { player.pause() } }

    Box(Modifier.fillMaxSize().navigationBarsPadding(), Alignment.Center) {
        if (item.kind == Kind.AUDIO) Glyph(R.drawable.ic_music, size = 96.dp, tint = item.kind.color)
        AndroidView({
            PlayerView(it).apply {
                this.player = player
                setShowNextButton(false)
                setShowPreviousButton(false)
                setShutterBackgroundColor(android.graphics.Color.TRANSPARENT)
                setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { visible -> onBars(visible == android.view.View.VISIBLE) })
                if (item.kind == Kind.AUDIO) controllerShowTimeoutMs = 0
            }
        }, Modifier.fillMaxSize())
        if (isLoading && problem == null) CircularProgressIndicator(color = Color.White)
        problem?.let { Text(it, color = Color.White) }
    }
}
