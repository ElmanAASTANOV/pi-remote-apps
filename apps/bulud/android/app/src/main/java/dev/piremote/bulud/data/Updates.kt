package dev.piremote.bulud.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import dev.piremote.bulud.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** New versions of this app. They come from GitHub, and Android takes them only if the same key signed them. */
class Updates(private val context: Context, private val settings: SettingsStore) {
    /** What stands beside the app on GitHub */
    @Serializable
    data class Release(val version: String, val code: Long, val size: Long, val sha256: String)

    data class State(
        val found: Release? = null,
        /** From 0 to 1, while it comes */
        val progress: Float? = null,
        val problem: String? = null,
        val isNewest: Boolean = false,
        /** Somebody asked, and GitHub has not answered yet */
        val isLooking: Boolean = false,
    )

    private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).build()
    private val current = MutableStateFlow(State())
    val state: StateFlow<State> = current
    private val file = File(context.cacheDir, "update.apk")

    init {
        ContextCompat.registerReceiver(context, object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = onAnswer(intent)
        }, IntentFilter(ANSWER), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    /** @param isAsked somebody pressed the button. By itself, the app asks once a day, and says nothing if that fails. */
    suspend fun look(isAsked: Boolean = false) {
        if (!isAsked && System.currentTimeMillis() - settings.lastUpdateAt in 0..DAY) return
        val before = current.value
        if (before.isLooking || before.progress != null) return
        if (isAsked) current.value = State(isLooking = true)
        try {
            val release = withContext(Dispatchers.IO) {
                client.newCall(Request.Builder().url("$PLACE/bulud-android.json").build()).execute().use {
                    if (!it.isSuccessful) throw IOException("GitHub said ${it.code}")
                    json.decodeFromString<Release>(it.body.string())
                }
            }
            settings.lastUpdateAt = System.currentTimeMillis()
            val isNew = release.code > BuildConfig.VERSION_CODE
            current.value = State(found = release.takeIf { isNew }, isNewest = !isNew)
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) {
                current.value = before
                throw error
            }
            if (isAsked) current.value = State(problem = t("GitHub does not answer. Try again later.", "GitHub antwortet nicht. Versuche es später noch einmal.", "GitHub cavab vermir. Bir azdan yenidən cəhd edin."))
        }
    }

    suspend fun install() {
        val release = current.value.found ?: return
        if (current.value.progress != null) return
        try {
            current.value = State(release, progress = 0f)
            withContext(Dispatchers.IO) {
                fetch(release)
                check(release)
                hand()
            }
        } catch (error: Exception) {
            current.value = State(release)
            if (error is kotlinx.coroutines.CancellationException) throw error
            current.value = State(release, problem = t("The update did not arrive. Try again.", "Das Update kam nicht an. Versuche es noch einmal.", "Yenilənmə gəlmədi. Yenidən cəhd edin."))
        }
    }

    private suspend fun fetch(release: Release) = withContext(Dispatchers.IO) {
        client.newCall(Request.Builder().url("$PLACE/Bulud.apk").build()).execute().use { response ->
            if (!response.isSuccessful) throw IOException("GitHub said ${response.code}")
            file.outputStream().use { output ->
                val input = response.body.byteStream()
                val buffer = ByteArray(64 * 1024)
                var done = 0L
                while (true) {
                    ensureActive()
                    val count = input.read(buffer)
                    if (count < 0) break
                    output.write(buffer, 0, count)
                    done += count
                    if (done > release.size) throw IOException("Too long")
                    current.value = State(release, progress = done.toFloat() / release.size.coerceAtLeast(1))
                }
            }
        }
    }

    /** Android looks at the signature too. This only finds out earlier, and says so better. */
    private fun check(release: Release) {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        if (digest.digest().joinToString("") { "%02x".format(it) } != release.sha256) throw IOException("Another file than GitHub says")
        val packages = context.packageManager
        val new = packages.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNING_CERTIFICATES) ?: throw IOException("Damaged")
        val own = packages.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        fun PackageInfo.signers() = signingInfo?.apkContentsSigners?.map { it.toCharsString() }?.toSet()
        if (new.packageName != own.packageName || new.signers() != own.signers()) throw IOException("Another signature")
    }

    private fun hand() {
        val installer = context.packageManager.packageInstaller
        installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
        val parameters = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(file.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(parameters)
        installer.openSession(id).use { session ->
            session.openWrite("app", 0, file.length()).use { output ->
                file.inputStream().use { it.copyTo(output) }
                session.fsync(output)
            }
            val answer = PendingIntent.getBroadcast(
                context, id, Intent(ANSWER).setPackage(context.packageName),
                // Android writes its answer into it
                PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0,
            )
            session.commit(answer.intentSender)
        }
    }

    /** If all goes well, Android ends the app here, and nobody hears of it */
    private fun onAnswer(intent: Intent) {
        val release = current.value.found
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                current.value = State(release)
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
            PackageInstaller.STATUS_SUCCESS -> current.value = State(isNewest = true)
            PackageInstaller.STATUS_FAILURE_ABORTED -> current.value = State(release)
            else -> current.value = State(release, problem = if (status == PackageInstaller.STATUS_FAILURE_STORAGE) t("The phone has too little room.", "Das Handy hat zu wenig Platz.", "Telefonda yer çatmır.") else t("The phone did not take the update.", "Das Handy hat das Update nicht genommen.", "Telefon yenilənməni qəbul etmədi."))
        }
    }

    private companion object {
        const val PLACE = "https://github.com/ElmanAASTANOV/pi-remote-apps/releases/download/bulud-android"
        const val ANSWER = "dev.piremote.bulud.INSTALLED"
        const val DAY = 24 * 60 * 60_000L
    }
}
