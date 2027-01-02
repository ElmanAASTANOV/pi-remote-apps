package dev.piremote.bulud.sync

/** What the server has */
data class Remote(
    val id: String,
    val parentId: String?,
    val name: String,
    val contentId: String,
    val size: Long,
    val isFolder: Boolean,
)

/** What the phone has. Paths look like "Work/Plans/a.txt". */
data class Local(val path: String, val size: Long, val modifiedAt: Long, val isFolder: Boolean)

/** What both had after the last sync */
data class Known(
    val id: String,
    val path: String,
    /** On the server. The phone may need another one, without a ":" for example. */
    val name: String,
    val contentId: String,
    val size: Long,
    val modifiedAt: Long,
    val isFolder: Boolean,
    /** False: somebody deleted it on the phone, and it only stays on the server */
    val isHere: Boolean = true,
)

enum class Direction(val downloads: Boolean, val uploads: Boolean) {
    BOTH(true, true),
    FROM_SERVER(true, false),
    TO_SERVER(false, true),
}

sealed interface Action {
    /** Somebody moved or renamed it on the server */
    data class MoveHere(val known: Known, val from: String, val to: String, val name: String) : Action
    data class CreateFolderHere(val remote: Remote, val path: String) : Action
    data class CreateFolderThere(val path: String) : Action
    /** Somebody moved or renamed it on the phone */
    data class MoveThere(val known: Known, val path: String) : Action
    data class TrashThere(val known: Known) : Action
    data class Download(val remote: Remote, val path: String) : Action
    /** Both have it, but nobody knows yet whether it is the same */
    data class Compare(val remote: Remote, val path: String) : Action
    data class Upload(val path: String) : Action
    data class UploadVersion(val known: Known, val path: String) : Action
    /** Changed on both sides: the phone's file gets another name */
    data class KeepBoth(val remote: Remote, val path: String) : Action
    data class DeleteHere(val known: Known, val path: String) : Action
    /** Only for our own notes */
    data class Remember(val known: Known) : Action
    data class Forget(val known: Known) : Action
}

/**
 * Compares the server, the phone and the last sync, and says what to do, in the
 * right order. Changes nothing by itself.
 *
 * @param excludedIds folders that the person does not want on this phone
 */
fun makePlan(
    remotes: List<Remote>,
    locals: List<Local>,
    knowns: List<Known>,
    direction: Direction = Direction.BOTH,
    deletesThere: Boolean = false,
    excludedIds: Set<String> = emptySet(),
): List<Action> {
    val wanted = layOut(remotes.filter { it.id !in excludedIds }, knowns)
    val localByPath = locals.associateBy { it.path }
    val knownById = knowns.associateBy { it.id }
    val knownPaths = knowns.filter { it.isHere }.mapTo(HashSet()) { it.path }
    val remoteIds = remotes.mapTo(HashSet()) { it.id }

    // The same size and the same time under a new name: somebody moved it here
    val newFiles = locals.filter { !it.isFolder && it.path !in knownPaths }.toMutableList()
    val movedHere = HashMap<String, Local>()
    if (direction.uploads) {
        for (known in knowns) {
            if (!known.isHere || known.isFolder || known.path in localByPath || known.id !in wanted) continue
            val same = newFiles.filter { it.size == known.size && it.modifiedAt == known.modifiedAt }
            if (same.size == 1) {
                movedHere[known.id] = same[0]
                newFiles -= same[0]
            }
        }
    }

    val moves = mutableListOf<Action.MoveHere>()
    /** Where something is once the moves so far are done */
    fun now(path: String) = moves.fold(path) { current, move ->
        when {
            current == move.from -> move.to
            current.startsWith("${move.from}/") -> move.to + current.removePrefix(move.from)
            else -> current
        }
    }

    val folders = mutableListOf<Action>()
    val notes = mutableListOf<Action>()
    val trashed = LinkedHashMap<String, Known>()
    val files = mutableListOf<Action>()
    val taken = HashSet<String>()

    for ((remote, path) in wanted.values) {
        val known = knownById[remote.id]
        val local = known?.takeIf { it.isHere }?.let { localByPath[it.path] }

        if (known == null || !known.isHere) {
            val there = localByPath[path]?.takeIf { path !in knownPaths && it.isFolder == remote.isFolder }
            if (there != null) taken += path
            when {
                there == null && known != null -> {} // deleted here before
                remote.isFolder && there != null -> notes += Action.Remember(remote.at(path, 0))
                there != null -> files += Action.Compare(remote, path)
                !direction.downloads -> {}
                remote.isFolder -> folders += Action.CreateFolderHere(remote, path)
                else -> files += Action.Download(remote, path)
            }
            continue
        }

        val moved = movedHere[remote.id]
        if (local == null) {
            when {
                moved != null -> files += Action.MoveThere(known, moved.path)
                deletesThere && direction.uploads -> {
                    // A folder takes along everything inside
                    if (remote.parentId !in trashed) files += Action.TrashThere(known)
                    trashed[remote.id] = known
                }
                else -> notes += Action.Remember(known.copy(isHere = false))
            }
            continue
        }

        var current = now(known.path)
        if (current != path && direction.downloads) {
            moves += Action.MoveHere(known, current, path, remote.name)
            current = path
        }
        if (remote.isFolder) continue
        val isChangedThere = remote.contentId != known.contentId
        val isChangedHere = local.isChanged(known)
        when {
            isChangedThere && isChangedHere -> when (direction) {
                Direction.TO_SERVER -> files += Action.UploadVersion(known.copy(contentId = remote.contentId), current)
                else -> files += Action.KeepBoth(remote, current)
            }
            isChangedThere -> if (direction.downloads) files += Action.Download(remote, current)
            isChangedHere -> if (direction.uploads) files += Action.UploadVersion(known, current)
        }
    }

    // What the server no longer has, or what the person no longer wants here
    val gone = mutableListOf<Action.DeleteHere>()
    for (known in knowns) {
        if (known.id in wanted) continue
        val local = localByPath[known.path]
        when {
            !known.isHere || local == null -> notes += Action.Forget(known)
            !direction.downloads -> {}
            local.isFolder -> gone += Action.DeleteHere(known, now(known.path))
            !local.isChanged(known) -> gone += Action.DeleteHere(known, now(known.path))
            known.id in remoteIds -> {} // left out, but with changes: stays as it is
            else -> { // somebody still works on it here
                notes += Action.Forget(known)
                if (direction.uploads) files += Action.Upload(now(known.path))
            }
        }
    }

    if (direction.uploads) {
        for (local in locals) {
            if (local.path in knownPaths || local.path in taken) continue
            if (local.isFolder) folders += Action.CreateFolderThere(now(local.path))
        }
        for (local in newFiles) if (local.path !in taken) files += Action.Upload(now(local.path))
    }

    val depth = { path: String -> path.count { it == '/' } }
    return moves +
        notes.filterIsInstance<Action.Forget>() +
        folders.sortedBy { if (it is Action.CreateFolderThere) depth(it.path) else -1 } +
        notes.filterIsInstance<Action.Remember>() +
        files.sortedBy { it is Action.Download || it is Action.Upload } +
        // First the files, then the empty folders from the inside out
        gone.sortedWith(compareBy({ it.known.isFolder }, { -depth(it.path) }))
}

fun Remote.at(path: String, modifiedAt: Long) = Known(id, path, name, contentId, size, modifiedAt, isFolder)

private fun Local.isChanged(known: Known) = size != known.size || modifiedAt != known.modifiedAt

/**
 * Gives each item a place on the phone, parents first. Two files on the server
 * may have the same name, and a phone does not tell "A" from "a".
 */
private fun layOut(remotes: List<Remote>, knowns: List<Known>): LinkedHashMap<String, Pair<Remote, String>> {
    val knownById = knowns.associateBy { it.id }
    val children = remotes.groupBy { it.parentId }
    val places = LinkedHashMap<String, Pair<Remote, String>>()

    fun place(folderId: String?, prefix: String) {
        val names = HashSet<String>()
        // Those that have a name already keep it
        fun nameOf(remote: Remote) = knownById[remote.id]?.takeIf { it.name == remote.name }?.path?.substringAfterLast('/')
        val inOrder = children[folderId].orEmpty().sortedWith(compareBy({ nameOf(it) == null }, { it.id }))
        for (remote in inOrder) {
            val name = makeUnique(nameOf(remote) ?: toLocalName(remote.name)) { names.add(it.lowercase()) }
            val path = prefix + name
            if (places.put(remote.id, remote to path) == null && remote.isFolder) place(remote.id, "$path/")
        }
    }
    place(null, "")
    return places
}

/** @param take returns false if somebody has the name */
fun makeUnique(name: String, take: (String) -> Boolean): String {
    if (take(name)) return name
    val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
    return generateSequence(2) { it + 1 }
        .map { "${name.take(dot)} ($it)${name.drop(dot)}" }
        .first(take)
}

/** Android refuses some letters, and the app skips names that start with a dot */
fun toLocalName(name: String): String {
    val clean = name.map { if (it in "\\/:*?\"<>|" || it < ' ') '_' else it }.joinToString("").trimEnd('.', ' ')
    return when {
        clean.isEmpty() -> "_"
        clean.startsWith('.') -> "_$clean"
        else -> clean
    }
}
