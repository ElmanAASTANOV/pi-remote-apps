package dev.piremote.bulud

import android.app.KeyguardManager
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import dev.piremote.bulud.data.Address
import dev.piremote.bulud.data.t
import dev.piremote.bulud.sync.SyncService
import dev.piremote.bulud.ui.ConnectScreen
import dev.piremote.bulud.ui.BuludTheme
import dev.piremote.bulud.ui.LockScreen
import dev.piremote.bulud.ui.MainScreen
import dev.piremote.bulud.ui.Screen
import dev.piremote.bulud.ui.UiModel
import dev.piremote.bulud.ui.isDark
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val model by viewModels<UiModel>()
    private val app get() = application as App
    private var isLocked by mutableStateOf(false)
    private var leftAt = 0L
    private var watcher: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        isLocked = app.settings.all.value.isLocked
        if (savedInstanceState == null) read(intent)
        setContent {
            val settings by app.settings.all.collectAsStateWithLifecycle()
            val person by app.account.person.collectAsStateWithLifecycle()
            val isDark = isDark(settings.look)
            LaunchedEffect(isDark) {
                val style = if (isDark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0)
                enableEdgeToEdge(style, style)
            }
            LaunchedEffect(settings.isLocked) {
                // Keeps the content out of the list of open apps
                if (settings.isLocked) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
            // Nothing of one person may show up for another one
            val owner = person?.owner
            var lastOwner by remember { mutableStateOf(owner) }
            LaunchedEffect(owner) {
                if (owner != lastOwner) model.reset()
                if (owner != null) model.offered = null
                lastOwner = owner
            }
            BuludTheme(isDark) {
                when {
                    person == null -> ConnectScreen(app, model.offered)
                    isLocked -> LockScreen(::unlock)
                    else -> MainScreen(model, isDark, canLock = getSystemService(KeyguardManager::class.java).isDeviceSecure)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        read(intent)
    }

    /** A press on a notification, or files from another app */
    private fun read(intent: Intent) {
        if (intent.action == Intent.ACTION_VIEW) return readAddress(intent.data ?: return)
        intent.getStringExtra("fileId")?.let { if (app.account.person.value != null) model.openById(it) }
        model.given = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return
        }.filter { it.scheme == "content" } // never a path into our own files
    }

    /** "Open in the app" on the page of Bulud. It only fills in the address: nothing changes before somebody presses the button. */
    private fun readAddress(link: Uri) {
        val server = link.takeIf { it.scheme == "bulud" && it.host == "connect" }?.getQueryParameter("server")?.takeIf { "://" in it }?.let(Address::tries)?.firstOrNull() ?: return
        when (app.account.person.value?.server) {
            null -> model.offered = server
            server -> {}
            else -> model.open(Screen.Account(server))
        }
    }

    override fun onStart() {
        super.onStart()
        app.isInSight = true
        if (app.settings.all.value.isLocked && leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > LOCK_AFTER) isLocked = true
        if (isLocked) unlock()
        SyncService.update(app)
        // While somebody looks, news come each minute, no matter what Android allows
        watcher = lifecycleScope.launch {
            while (isActive) {
                app.refresh()
                if (!SyncService.isRunning) app.scope.launch { app.engine.run() }
                delay(app.engine.pause(minutes = 1))
            }
        }
    }

    override fun onStop() {
        super.onStop()
        app.isInSight = false
        leftAt = SystemClock.elapsedRealtime()
        watcher?.cancel()
    }

    private fun unlock() {
        if (!getSystemService(KeyguardManager::class.java).isDeviceSecure) {
            isLocked = false // there is nothing left to ask for
            return
        }
        val prompt = BiometricPrompt.Builder(this).setTitle(t("Unlock Bulud", "Bulud entsperren", "Bulud-un kilidini aç"))
        if (Build.VERSION.SDK_INT >= 30) prompt.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        else @Suppress("DEPRECATION") prompt.setDeviceCredentialAllowed(true)
        prompt.build().authenticate(CancellationSignal(), mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                isLocked = false
            }
        })
    }

    private companion object {
        const val LOCK_AFTER = 60_000L
    }
}
