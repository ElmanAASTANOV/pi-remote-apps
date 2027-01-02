package dev.piremote.bulud.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

/** Everything about files. [Api] only carries it. */
class Files(private val api: Api) {
    class Folder(val items: List<Item>, val canEdit: Boolean, val path: List<Step>)

    // ---- lists

    /** @param id null: at the top */
    suspend fun folder(id: String?): Folder {
        val found = api.get<FolderAnswer>("folder/${id ?: 0}")
        return Folder(found.items.map { it.toItem(found.change, found.own) }, found.change, found.path)
    }

    suspend fun shared() = api.get<List<Row>>("shared").map { it.toItem(isOwn = false, isGiven = true) }
    suspend fun starred() = api.get<List<Row>>("starred").map { it.toItem() }
    suspend fun trashed() = api.get<List<Row>>("trash").map { it.toItem() }
    suspend fun find(id: String) = api.get<Row>("items/$id").toItem()

    /** By its name, in all folders and in what others share */
    suspend fun search(words: String): List<Item> = api.get<List<Row>>("search", "q" to words).map { row ->
        // Only the thing itself knows what one may do with something of somebody else
        row.toItem(canEdit = row.owner == null)
    }

    private class Listing(val owner: String, val tag: String, val items: List<Item>)
    private val one = Mutex()
    private var last: Listing? = null

    /**
     * Every file and folder of this person, in one answer. While nothing changes, Bulud only
     * says so, and this gives the same list again.
     * @param looks Bulud goes through its disk first, for what somebody put there without it
     * @param isFresh also with the newest stars, which are nothing new for the sync
     */
    suspend fun all(owner: String, looks: Boolean = false, isFresh: Boolean = false): List<Item> = one.withLock {
        withContext(Dispatchers.IO) {
            val known = last?.takeIf { it.owner == owner && !isFresh }
            val request = Request.Builder().url(api.url("all", "look" to 1.takeIf { looks }))
            if (known != null) request.header("If-None-Match", known.tag)
            api.http.newCall(request.build()).execute().use { response ->
                if (response.code == 304 && known != null) return@use known.items
                if (!response.isSuccessful) throw response.toError()
                val items = json.decodeFromString<List<Row>>(response.body.string()).map { it.toItem() }
                last = Listing(owner, response.header("ETag").orEmpty(), items)
                items
            }
        }
    }

    // ---- changes

    /** One that is there already under this name is fine too */
    suspend fun createFolder(name: String, parentId: String?): Item =
        api.post<Row>("folder", jsonOf("name" to name, "parent" to number(parentId), "any" to true)).toItem()

    suspend fun rename(id: String, name: String) { deed("rename", "id" to number(id), "name" to name) }
    /** @param folderId null: out of all folders */
    suspend fun move(ids: List<String>, folderId: String?) { deed("move", "ids" to ids.map(::number), "to" to number(folderId)) }
    suspend fun copy(ids: List<String>, folderId: String?) { deed("copy", "ids" to ids.map(::number), "to" to number(folderId)) }
    suspend fun trash(ids: List<String>) { deed("trash", "ids" to ids.map(::number)) }
    suspend fun restore(ids: List<String>) { deed("restore", "ids" to ids.map(::number)) }
    suspend fun deleteForever(ids: List<String>) { deed("delete", "ids" to ids.map(::number)) }
    suspend fun emptyTrash() { deed("empty") }
    suspend fun star(ids: List<String>, isOn: Boolean) { deed("star", "ids" to ids.map(::number), "on" to isOn) }
    /** Takes something of somebody else off one's own list */
    suspend fun dropShared(id: String) = api.change("DELETE", "shared/$id")

    private suspend fun deed(what: String, vararg more: Pair<String, Any?>): JsonElement = api.post("items", jsonOf("do" to what, *more))

    /**
     * Gives something another name, another folder, or both. Something else may have the name there
     * already, perhaps something that is not on this phone. Then it gets a number.
     * @return the name that it has now
     */
    suspend fun place(id: String, newName: String?, movesTo: Target?, oldName: String): String {
        val wanted = newName ?: oldName
        var current = oldName
        suspend fun call(name: String) {
            current = name
            rename(id, name)
        }
        if (newName != null) numbered(wanted) { call(it) }
        if (movesTo != null) {
            var isFirst = true
            numbered(current) {
                if (!isFirst) call(it)
                isFirst = false
                move(listOf(id), movesTo.folderId)
            }
        }
        return current
    }

    class Target(val folderId: String?)

    private suspend fun numbered(name: String, work: suspend (String) -> Unit) {
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        for (number in 1..50) {
            try {
                return work(if (number == 1) name else "${name.take(dot)} ($number)${name.drop(dot)}")
            } catch (error: ApiError) {
                if (error.word != "exists" || number == 50) throw error
            }
        }
    }

    // ---- sending

    /** What to send. It opens anew for each try. */
    class Source(val name: String, val size: Long, val changedAt: Long, val open: () -> InputStream)

    /** The file that gets a new version. [contentId] is what the new one is made from: if Bulud has another one by now, it says no. */
    class Old(val id: String, val contentId: String?)

    /**
     * Sends a file. A large one goes in parts. Bulud knows an unfinished one again by its name,
     * size and time, so after a broken connection it goes on where it was.
     * @return the file as it is now. If the name was taken, it has a number.
     */
    suspend fun upload(source: Source, parentId: String? = null, old: Old? = null, onProgress: (Long) -> Unit = {}): Item {
        if (source.size <= WHOLE_SIZE) return whole(source, parentId, old, onProgress)
        val start = when (old) {
            null -> jsonOf("parent" to number(parentId), "name" to source.name, "size" to source.size, "changed" to source.changedAt, "choice" to "both")
            else -> jsonOf("item" to number(old.id), "was" to old.contentId?.let(::changedAtOf), "size" to source.size, "changed" to source.changedAt)
        }
        val upload = api.post<Position>("uploads", start)
        var position = upload.have
        var failures = 0
        while (true) {
            val part = minOf(PART_SIZE, source.size - position)
            try {
                val sent = json.decodeFromString<Position>(api.send("PUT", api.url("uploads/${upload.id}", "at" to position), Part(source, position, part, onProgress)))
                sent.item?.let { return it.toItem() }
                position = sent.have
                failures = 0
            } catch (error: IOException) {
                currentCoroutineContext().ensureActive()
                val isFinal = error is SignedOut || error is ShorterFile || (error is ApiError && error.status < 500 && error.word !in setOf("gap", "taken"))
                if (isFinal || ++failures > 4) throw error
                delay(1000L * failures)
                position = try {
                    api.get<Position>("uploads/${upload.id}").have
                } catch (gone: ApiError) {
                    // All of it arrived, and only the answer did not
                    return findSent(source, parentId, old) ?: throw gone
                }
            }
            onProgress(position)
        }
    }

    private suspend fun findSent(source: Source, parentId: String?, old: Old?): Item? {
        if (old != null) return find(old.id).takeIf { it.size == source.size && it.contentId != old.contentId }
        return folder(parentId).items.filter { it.size == source.size && !it.isFolder && (source.changedAt <= 0 || it.changedAt == source.changedAt) }
            .firstOrNull { it.name == source.name || it.name.startsWith(source.name.substringBeforeLast('.')) }
    }

    private suspend fun whole(source: Source, parentId: String?, old: Old?, onProgress: (Long) -> Unit): Item {
        val url = when (old) {
            null -> api.url("new", "parent" to number(parentId), "name" to source.name, "changed" to source.changedAt.takeIf { it > 0 }, "choice" to "both")
            else -> api.url("items/${old.id}/content", "was" to old.contentId?.let(::changedAtOf))
        }
        return json.decodeFromString<Row>(api.send("PUT", url, Part(source, 0, source.size, onProgress))).toItem()
    }

    private class ShorterFile : IOException("The file got shorter")

    private class Part(val source: Source, val position: Long, val size: Long, val onProgress: (Long) -> Unit) : RequestBody() {
        override fun contentType() = "application/octet-stream".toMediaType()
        override fun contentLength() = size
        override fun writeTo(sink: BufferedSink) {
            source.open().use { input ->
                var toSkip = position
                while (toSkip > 0) {
                    val skipped = input.skip(toSkip)
                    if (skipped <= 0) throw ShorterFile()
                    toSkip -= skipped
                }
                val buffer = ByteArray(64 * 1024)
                var left = size
                while (left > 0) {
                    val count = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
                    if (count < 0) throw ShorterFile()
                    sink.write(buffer, 0, count)
                    left -= count
                    onProgress(position + size - left)
                }
            }
        }
    }

    // ---- getting

    /** Bulud compares "v" with what it has, for whoever reads a file in parts */
    fun address(item: Item, saves: Boolean = false): HttpUrl =
        api.url("items/${item.id}/content", "v" to item.changedAt.toString(36), "save" to 1.takeIf { saves })

    fun address(id: String, versionId: String): HttpUrl = api.url("items/$id/versions/$versionId")

    /** One file as it is, several files and folders as a zip */
    fun address(ids: List<String>, isSingleFile: Boolean): HttpUrl =
        if (isSingleFile) api.url("items/${ids.single()}/content", "save" to 1) else api.url("zip", "ids" to ids.joinToString(","))

    fun smallAddress(item: Item, width: Int = 400): HttpUrl =
        api.url("small/${item.id}", "w" to width, "v" to item.changedAt.toString(36))

    /** The newest one first */
    suspend fun versions(item: Item): List<Version> {
        val now = find(item.id)
        return listOf(Version(null, now.size, now.changedAt)) +
            api.get<List<VersionRow>>("items/${item.id}/versions").map { Version("${it.id}", it.size, it.changed, it.name?.ifEmpty { null } ?: it.username) }
    }

    suspend fun restoreVersion(id: String, versionId: String) = api.change("POST", "items/$id/versions/$versionId")
    suspend fun deleteVersion(id: String, versionId: String) = api.change("DELETE", "items/$id/versions/$versionId")

    suspend fun download(url: HttpUrl, target: File, size: Long? = null, onProgress: (Long) -> Unit = {}) {
        target.parentFile?.mkdirs()
        FileOutputStream(target).use {
            download(url, it, size, onProgress)
            withContext(Dispatchers.IO) { it.fd.sync() }
        }
    }

    /** @param size fails if another number of bytes arrives */
    suspend fun download(url: HttpUrl, output: OutputStream, size: Long? = null, onProgress: (Long) -> Unit = {}) = withContext(Dispatchers.IO) {
        api.http.newCall(Request.Builder().url(url).build()).execute().use { response ->
            if (!response.isSuccessful) throw response.toError()
            val input = response.body.byteStream()
            val buffer = ByteArray(128 * 1024)
            var done = 0L
            while (true) {
                ensureActive()
                val count = input.read(buffer)
                if (count < 0) break
                output.write(buffer, 0, count)
                done += count
                onProgress(done)
            }
            if (size != null && done != size) throw IOException("Only $done of $size bytes arrived")
        }
    }

    private fun number(id: String?): Long = id?.toLong() ?: 0

    private companion object {
        const val WHOLE_SIZE = 8L * 1024 * 1024
        const val PART_SIZE = 16L * 1024 * 1024
    }
}
