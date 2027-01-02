package dev.piremote.bulud.data

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.media.MediaMetadataRetriever
import android.os.ParcelFileDescriptor
import androidx.core.graphics.createBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream

/**
 * Small pictures of what the phone sends. Bulud can make those of most photos by itself, but the
 * chip of a Pi takes a second and more for each. Of films, iPhone photos and PDFs it has none
 * unless somebody draws them.
 */
class Previews(private val api: Api) {
    /** Without one, only an icon shows. So nothing that goes wrong here matters. */
    suspend fun send(item: Item, open: () -> ParcelFileDescriptor?) = withContext(Dispatchers.IO) {
        runCatching {
            val large = draw(item.type, open) ?: return@runCatching
            for (width in if (item.type in PICTURES) listOf(400, 1600) else listOf(400)) {
                val bytes = ByteArrayOutputStream().also { large.fit(width).compress(Bitmap.CompressFormat.JPEG, 82, it) }.toByteArray()
                if (bytes.size < 900_000) api.send("PUT", api.url("small/${item.id}", "w" to width, "was" to item.changedAt), bytes.toRequestBody("image/jpeg".toMediaType()))
            }
        }
        Unit
    }

    private fun draw(type: String, open: () -> ParcelFileDescriptor?): Bitmap? = when (type) {
        in PICTURES -> open()?.use { file ->
            val source = ImageDecoder.createSource(java.util.concurrent.Callable { android.content.res.AssetFileDescriptor(file.dup(), 0, android.content.res.AssetFileDescriptor.UNKNOWN_LENGTH) })
            ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val long = maxOf(info.size.width, info.size.height)
                if (long > 1600) decoder.setTargetSize((info.size.width * 1600L / long).toInt().coerceAtLeast(1), (info.size.height * 1600L / long).toInt().coerceAtLeast(1))
            }
        }
        in FILMS -> open()?.use { file ->
            val film = MediaMetadataRetriever()
            try {
                film.setDataSource(file.fileDescriptor)
                film.getScaledFrameAtTime(1_000_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 800, 800)
            } finally {
                film.release()
            }
        }
        "pdf" -> open()?.let { file ->
            PdfRenderer(file).use { pdf ->
                pdf.openPage(0).use { page ->
                    createBitmap(600, (600L * page.height / page.width).toInt().coerceIn(1, 1200)).also {
                        it.eraseColor(Color.WHITE)
                        page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    }
                }
            }
        }
        else -> null
    }

    /** On white, since a JPEG can't be seen through */
    private fun Bitmap.fit(most: Int): Bitmap {
        val scale = minOf(1f, most.toFloat() / maxOf(width, height))
        val small = createBitmap((width * scale).toInt().coerceAtLeast(1), (height * scale).toInt().coerceAtLeast(1))
        Canvas(small).apply {
            drawColor(Color.WHITE)
            drawBitmap(this@fit, null, android.graphics.Rect(0, 0, small.width, small.height), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
        }
        return small
    }

    companion object {
        val PICTURES = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif")
        val FILMS = setOf("mp4", "m4v", "mov", "webm", "mkv", "3gp")
        fun canDraw(type: String) = type in PICTURES || type in FILMS || type == "pdf"
    }
}
