package dev.piremote.bulud.sync

import android.content.Context
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import dev.piremote.bulud.data.Previews
import dev.piremote.bulud.data.ApiError
import dev.piremote.bulud.data.Account
import dev.piremote.bulud.data.Database
import dev.piremote.bulud.data.Files
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Settings
import dev.piremote.bulud.data.SettingsStore
import dev.piremote.bulud.data.SignedOut
import dev.piremote.bulud.data.changedAtOf
import dev.piremote.bulud.data.t
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

data class SyncState(
    val isRunning: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    /** What goes on right now, like "Work/Plan.pdf" */
    val name: String? = null,
    val lastAt: Long = 0,
    val problem: Problem? = null,
    val failedCount: Int = 0,
    val question: Question? = null,
) {
    enum class Problem { NO_ACCESS, NO_SERVER, NO_SPACE, SERVER_FULL, SIGNED_OUT, OTHER }

    /** So many files would go at once that somebody has to say yes */
    data class Question(val countHere: Int, val countThere: Int)
}

/** Keeps one folder on the phone the same as "My files" on the server */
class SyncEngine(
    private val context: Context,
    private val account: Account,
    private val files: Files,
    private val previews: Previews,
    private val database: Database,
    private val settings: SettingsStore,
    /** Runs when files on the server may look different */
    private val onChange: () -> Unit,
) {
    val root = File(Environment.getExternalStorageDirectory(), "Bulud")
    private val unfinished = File(root, ".unfinished")
    private val lock = Mutex()
    private val photos = PhotoBackup(context, previews, files, database)
    private val current = MutableStateFlow(SyncState(lastAt = settings.lastSyncAt))
    val state: StateFlow<SyncState> = current
    @Volatile private var listTime = 0L
    @Volatile private var failures = 0

    /**
     * How long to wait before the next look, in milliseconds. A server that takes
     * long to answer, or does not answer at all, gets more time.
     */
    fun pause(minutes: Int): Long = maxOf(minutes * MINUTE, listTime * 20, minOf(failures, 5) * MINUTE)

    /**
     * @param isAsked somebody pressed the button, so mobile data is fine too
     * @param waits for a sync that runs already, because that one may miss the newest change
     */
    suspend fun run(isAsked: Boolean = false, isConfirmed: Boolean = false, waits: Boolean = false) = coroutineScope {
        // A job of its own: [alone] can end it, and whoever started it goes on
        val job = launch(Dispatchers.IO) { pass(isAsked, isConfirmed, waits) }
        job.join()
    }

    /** Ends what goes on, and lets nothing new begin until [work] is done. For another person, or another Bulud. */
    suspend fun <T> alone(hangUp: () -> Unit, work: suspend () -> T): T {
        isHeld = true
        try {
            running?.cancel()
            hangUp() // or a large file would go on until it is through
            return lock.withLock { work() }
        } finally {
            isHeld = false
        }
    }

    @Volatile private var isHeld = false
    @Volatile private var running: Job? = null

    private suspend fun pass(isAsked: Boolean, isConfirmed: Boolean, waits: Boolean) {
        val wanted = settings.all.value
        if (account.person.value == null || !(wanted.syncs || wanted.savesPhotos)) return
        if (!isAsked && wanted.onlyWifi && isMetered()) return
        if (waits) lock.lock() else if (!lock.tryLock()) return
        try {
            running = currentCoroutineContext()[Job]
            if (isHeld) return
            current.value = SyncState(isRunning = true, lastAt = current.value.lastAt)
            if (!hasStorageAccess(context)) return finish(SyncState.Problem.NO_ACCESS)
            if (Environment.getExternalStorageState() != Environment.MEDIA_MOUNTED) return finish(SyncState.Problem.OTHER)
            // What somebody puts on the disk without Bulud comes to light only when Bulud looks there. That costs it some work.
            val looks = isAsked || System.currentTimeMillis() - settings.lastLookAt !in 0..LOOK_EVERY
            var own = readServer(looks)
            if (looks) settings.lastLookAt = System.currentTimeMillis()
            // A photo that does not go through must not hold up the folder
            val photoProblem = if (wanted.savesPhotos) runCatching { photos.run(own, wanted.savesVideos, bringsEdits = !wanted.syncs || wanted.direction.downloads, ::show) }.exceptionOrNull() else null
            if (photoProblem is CancellationException) throw photoProblem
            // Many photos take long, and then that list is old
            if (current.value.total > 0) own = readServer()
            current.update { it.copy(done = 0, total = 0, name = null) }
            if (wanted.syncs && !Pass(wanted, isConfirmed, own).run()) return
            if (photoProblem != null) throw photoProblem
            settings.lastSyncAt = System.currentTimeMillis()
            finish(null)
        } catch (error: CancellationException) {
            current.update { it.copy(isRunning = false, name = null) }
            throw error
        } catch (error: Throwable) {
            finish(toProblem(error))
        } finally {
            running = null
            lock.unlock()
        }
    }

    /** Not while a sync runs, because both change the same notes */
    suspend fun forgetPhotos() = withContext(Dispatchers.IO) { lock.withLock { database.forgetPhotos() } }

    private fun show(done: Int, total: Int, name: String) =
        current.update { it.copy(done = done, total = total, name = name) }

    private fun finish(problem: SyncState.Problem?) {
        failures = if (problem == SyncState.Problem.NO_SERVER) failures + 1 else 0
        current.update { it.copy(isRunning = false, lastAt = settings.lastSyncAt, name = null, problem = problem) }
    }

    private suspend fun readServer(looks: Boolean = false): List<Item> {
        val start = SystemClock.elapsedRealtime()
        val person = account.person.value ?: throw SignedOut()
        return files.all(person.owner, looks).also { if (!looks) listTime = SystemClock.elapsedRealtime() - start }
    }

    private fun toProblem(error: Throwable) = when {
        error is SignedOut -> SyncState.Problem.SIGNED_OUT
        error is NoSpace -> SyncState.Problem.NO_SPACE
        error is ApiError && error.word in FULL -> SyncState.Problem.SERVER_FULL
        error is ApiError && error.status < 500 -> SyncState.Problem.OTHER
        error is IOException -> SyncState.Problem.NO_SERVER
        else -> SyncState.Problem.OTHER
    }

    private fun isMetered() = context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered

    private inner class Pass(private val wanted: Settings, private val isConfirmed: Boolean, private val own: List<Item>) {
        private val changedAt = HashMap<String, Long>()
        private val folderIds = HashMap<String, String>()
        private val newPaths = mutableListOf<String>()

        /** @return false if somebody has to answer a question first */
        suspend fun run(): Boolean {
            // Somebody took the whole folder away. That must not empty the server.
            if (!root.isDirectory && database.known().isNotEmpty()) {
                database.known().forEach { database.forget(it.id) }
            }
            unfinished.mkdirs()
            unfinished.listFiles()?.forEach { it.delete() }

            val remotes = own.map {
                changedAt[it.id] = it.changedAt
                it.toRemote()
            }
            val knowns = database.known()
            val plan = makePlan(remotes, readPhone(), knowns, wanted.direction, wanted.deletesThere, wanted.excludedIds + PhotoBackup.idsOf(database))
            val question = tooMany(plan, knowns, remotes)
            if (question != null && !isConfirmed) {
                current.update { it.copy(isRunning = false, name = null, question = question) }
                return false
            }

            knowns.filter { it.isFolder && it.isHere }.forEach { folderIds[it.path] = it.id }
            val work = plan.count { it !is Action.Remember && it !is Action.Forget }
            var done = 0
            var failures = 0
            var problem: Exception? = null
            for (action in plan) {
                if (action !is Action.Remember && action !is Action.Forget) show(done++, work, nameOf(action))
                try {
                    carryOut(action)
                    failures = 0
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    current.update { it.copy(failedCount = it.failedCount + 1) }
                    problem = problem ?: error
                    // Without a server, or without space, the rest would fail as well
                    if (error is SignedOut || error is NoSpace || (error is IOException && error !is ApiError && ++failures >= 3)) throw error
                }
            }
            if (newPaths.isNotEmpty()) MediaScannerConnection.scanFile(context, newPaths.toTypedArray(), null, null)
            if (work > 0) onChange()
            // Somebody else changed the same file in between: the next pass sees it
            if (problem != null && (problem as? ApiError)?.word != "changed") throw problem
            return true
        }

        private fun readPhone(): List<Local> = root.walkTopDown()
            .onEnter { it == root || !it.name.startsWith('.') }
            .filter { it != root && !it.name.startsWith('.') }
            .map { it.toLocal() }
            .toList()

        private fun File.toLocal() = Local(
            path = relativeTo(root).path,
            size = if (isDirectory) 0 else length(),
            modifiedAt = if (isDirectory) 0 else lastModified(),
            isFolder = isDirectory,
        )

        private fun tooMany(plan: List<Action>, knowns: List<Known>, remotes: List<Remote>): SyncState.Question? {
            val onServer = remotes.mapTo(HashSet()) { it.id }
            val here = plan.count { it is Action.DeleteHere && !it.known.isFolder && it.known.id !in onServer }
            val trashed = plan.filterIsInstance<Action.TrashThere>().map { it.known }
            val there = knowns.count { known -> !known.isFolder && trashed.any { it.id == known.id || (it.isFolder && known.path.startsWith("${it.path}/")) } }
            val limit = maxOf(MANY, knowns.count { !it.isFolder } / 2)
            return SyncState.Question(here, there).takeIf { here > limit || there > limit }
        }

        private fun nameOf(action: Action): String = when (action) {
            is Action.CreateFolderHere -> action.path
            is Action.CreateFolderThere -> action.path
            is Action.MoveHere -> action.to
            is Action.MoveThere -> action.path
            is Action.TrashThere -> action.known.path
            is Action.Download -> action.path
            is Action.Compare -> action.path
            is Action.Upload -> action.path
            is Action.UploadVersion -> action.path
            is Action.KeepBoth -> action.path
            is Action.DeleteHere -> action.path
            is Action.Remember, is Action.Forget -> ""
        }

        private suspend fun carryOut(action: Action) {
            when (action) {
                is Action.MoveHere -> moveHere(action)
                is Action.CreateFolderHere -> {
                    val folder = File(root, action.path)
                    if (!folder.isDirectory && !folder.mkdirs()) throw IOException("No new folder ${action.path}")
                    remember(action.remote.at(action.path, 0))
                }
                is Action.CreateFolderThere -> {
                    val name = action.path.substringAfterLast('/')
                    val item = files.createFolder(name, parentOf(action.path))
                    remember(Known(item.id, action.path, item.name, item.id, 0, 0, true))
                }
                is Action.MoveThere -> moveThere(action)
                is Action.TrashThere -> {
                    files.trash(listOf(action.known.id))
                    database.known().filter { it.id == action.known.id || it.path.startsWith("${action.known.path}/") }
                        .forEach { database.forget(it.id) }
                }
                is Action.Download -> download(action.remote, action.path)
                is Action.Compare -> compare(action.remote, action.path)
                is Action.Upload -> upload(action.path)
                is Action.UploadVersion -> uploadVersion(action.known, action.path)
                is Action.KeepBoth -> keepBoth(action.remote, action.path)
                is Action.DeleteHere -> deleteHere(action)
                is Action.Remember -> remember(action.known)
                is Action.Forget -> database.forget(action.known.id)
            }
        }

        private fun remember(known: Known) {
            database.remember(known)
            if (known.isFolder && known.isHere) folderIds[known.path] = known.id
        }

        /** null: at the top */
        private fun parentOf(path: String): String? {
            if ('/' !in path) return null
            val parent = path.substringBeforeLast('/')
            return folderIds[parent] ?: throw Unready("The folder $parent is not on the server yet")
        }

        private fun moveHere(action: Action.MoveHere) {
            val (known, from, to, name) = action
            val target = File(root, to)
            // Only "a" and "A" may be the same place
            if (target.exists() && !from.equals(to, ignoreCase = true)) throw Unready("$to is there already")
            target.parentFile?.mkdirs()
            if (!File(root, from).renameTo(target)) throw Unready("Could not move $from")
            database.movePaths(from, to)
            for (path in folderIds.keys.filter { it == from || it.startsWith("$from/") }) {
                folderIds[to + path.removePrefix(from)] = folderIds.remove(path)!!
            }
            if (!known.isFolder) newPaths += target.path
            database.remember(known.copy(path = to, name = name))
        }

        private suspend fun moveThere(action: Action.MoveThere) {
            val (known, path) = action
            val name = path.substringAfterLast('/')
            val isRenamed = name != known.path.substringAfterLast('/')
            val isMoved = path.substringBeforeLast('/', "") != known.path.substringBeforeLast('/', "")
            val newName = files.place(known.id, name.takeIf { isRenamed }, if (isMoved) Files.Target(parentOf(path)) else null, known.name)
            remember(known.copy(path = path, name = newName))
        }

        private suspend fun fetch(remote: Remote): File {
            if (root.usableSpace < remote.size + SPARE_SPACE) throw NoSpace()
            val part = File(unfinished, remote.id)
            files.download(files.address(remote.toItem()), part, remote.size)
            return part
        }

        private suspend fun download(remote: Remote, path: String) {
            val target = File(root, path)
            val before = target.takeIf { it.exists() }?.toLocal()
            val known = database.known().find { it.id == remote.id }
            val part = fetch(remote)
            // Somebody may have worked on it while the new one came in
            val now = target.takeIf { it.exists() }?.toLocal()
            val isUntouched = now == before && (now == null || (known != null && now.size == known.size && now.modifiedAt == known.modifiedAt))
            if (!isUntouched) {
                part.delete()
                return // the next pass keeps both
            }
            put(part, target, remote, path)
        }

        private fun put(part: File, target: File, remote: Remote, path: String) {
            val time = changedAt[remote.id]?.takeIf { it > 0 }
            target.parentFile?.mkdirs()
            replace(target, part, time ?: part.lastModified())
            remember(remote.at(path, target.lastModified()))
            newPaths += target.path
        }

        private suspend fun compare(remote: Remote, path: String) {
            val target = File(root, path)
            val local = target.toLocal()
            if (local.size == remote.size) {
                val part = fetch(remote)
                val isSame = hasSameBytes(part, target)
                part.delete()
                if (isSame) return remember(remote.at(path, local.modifiedAt))
            }
            if (wanted.direction == Direction.TO_SERVER) uploadVersion(remote.at(path, 0), path)
            else keepBoth(remote, path)
        }

        /** What the person did on the phone gets a name of its own */
        private suspend fun keepBoth(remote: Remote, path: String) {
            val target = File(root, path)
            val dot = target.name.lastIndexOf('.').takeIf { it > 0 } ?: target.name.length
            val own = "${target.name.take(dot)} (${t("from the phone", "vom Handy", "telefondan")})${target.name.drop(dot)}"
            val name = makeUnique(own) { !File(target.parentFile, it).exists() }
            val copy = File(target.parentFile, name)
            val part = fetch(remote)
            if (!target.renameTo(copy)) throw IOException("Could not rename $path")
            put(part, target, remote, path)
            if (wanted.direction.uploads) upload(copy.relativeTo(root).path)
        }

        private suspend fun send(file: File, local: Local, parentId: String?, old: Files.Old?): Item {
            val item = files.upload(Files.Source(file.name, local.size, local.modifiedAt) { file.inputStream() }, parentId, old)
            previews.send(item) { ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY) }
            return item
        }

        private suspend fun upload(path: String) {
            val file = File(root, path)
            if (!file.exists()) return
            // From before the upload: a change during it then counts as new
            val local = file.toLocal()
            val item = send(file, local, parentOf(path), null)
            remember(Known(item.id, path, item.name, item.contentId, local.size, local.modifiedAt, false))
        }

        private suspend fun uploadVersion(known: Known, path: String) {
            val file = File(root, path)
            if (!file.exists()) return
            val local = file.toLocal()
            val item = send(file, local, null, Files.Old(known.id, known.contentId))
            remember(known.copy(path = path, contentId = item.contentId, size = local.size, modifiedAt = local.modifiedAt))
        }

        private fun deleteHere(action: Action.DeleteHere) {
            val file = File(root, action.path)
            // A folder only goes when it is empty
            val isUntouched = action.known.isFolder || !file.exists() || file.toLocal().let { it.size == action.known.size && it.modifiedAt == action.known.modifiedAt }
            if (!isUntouched) return
            file.delete()
            database.forget(action.known.id)
            newPaths += file.path
        }
    }

    /** One file has to wait. It says nothing about the others. */
    private class Unready(message: String) : RuntimeException(message)

    private companion object {
        val FULL = setOf("full", "disk")
        const val MANY = 20
        const val MINUTE = 60_000L
        const val LOOK_EVERY = 60 * MINUTE
    }
}

class NoSpace : IOException("The phone is full")

/** Stays free on the phone */
const val SPARE_SPACE = 500L * 1024 * 1024

fun Item.toRemote() = Remote(id, parentId, name, contentId, size, isFolder)
private fun Remote.toItem() = Item(id, name, isFolder, size, changedAtOf(contentId) ?: 0, parentId)

/** Puts a finished file in its place in one step */
fun replace(target: File, part: File, time: Long) {
    part.setLastModified(time)
    if (!part.renameTo(target)) throw IOException("Could not save ${target.name}")
    // Otherwise the gallery notes the time of the file that was there before
    target.setLastModified(time)
}

fun hasSameBytes(a: File, b: File) =
    a.inputStream().buffered().use { one -> b.inputStream().buffered().use { two -> hasSameBytes(one, two) } }

fun hasSameBytes(a: java.io.InputStream, b: java.io.InputStream): Boolean {
    while (true) {
        val one = a.read()
        if (one != b.read()) return false
        if (one < 0) return true
    }
}
