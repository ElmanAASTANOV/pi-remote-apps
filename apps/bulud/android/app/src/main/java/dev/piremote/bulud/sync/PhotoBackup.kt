package dev.piremote.bulud.sync

import android.content.ContentUris
import android.content.Context
import android.media.MediaScannerConnection
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import dev.piremote.bulud.data.ApiError
import dev.piremote.bulud.data.Database
import dev.piremote.bulud.data.Files
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Previews
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.coroutines.resume

/**
 * Sends new pictures of the camera to "My files". Never deletes one. What
 * somebody edits on the server comes back to the gallery.
 */
class PhotoBackup(
    private val context: Context,
    private val previews: Previews,
    private val files: Files,
    private val database: Database,
) {
    private class Photo(val id: Long, val path: String, val name: String)

    suspend fun run(own: List<Item>, withVideos: Boolean, bringsEdits: Boolean, onProgress: (done: Int, total: Int, name: String) -> Unit) {
        val saved = database.savedPhotos()
        val photos = find(withVideos).filter { it.id !in saved && File(it.path).exists() }
        if (photos.isEmpty() && saved.isEmpty()) return

        // After a new installation, the server has most of them already, some with a number after their name
        val there = own.filter { !it.isFolder }
        val byName = there.associate { (it.name to it.size) to it.id }
        val byTime = there.associate { (it.changedAt to it.size) to it.id }
        photos.forEachIndexed { index, photo ->
            onProgress(index, photos.size, photo.name)
            val file = File(photo.path)
            val (size, changedAt) = file.length() to file.lastModified()
            val id = byName[photo.name to size] ?: byTime[changedAt to size] ?: run {
                val item = files.upload(Files.Source(photo.name, size, changedAt) { file.inputStream() })
                previews.send(item) { ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY) }
                item.id
            }
            database.savePhoto(photo.id, id)
        }
        if (bringsEdits) bringEdits(own, onProgress)
    }

    private suspend fun bringEdits(own: List<Item>, onProgress: (done: Int, total: Int, name: String) -> Unit) {
        val items = own.associateBy { it.id }
        val saved = database.savedPhotos()
        val changed = find(withVideos = true).mapNotNull { photo ->
            val item = items[saved[photo.id]] ?: return@mapNotNull null
            val file = File(photo.path)
            (photo to item).takeIf { file.exists() && file.length() != item.size }
        }
        var problem: ApiError? = null
        changed.forEachIndexed { index, (photo, item) ->
            onProgress(index, changed.size, photo.name)
            try {
                bringEdit(File(photo.path), item)
            } catch (error: ApiError) {
                problem = problem ?: error // the others may still work
            }
        }
        problem?.let { throw it }
    }

    /** Only if the server still has the very picture that would go. One that somebody edited here stays. */
    private suspend fun bringEdit(photo: File, item: Item) {
        val size = photo.length()
        val changedAt = photo.lastModified()
        val old = files.versions(item).filter { it.id != null && it.size == size }
        if (old.isEmpty()) return
        if (photo.parentFile!!.usableSpace < maxOf(size, item.size) + SPARE_SPACE) throw NoSpace()

        // Next to the photo, so that the new one takes its place in one step
        val part = File(photo.parentFile, ".bulud-${item.id}")
        try {
            val isOnServer = old.any { version ->
                files.download(files.address(item.id, version.id!!), part, version.size)
                hasSameBytes(part, photo)
            }
            if (!isOnServer) return
            files.download(files.address(item), part, item.size)
            if (photo.length() != size || photo.lastModified() != changedAt) return
            // Keeps its place among the others. Yet with the very same time, a gallery may go on showing the old one.
            replace(photo, part, changedAt + 2000)
        } finally {
            part.delete()
        }
        scan(photo)?.let { database.savePhoto(it, item.id) }
    }

    /** @return the id in the gallery, which may be a new one */
    private suspend fun scan(photo: File): Long? = withTimeoutOrNull(20_000) {
        suspendCancellableCoroutine { waiting ->
            MediaScannerConnection.scanFile(context, arrayOf(photo.path), null) { _, address ->
                waiting.resume(address?.let(ContentUris::parseId))
            }
        }
    }

    private fun find(withVideos: Boolean): List<Photo> {
        val columns = arrayOf(
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.DATA,
            MediaStore.Files.FileColumns.DISPLAY_NAME,
        )
        val types = listOfNotNull(
            MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE,
            MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.takeIf { withVideos },
        )
        val filter = "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (${types.joinToString()}) AND ${MediaStore.Files.FileColumns.RELATIVE_PATH} LIKE 'DCIM/%'"
        val order = "${MediaStore.Files.FileColumns.DATE_ADDED} DESC"
        val cursor = context.contentResolver.query(MediaStore.Files.getContentUri("external"), columns, filter, null, order)
        return cursor?.use {
            buildList {
                while (it.moveToNext()) {
                    add(Photo(it.getLong(0), it.getString(1) ?: continue, it.getString(2) ?: continue))
                }
            }
        }.orEmpty()
    }

    companion object {
        /** The phone has these pictures already, so the sync leaves them out */
        fun idsOf(database: Database): Set<String> {
            val synced = database.known().mapTo(HashSet()) { it.id }
            return database.savedPhotos().values.filterTo(HashSet()) { it !in synced }
        }
    }
}
