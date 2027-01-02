package dev.piremote.bulud.data

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import dev.piremote.bulud.sync.Known

/** A file on its way, because somebody asked for it. The sync keeps its own notes. */
data class Transfer(
    val id: Long,
    val isUpload: Boolean,
    val name: String,
    val size: Long,
    /** Where to read from. For a download: what to fetch, with commas between the ids. */
    val source: String,
    val folderId: String? = null,
    val fileId: String? = null,
    /** When somebody last changed the file on the phone. Bulud knows an unfinished upload again by it. */
    val changedAt: Long = 0,
    val state: State = State.WAITING,
    /** In the end: where the download lies */
    val result: String? = null,
) {
    enum class State { WAITING, RUNNING, DONE, FAILED }
}

class Database(context: Context) : SQLiteOpenHelper(context, "bulud.db", null, 1) {
    override fun onConfigure(db: SQLiteDatabase) {
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE known (id TEXT PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL, contentId TEXT NOT NULL,
               size INTEGER NOT NULL, modifiedAt INTEGER NOT NULL, isFolder INTEGER NOT NULL, isHere INTEGER NOT NULL)""",
        )
        db.execSQL("CREATE TABLE photos (id INTEGER PRIMARY KEY, fileId TEXT NOT NULL)")
        db.execSQL(
            """CREATE TABLE transfers (id INTEGER PRIMARY KEY AUTOINCREMENT, isUpload INTEGER NOT NULL, name TEXT NOT NULL,
               size INTEGER NOT NULL, source TEXT NOT NULL, folderId TEXT, fileId TEXT, changedAt INTEGER NOT NULL,
               state TEXT NOT NULL, result TEXT)""",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        // There is only one so far
    }

    /** For another person or another server */
    fun clear() {
        for (table in listOf("known", "photos", "transfers")) writableDatabase.delete(table, null, null)
    }

    fun known(): List<Known> = readableDatabase.rawQuery("SELECT * FROM known", null).map {
        Known(
            id = text("id"), path = text("path"), name = text("name"), contentId = text("contentId"),
            size = number("size"), modifiedAt = number("modifiedAt"),
            isFolder = number("isFolder") == 1L, isHere = number("isHere") == 1L,
        )
    }

    fun remember(known: Known) {
        val values = ContentValues().apply {
            put("id", known.id)
            put("path", known.path)
            put("name", known.name)
            put("contentId", known.contentId)
            put("size", known.size)
            put("modifiedAt", known.modifiedAt)
            put("isFolder", known.isFolder)
            put("isHere", known.isHere)
        }
        writableDatabase.insertWithOnConflict("known", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun forget(id: String) {
        writableDatabase.delete("known", "id = ?", arrayOf(id))
    }

    /** Everything inside of a folder moves along */
    fun movePaths(from: String, to: String) {
        writableDatabase.execSQL(
            "UPDATE known SET path = ?2 || substr(path, length(?1) + 1) WHERE path = ?1 OR substr(path, 1, length(?1) + 1) = ?1 || '/'",
            arrayOf(from, to),
        )
    }

    /** Files that somebody deleted here and wants back */
    fun forgetDeleted(): Int = writableDatabase.delete("known", "isHere = 0", null)

    /** The photos of this phone that are on the server, and which files they are there */
    fun savedPhotos(): Map<Long, String> =
        readableDatabase.rawQuery("SELECT id, fileId FROM photos", null).map { number("id") to text("fileId") }.toMap()

    fun savePhoto(id: Long, fileId: String) {
        val values = ContentValues().apply {
            put("id", id)
            put("fileId", fileId)
        }
        writableDatabase.insertWithOnConflict("photos", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    /** The next backup then sends each one that the server does not have */
    fun forgetPhotos() {
        writableDatabase.delete("photos", null, null)
    }

    fun transfers(): List<Transfer> = readableDatabase.rawQuery("SELECT * FROM transfers ORDER BY id", null).map {
        Transfer(
            id = number("id"), isUpload = number("isUpload") == 1L, name = text("name"), size = number("size"),
            source = text("source"), folderId = textOrNull("folderId"), fileId = textOrNull("fileId"),
            changedAt = number("changedAt"),
            state = Transfer.State.valueOf(text("state")), result = textOrNull("result"),
        )
    }

    /** @return with the id that it got */
    fun save(transfer: Transfer): Transfer {
        val values = ContentValues().apply {
            if (transfer.id != 0L) put("id", transfer.id)
            put("isUpload", transfer.isUpload)
            put("name", transfer.name)
            put("size", transfer.size)
            put("source", transfer.source)
            put("folderId", transfer.folderId)
            put("fileId", transfer.fileId)
            put("changedAt", transfer.changedAt)
            put("state", transfer.state.name)
            put("result", transfer.result)
        }
        return transfer.copy(id = writableDatabase.insertWithOnConflict("transfers", null, values, SQLiteDatabase.CONFLICT_REPLACE))
    }

    fun deleteTransfer(id: Long) {
        writableDatabase.delete("transfers", "id = ?", arrayOf(id.toString()))
    }

    private class Row(val cursor: Cursor) {
        fun text(name: String): String = cursor.getString(cursor.getColumnIndexOrThrow(name))
        fun textOrNull(name: String): String? = cursor.getString(cursor.getColumnIndexOrThrow(name))
        fun number(name: String): Long = cursor.getLong(cursor.getColumnIndexOrThrow(name))
    }

    private fun <T> Cursor.map(read: Row.(Row) -> T): List<T> = use {
        val row = Row(this)
        buildList { while (moveToNext()) add(row.read(row)) }
    }
}
