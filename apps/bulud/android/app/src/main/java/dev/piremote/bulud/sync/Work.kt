package dev.piremote.bulud.sync

import dev.piremote.bulud.data.Transfer
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import dev.piremote.bulud.App
import dev.piremote.bulud.MainActivity
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Acts
import dev.piremote.bulud.data.Me
import dev.piremote.bulud.data.Settings
import dev.piremote.bulud.data.t
import dev.piremote.bulud.ui.describe
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

/** The sync needs to see all files in its folder, also those of other apps */
fun hasStorageAccess(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
    else context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

/** What runs while nobody looks */
object Work {
    private const val REGULAR = "sync-regular"
    private const val NOW = "sync-now"
    private const val ON_PHOTO = "sync-on-photo"
    private const val AT_START = "sync-at-start"
    private const val TRANSFERS = "transfers"

    private fun networkFor(settings: Settings) =
        Constraints.Builder().setRequiredNetworkType(if (settings.onlyWifi) NetworkType.UNMETERED else NetworkType.CONNECTED)

    /** Android allows this every 15 minutes at best. More often than that, [SyncService] does it. */
    fun plan(app: App, isStart: Boolean = false) {
        val manager = WorkManager.getInstance(app)
        val settings = app.settings.all.value
        val isSignedIn = app.account.person.value != null
        val network = networkFor(settings).build()

        if (isSignedIn && (settings.syncs || settings.savesPhotos || settings.notifies)) {
            val request = PeriodicWorkRequestBuilder<SyncWorker>(maxOf(15, settings.everyMinutes).toLong(), TimeUnit.MINUTES).setConstraints(network).build()
            manager.enqueueUniquePeriodicWork(REGULAR, if (isStart) ExistingPeriodicWorkPolicy.KEEP else ExistingPeriodicWorkPolicy.UPDATE, request)
            // After somebody swiped the app away, Android starts it for a new photo,
            // but WorkManager then only plans that work again. So this one does it.
            if (isStart) manager.enqueueUniqueWork(AT_START, ExistingWorkPolicy.KEEP, OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(network).build())
        } else {
            manager.cancelUniqueWork(REGULAR)
        }
        SyncService.update(app)
        if (isSignedIn && settings.savesPhotos) waitForPhoto(app) else manager.cancelUniqueWork(ON_PHOTO)
    }

    /** Runs soon after the camera saved something */
    fun waitForPhoto(app: App, isAfterOne: Boolean = false) {
        val constraints = networkFor(app.settings.all.value)
            .addContentUriTrigger(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true)
            .addContentUriTrigger(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true)
            .setTriggerContentUpdateDelay(5, TimeUnit.SECONDS)
            .build()
        val request = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(constraints).setInputData(workDataOf(ON_PHOTO to true)).build()
        val policy = if (isAfterOne) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP
        WorkManager.getInstance(app).enqueueUniqueWork(ON_PHOTO, policy, request)
    }

    fun syncNow(context: Context, isConfirmed: Boolean = false) {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setInputData(workDataOf("isAsked" to true, "isConfirmed" to isConfirmed)).build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
    }

    fun transfer(context: Context) {
        val request = OneTimeWorkRequestBuilder<TransferWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setBackoffCriteria(BackoffPolicy.LINEAR, 20, TimeUnit.SECONDS).build()
        WorkManager.getInstance(context).enqueueUniqueWork(TRANSFERS, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    fun stop(context: Context) {
        for (name in listOf(REGULAR, NOW, ON_PHOTO, AT_START, TRANSFERS)) WorkManager.getInstance(context).cancelUniqueWork(name)
        SyncService.stop(context)
    }

    fun createChannels(context: Context) {
        context.getSystemService(NotificationManager::class.java).createNotificationChannels(
            listOf(
                NotificationChannel(PROGRESS, context.getString(R.string.channel_progress), NotificationManager.IMPORTANCE_LOW),
                NotificationChannel(WATCH, context.getString(R.string.channel_watch), NotificationManager.IMPORTANCE_LOW),
                NotificationChannel(NEWS, context.getString(R.string.channel_news), NotificationManager.IMPORTANCE_DEFAULT),
            ),
        )
    }

    const val PROGRESS = "progress"
    const val WATCH = "watch"
    const val NEWS = "news"

    fun openApp(context: Context, fileId: String? = null): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("fileId", fileId)
        return PendingIntent.getActivity(context, fileId.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun progress(context: Context, title: String, text: String?, done: Int, total: Int): Notification =
        NotificationCompat.Builder(context, PROGRESS)
            .setSmallIcon(R.drawable.ic_refresh_cw)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openApp(context))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(total, done, total == 0)
            .build()
}

class SyncWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    private val app = context.applicationContext as App

    override suspend fun getForegroundInfo() = info(t("Syncing", "Synchronisiert", "Sinxronlaşdırılır"), null, 0, 0)

    override suspend fun doWork(): Result {
        coroutineScope { withProgress { app.engine.run(inputData.getBoolean("isAsked", false), inputData.getBoolean("isConfirmed", false)) } }
        runCatching { showNews(app) }
        if (inputData.getBoolean("sync-on-photo", false) && app.settings.all.value.savesPhotos) Work.waitForPhoto(app, isAfterOne = true)
        return Result.success()
    }

    /** A sync with much to do shows itself, and so may run longer */
    private suspend fun CoroutineScope.withProgress(work: suspend () -> Unit) {
        val watcher = launch {
            var shownAt = 0L
            app.engine.state.collect { state ->
                val now = System.currentTimeMillis()
                if (state.isRunning && state.total > 3 && now - shownAt > 1000) {
                    shownAt = now
                    // Not every phone allows this from the background. It then goes on without.
                    runCatching { setForeground(info(t("Syncing", "Synchronisiert", "Sinxronlaşdırılır"), state.name, state.done, state.total)) }
                }
            }
        }
        try {
            work()
        } finally {
            watcher.cancel()
        }
    }

    private fun info(title: String, text: String?, done: Int, total: Int) =
        ForegroundInfo(1, Work.progress(app, title, text, done, total), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
}

class TransferWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    private val app = context.applicationContext as App

    override suspend fun getForegroundInfo() = info(null, 0)

    override suspend fun doWork(): Result {
        val isDone = app.transfers.work { transfer ->
            val left = app.transfers.all.value.count { it.state == Transfer.State.WAITING }
            runCatching { setForeground(info(transfer.name, left)) }
        }
        return if (isDone) Result.success() else Result.retry()
    }

    private fun info(name: String?, left: Int): ForegroundInfo {
        val title = if (left > 0) t(left + 1, "{n} files to go", "Noch {n} Dateien", "Qalıb: {n} fayl") else t("Uploading and downloading", "Lädt hoch und herunter", "Yüklənir və endirilir")
        return ForegroundInfo(2, Work.progress(app, title, name, 0, 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    }
}

/** What others did, unless somebody looks at the app. Most of the time, one small question is enough to know that there is nothing. */
suspend fun showNews(app: App) {
    val person = app.account.person.value
    if (person == null || !app.settings.all.value.notifies || app.isInSight) return
    val me = app.api.get<Me>("me")
    app.account.update(me)
    if (me.news == 0) return
    val fresh = app.api.get<Acts>("activity", "others" to 1).acts.take(me.news)
    val last = app.settings.lastNoticeAt
    val manager = app.getSystemService(NotificationManager::class.java)
    for (act in fresh.filter { it.made > last }.take(5)) {
        val (title, text) = describe(act, person.id)
        val notification = NotificationCompat.Builder(app, Work.NEWS)
            .setSmallIcon(R.drawable.ic_cloud)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(Work.openApp(app, act.item?.id?.toString()))
            .setAutoCancel(true)
            .build()
        manager.notify("${act.who?.id} ${act.what} ${act.item?.id}".hashCode(), notification)
    }
    fresh.maxOfOrNull { it.made }?.let { app.settings.lastNoticeAt = it }
}
