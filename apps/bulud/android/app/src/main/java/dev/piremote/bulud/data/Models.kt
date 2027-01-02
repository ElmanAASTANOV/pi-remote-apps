package dev.piremote.bulud.data

import kotlinx.serialization.Serializable

/** A file or folder, as this person sees it */
data class Item(
    val id: String,
    val name: String,
    val isFolder: Boolean,
    val size: Long = 0,
    val changedAt: Long = 0,
    /** null: at the top */
    val parentId: String? = null,
    val isStarred: Boolean = false,
    val isShared: Boolean = false,
    val hasLink: Boolean = false,
    /** How many things are in the folder */
    val count: Int? = null,
    /** Somebody else, who shares it */
    val owner: Person? = null,
    /** The folders above, like "Work / Plans" */
    val way: String = "",
    val canEdit: Boolean = true,
    val isOwn: Boolean = true,
    /** Others shared this very thing, not a folder above it */
    val isGiven: Boolean = false,
    val trashedAt: Long? = null,
) {
    val type = if (isFolder) "folder" else name.substringAfterLast('.', "").lowercase()
    /** Changes with each saved version */
    val contentId get() = if (isFolder) id else contentIdOf(changedAt, size)
}

fun contentIdOf(changedAt: Long, size: Long) = "$changedAt-$size"
fun changedAtOf(contentId: String): Long? = contentId.substringBefore('-').toLongOrNull()

/** As Bulud sends it */
@Serializable
data class Row(
    val id: Long,
    val name: String,
    val dir: Boolean = false,
    val size: Long = 0,
    val changed: Long = 0,
    val parent: Long = 0,
    val star: Boolean = false,
    val shared: Int = 0,
    val count: Int? = null,
    val owner: Person? = null,
    val way: String = "",
    val change: Boolean? = null,
    val own: Boolean? = null,
    val gone: Long? = null,
) {
    fun toItem(canEdit: Boolean = change ?: true, isOwn: Boolean = own ?: (owner == null), isGiven: Boolean = false) = Item(
        id.toString(), name, dir, size, changed, parent.takeIf { it != 0L }?.toString(), star, shared and 1 != 0, shared and 2 != 0,
        count, owner, way, canEdit, isOwn, isGiven, gone,
    )
}

@Serializable
data class Step(val id: Long, val name: String)

@Serializable
data class FolderAnswer(val path: List<Step> = emptyList(), val change: Boolean = true, val own: Boolean = true, val items: List<Row> = emptyList())

@Serializable
data class Person(val id: Long, val username: String = "", val name: String = "", val surname: String = "", val photo: Long = 0) {
    val label get() = listOf(name, surname).filter(String::isNotBlank).joinToString(" ").ifEmpty { username }
}

/** A person with whom something is shared */
@Serializable
data class Share(val id: Long, val username: String = "", val name: String = "", val surname: String = "", val change: Boolean = false) {
    val label get() = listOf(name, surname).filter(String::isNotBlank).joinToString(" ").ifEmpty { username }
}

@Serializable
data class PublicLink(val token: String, val until: Long = 0, val locked: Boolean = false)

@Serializable
data class Sharing(val people: List<Share> = emptyList(), val link: PublicLink? = null)

/** @param id null: the newest one, which is the file itself */
data class Version(val id: String?, val size: Long, val changedAt: Long, val by: String? = null)

@Serializable
data class VersionRow(val id: Long, val size: Long, val changed: Long, val made: Long = 0, val username: String? = null, val name: String? = null)

/** Something that happened to a file */
@Serializable
data class Act(
    val made: Long,
    val what: String,
    val name: String = "",
    val who: Person? = null,
    val owner: Person? = null,
    val whom: Person? = null,
    val more: String? = null,
    val many: Int = 1,
    val item: Row? = null,
)

@Serializable
data class Acts(val acts: List<Act> = emptyList())

@Serializable
data class Me(
    val id: Long,
    val username: String,
    val name: String = "",
    val surname: String = "",
    val photo: Long = 0,
    val used: Long = 0,
    val most: Long = 0,
    /** What the disk has left, which can be less than what was promised */
    val disk: Long? = null,
    /** Came in with a first password, and has to choose an own one */
    val must: Boolean = false,
    /** How many things others did since this person looked last */
    val news: Int = 0,
    val back: Back? = null,
)

/** The picture that somebody chose for the first page: which part of it shows, in percent, and whether it is dark there */
@Serializable
data class Back(val made: Long, val x: Int = 50, val y: Int = 50, val dark: Boolean = false)

@Serializable
data class Position(val have: Long = 0, val id: Long = 0, val item: Row? = null)

/** What Bulud says to anybody who knocks */
@Serializable
data class Hello(val bulud: String, val id: String, val set: Boolean = true, val proof: String? = null)

/** A Bulud, and where it is */
data class Place(val server: String, val id: String, val version: String)

/** After signing in */
class Entered(val place: Place, val ticket: String, val me: Me)
