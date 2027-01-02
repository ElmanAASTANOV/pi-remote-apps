package dev.piremote.bulud

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import dev.piremote.bulud.data.Account
import dev.piremote.bulud.data.Api
import dev.piremote.bulud.data.Database
import dev.piremote.bulud.data.Discovery
import dev.piremote.bulud.data.Entered
import dev.piremote.bulud.data.Files
import dev.piremote.bulud.data.Previews
import dev.piremote.bulud.data.SettingsStore
import dev.piremote.bulud.data.Updates
import dev.piremote.bulud.sync.SyncEngine
import dev.piremote.bulud.sync.Transfers
import dev.piremote.bulud.sync.Work
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okio.Path.Companion.toOkioPath

/** Holds the parts that live as long as the app */
class App : Application(), SingletonImageLoader.Factory {
    /** For work that goes on when somebody leaves a screen */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Goes up when files changed, so that open lists load again */
    val changes = MutableStateFlow(0)
    var isInSight = false
    private var soon: Job? = null

    val settings by lazy { SettingsStore(this) }
    val account by lazy { Account(this) }
    val api by lazy { Api(account) }
    val files by lazy { Files(api) }
    val discovery by lazy { Discovery(this, api) }
    val updates by lazy { Updates(this, settings) }
    private val previews by lazy { Previews(api) }
    private val database by lazy { Database(this) }
    val engine by lazy { SyncEngine(this, account, files, previews, database, settings, ::refresh) }
    val transfers by lazy { Transfers(this, files, previews, database, ::onDone) }

    override fun onCreate() {
        super.onCreate()
        Work.createChannels(this)
        Work.plan(this, isStart = true)
        scope.launch { account.person.collect { if (it == null) Work.stop(this@App) } }
    }

    /**
     * Somebody signed in, for the first time or as somebody else. Notes about the files of one person mean
     * nothing for another one, and a sync with the wrong ones could delete files. So they go first.
     */
    suspend fun enter(new: Entered) {
        val old = account.person.value
        val oldTicket = account.ticket
        val isOther = account.lastOwner.let { it != null && it != "${new.place.id} ${new.me.id}" }
        if (isOther) Work.stop(this)
        engine.alone(api::hangUp) {
            if (isOther) {
                transfers.forgetAll()
                database.clear()
                settings.change { it.copy(syncs = false, savesPhotos = false, excludedIds = emptySet(), isIntroduced = false) }
                settings.lastSyncAt = 0
                settings.lastLookAt = 0
                settings.lastNoticeAt = 0
            }
            account.enter(new)
        }
        // The old session would only stand in the list of devices
        if (old != null && oldTicket != null && oldTicket != new.ticket) scope.launch { api.leave(old.server, oldTicket) }
        Work.plan(this)
        refresh()
    }

    /** The same Bulud has another address now. Everything else stays as it is. */
    suspend fun moveTo(server: String) {
        engine.alone(api::hangUp) { account.moveTo(server) }
        Work.plan(this)
        onDone()
    }

    suspend fun signOut() {
        val (server, ticket) = (account.person.value?.server ?: return) to account.ticket
        engine.alone(api::hangUp) { account.forget() }
        if (ticket != null) scope.launch { api.leave(server, ticket) }
    }

    fun refresh() = changes.update { it + 1 }

    /** After somebody did something in the app: the folder on the phone follows at once */
    fun onDone() {
        refresh()
        soon?.cancel()
        soon = scope.launch {
            delay(1500) // several in a row are one
            scope.launch { engine.run(waits = true) }
        }
    }

    /** Brings back what somebody deleted on the phone only */
    fun bringBackDeleted() {
        database.forgetDeleted()
        Work.syncNow(this)
    }

    /** Also the photos that somebody deleted on the server */
    fun backUpAgain() {
        scope.launch {
            engine.forgetPhotos()
            Work.syncNow(this@App)
        }
    }

    override fun newImageLoader(context: PlatformContext) = ImageLoader.Builder(context)
        .components { add(OkHttpNetworkFetcherFactory(callFactory = { api.http })) }
        .diskCache { DiskCache.Builder().directory(cacheDir.resolve("pictures").toOkioPath()).maxSizeBytes(250L * 1024 * 1024).build() }
        .crossfade(150)
        .build()
}
