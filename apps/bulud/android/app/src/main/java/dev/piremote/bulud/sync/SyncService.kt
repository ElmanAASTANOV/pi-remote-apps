package dev.piremote.bulud.sync

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import dev.piremote.bulud.App
import dev.piremote.bulud.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Looks for changes more often than Android lets planned work do. It keeps the
 * phone from stopping the app, but never keeps it awake.
 */
class SyncService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        val notification = NotificationCompat.Builder(this, Work.WATCH)
            .setSmallIcon(R.drawable.ic_cloud)
            .setContentTitle(getString(R.string.watch_title))
            .setContentIntent(Work.openApp(this))
            .setOngoing(true)
            .setShowWhen(false)
            .build()
        ServiceCompat.startForeground(this, 3, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        isRunning = true
        val app = application as App
        scope.launch {
            app.settings.all.map { it.everyMinutes }.distinctUntilChanged().collectLatest { minutes ->
                while (isActive) {
                    app.engine.run()
                    runCatching { showNews(app) }
                    delay(app.engine.pause(minutes))
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        isRunning = false
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        var isRunning = false
            private set

        /** Starts or stops it, as the settings say */
        fun update(app: App) {
            val settings = app.settings.all.value
            val isWanted = app.account.person.value != null && (settings.syncs || settings.savesPhotos) && settings.everyMinutes < 15
            if (!isWanted) stop(app)
            // From the background, Android only allows it without the battery limit.
            // Otherwise, the regular work goes on, until somebody opens the app.
            else if (!isRunning) runCatching { app.startForegroundService(Intent(app, SyncService::class.java)) }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, SyncService::class.java))
        }
    }
}
