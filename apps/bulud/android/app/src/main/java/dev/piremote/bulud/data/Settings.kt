package dev.piremote.bulud.data

import android.content.Context
import androidx.core.content.edit
import dev.piremote.bulud.sync.Direction
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class Order { NAME, NEWEST, LARGEST }

data class Settings(
    val syncs: Boolean = false,
    val direction: Direction = Direction.BOTH,
    /** Folders that stay off this phone */
    val excludedIds: Set<String> = emptySet(),
    /** Deleting on the phone also puts the file in the server's trash */
    val deletesThere: Boolean = false,
    val savesPhotos: Boolean = false,
    val savesVideos: Boolean = true,
    val onlyWifi: Boolean = true,
    /** How often the phone looks for changes */
    val everyMinutes: Int = 1,
    val notifies: Boolean = true,
    val isLocked: Boolean = false,
    val isGrid: Boolean = true,
    val order: Order = Order.NAME,
    /** "system", "light" or "dark" */
    val look: String = "system",
    /** The app has offered the sync once */
    val isIntroduced: Boolean = false,
)

class SettingsStore(context: Context) {
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val current = MutableStateFlow(read())
    val all: StateFlow<Settings> = current

    fun change(work: (Settings) -> Settings) {
        val new = work(current.value)
        store.edit {
            putBoolean("syncs", new.syncs)
            putString("direction", new.direction.name)
            putStringSet("excludedIds", new.excludedIds)
            putBoolean("deletesThere", new.deletesThere)
            putBoolean("savesPhotos", new.savesPhotos)
            putBoolean("savesVideos", new.savesVideos)
            putBoolean("onlyWifi", new.onlyWifi)
            putInt("everyMinutes", new.everyMinutes)
            putBoolean("notifies", new.notifies)
            putBoolean("isLocked", new.isLocked)
            putBoolean("isGrid", new.isGrid)
            putString("order", new.order.name)
            putString("look", new.look)
            putBoolean("isIntroduced", new.isIntroduced)
        }
        current.value = new
    }

    private fun read(): Settings {
        val normal = Settings()
        return Settings(
            syncs = store.getBoolean("syncs", normal.syncs),
            direction = Direction.valueOf(store.getString("direction", null) ?: normal.direction.name),
            excludedIds = store.getStringSet("excludedIds", null)?.toSet() ?: normal.excludedIds,
            deletesThere = store.getBoolean("deletesThere", normal.deletesThere),
            savesPhotos = store.getBoolean("savesPhotos", normal.savesPhotos),
            savesVideos = store.getBoolean("savesVideos", normal.savesVideos),
            onlyWifi = store.getBoolean("onlyWifi", normal.onlyWifi),
            everyMinutes = store.getInt("everyMinutes", normal.everyMinutes),
            notifies = store.getBoolean("notifies", normal.notifies),
            isLocked = store.getBoolean("isLocked", normal.isLocked),
            isGrid = store.getBoolean("isGrid", normal.isGrid),
            order = runCatching { Order.valueOf(store.getString("order", null)!!) }.getOrDefault(normal.order),
            look = store.getString("look", null) ?: normal.look,
            isIntroduced = store.getBoolean("isIntroduced", normal.isIntroduced),
        )
    }

    var lastSyncAt: Long
        get() = store.getLong("lastSyncAt", 0)
        set(value) = store.edit { putLong("lastSyncAt", value) }

    /** When Bulud last went through its whole disk for us */
    var lastLookAt: Long
        get() = store.getLong("lastLookAt", 0)
        set(value) = store.edit { putLong("lastLookAt", value) }

    /** The newest message that the phone showed already */
    var lastNoticeAt: Long
        get() = store.getLong("lastNoticeAt", 0)
        set(value) = store.edit { putLong("lastNoticeAt", value) }

    /** When the app last asked GitHub for a new version */
    var lastUpdateAt: Long
        get() = store.getLong("lastUpdateAt", 0)
        set(value) = store.edit { putLong("lastUpdateAt", value) }
}
