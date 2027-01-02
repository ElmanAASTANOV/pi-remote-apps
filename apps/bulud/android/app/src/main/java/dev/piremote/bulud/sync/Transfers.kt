package dev.piremote.bulud.sync

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import dev.piremote.bulud.data.ApiError
import dev.piremote.bulud.data.Database
import dev.piremote.bulud.data.Files
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Previews
import dev.piremote.bulud.data.Transfer
import dev.piremote.bulud.data.Transfer.State
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID

/** Uploads and downloads that somebody asked for. They go on when the app closes. */
class Transfers(
    private val context: Context,
    private val files: Files,
    private val previews: Previews,
    private val database: Database,
    private val onChange: () -> Unit,
) {
    private val current = MutableStateFlow(database.transfers())
    val all: StateFlow<List<Transfer>> = current

    /** How many bytes went through, by the id of the transfer */
    private val sizes = MutableStateFlow(emptyMap<Long, Long>())
    val progress: StateFlow<Map<Long, Long>> = sizes

    private val lock = Mutex()
    private val outbox = File(context.filesDir, "outbox")

    class Pick(val uri: Uri, val name: String, val size: Long, val changedAt: Long = 0)

    /** Name and size of what somebody chose. Some apps only lend a file for a moment, so it takes a copy of those. */
    suspend fun look(uri: Uri, isLent: Boolean): Pick = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "file"
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst()) {
                it.getString(0)?.let { found -> name = found }
                if (!it.isNull(1)) size = it.getLong(1)
            }
        }
        // Not every app tells. Then Bulud takes the time of the upload.
        val changedAt = runCatching {
            resolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_LAST_MODIFIED), null, null, null)?.use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else 0 }
        }.getOrNull() ?: 0
        val isOurs = !isLent && runCatching {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }.isSuccess
        if (isOurs && size >= 0) return@withContext Pick(uri, name, size, changedAt)

        val copy = File(outbox.apply { mkdirs() }, UUID.randomUUID().toString())
        val input = resolver.openInputStream(uri) ?: throw IOException("Could not read $name")
        input.use { from -> copy.outputStream().use { from.copyTo(it) } }
        Pick(Uri.fromFile(copy), name, copy.length(), changedAt)
    }

    fun upload(pick: Pick, folderId: String?, replaced: String? = null) = add(
        Transfer(0, isUpload = true, name = pick.name, size = pick.size, source = pick.uri.toString(), folderId = folderId, fileId = replaced, changedAt = pick.changedAt),
    )

    /** One file as it is, several files and folders as a zip */
    fun download(items: List<Item>) {
        val single = items.singleOrNull()?.takeIf { !it.isFolder }
        val name = single?.name ?: "${items.singleOrNull()?.name ?: "Bulud"}.zip"
        add(Transfer(0, isUpload = false, name = name, size = single?.size ?: -1, source = items.joinToString(",") { it.id }))
    }

    private fun add(transfer: Transfer) {
        val saved = database.save(transfer)
        current.update { it + saved }
        Work.transfer(context)
    }

    fun retry(transfer: Transfer) {
        change(transfer.copy(state = State.WAITING))
        Work.transfer(context)
    }

    fun remove(transfer: Transfer) {
        database.deleteTransfer(transfer.id)
        current.update { all -> all.filter { it.id != transfer.id } }
        forgetSource(transfer)
    }

    /** For another person, or another Bulud */
    suspend fun forgetAll() {
        current.value.forEach(::remove) // which also ends the one on its way
        lock.withLock { }
    }

    fun removeDone() = current.value.filter { it.state == State.DONE }.forEach(::remove)

    private fun change(transfer: Transfer) {
        // Somebody may have taken it off the list in the meantime
        if (current.value.none { it.id == transfer.id }) return
        database.save(transfer)
        current.update { all -> all.map { if (it.id == transfer.id) transfer else it } }
    }

    private fun forgetSource(transfer: Transfer) {
        if (!transfer.isUpload) return
        val uri = Uri.parse(transfer.source)
        if (uri.scheme == "file") File(uri.path!!).delete()
        else runCatching { context.contentResolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    }

    /** @return false if the server is away and the rest has to wait */
    suspend fun work(onStep: suspend (Transfer) -> Unit): Boolean = lock.withLock {
        // The phone may have stopped the app in the middle of one
        current.value.filter { it.state == State.RUNNING }.forEach { change(it.copy(state = State.WAITING)) }
        while (true) {
            val next = current.value.firstOrNull { it.state == State.WAITING } ?: return true
            change(next.copy(state = State.RUNNING))
            onStep(next)
            try {
                val result = if (next.isUpload) send(next) else fetch(next)
                change(next.copy(state = State.DONE, result = result))
                if (next.isUpload) {
                    forgetSource(next)
                    onChange()
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                val isAway = error is IOException && error !is ApiError
                change(currentOf(next).copy(state = if (isAway) State.WAITING else State.FAILED, result = (error as? ApiError)?.word))
                if (isAway) return false
            } finally {
                sizes.update { it - next.id }
            }
        }
        @Suppress("UNREACHABLE_CODE")
        true
    }

    private fun currentOf(transfer: Transfer) = current.value.find { it.id == transfer.id } ?: transfer

    private fun progressOf(transfer: Transfer): (Long) -> Unit = { done ->
        if (current.value.none { it.id == transfer.id }) throw CancellationExceptionByPerson()
        sizes.update { it + (transfer.id to done) }
    }

    /** Somebody took this one off the list. The others go on. */
    private class CancellationExceptionByPerson : RuntimeException()

    private suspend fun send(transfer: Transfer): String {
        val uri = Uri.parse(transfer.source)
        val source = Files.Source(transfer.name, transfer.size, transfer.changedAt) {
            context.contentResolver.openInputStream(uri) ?: throw IOException("Could not read ${transfer.name}")
        }
        val item = files.upload(source, transfer.folderId, transfer.fileId?.let { Files.Old(it, null) }, progressOf(transfer))
        previews.send(item) { context.contentResolver.openFileDescriptor(uri, "r") }
        return item.id
    }

    private suspend fun fetch(transfer: Transfer): String = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, toLocalName(transfer.name))
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("No place to save")
        try {
            val address = files.address(transfer.source.split(','), isSingleFile = transfer.size >= 0)
            resolver.openOutputStream(uri)!!.use {
                files.download(address, it, transfer.size.takeIf { size -> size >= 0 }, progressOf(transfer))
            }
            resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            uri.toString()
        } catch (error: Throwable) {
            resolver.delete(uri, null, null)
            throw error
        }
    }
}
