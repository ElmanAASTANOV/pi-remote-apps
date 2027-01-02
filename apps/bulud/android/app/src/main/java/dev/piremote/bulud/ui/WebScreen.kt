package dev.piremote.bulud.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import dev.piremote.bulud.BuildConfig
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Account
import dev.piremote.bulud.data.Address
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.Row
import dev.piremote.bulud.data.json
import dev.piremote.bulud.data.t
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** A page of Bulud, under our own bar */
@Composable
fun WebScreen(model: UiModel, screen: Screen.Web, isDark: Boolean) = Column(Modifier.fillMaxSize().statusBarsPadding()) {
    TitleBar(model, screen.title)
    Page(model, screen.path, isDark)
}

/** A file, as the page of Bulud shows it. It has a bar of its own. */
@Composable
fun FileWindowScreen(model: UiModel, screen: Screen.FileWindow, isDark: Boolean) =
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).statusBarsPadding()) {
        Page(model, "/open/${screen.item.id}${if (screen.edits) "#edit" else ""}", isDark)
    }

/** All that a page can ask of the app. The page knows it as "BuludApp", see ../pi/web/base.js. */
private class Bridge(private val look: String, private val onClose: () -> Unit, private val onDownload: (List<Item>) -> Unit, private val onSignedOut: () -> Unit) {
    lateinit var view: WebView

    @JavascriptInterface fun theme() = look
    @JavascriptInterface fun close() { view.post(onClose) }
    @JavascriptInterface fun signedOut() { view.post(onSignedOut) }
    @JavascriptInterface fun download(items: String) {
        val all = runCatching { json.decodeFromString<List<Row>>(items).map { it.toItem() } }.getOrNull()
        if (!all.isNullOrEmpty()) view.post { onDownload(all) }
    }
}

@SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
@Composable
private fun Page(model: UiModel, path: String, isDark: Boolean) {
    val app = model.app
    val server = remember { app.account.person.value?.server } ?: return
    var isLoading by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf(false) }
    var view by remember { mutableStateOf<WebView?>(null) }
    var waiting by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        waiting?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        waiting = null
    }
    var isGone by remember { mutableStateOf(false) }
    fun leave() {
        if (isGone) return
        isGone = true
        model.back()
        // Somebody may have changed the file, their name or their photo
        app.onDone()
    }
    // The page closes its own windows first, and an editor asks whether to save
    BackHandler {
        val web = view
        if (web == null || problem) leave()
        else web.evaluateJavascript("window.buludBack ? (buludBack(), true) : false") { knows -> if (knows != "true") leave() }
    }
    Box(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        AndroidView(
            { context ->
                // To look into the page from a computer while building the app
                WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
                WebView(context).apply {
                    // Without it, a page takes its window for one without height
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                    setBackgroundColor(if (isDark) Color.rgb(10, 13, 20) else Color.WHITE)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.mediaPlaybackRequiresUserGesture = false
                    settings.userAgentString += " " + Account.AGENT.substringAfterLast(' ')
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    val bridge = Bridge(if (isDark) "dark" else "light", ::leave, model::download) {
                        // The next question to Bulud finds that out too, and then asks to sign in
                        model.work { model.loadMe() }
                        leave()
                    }
                    bridge.view = this
                    addJavascriptInterface(bridge, "BuludApp")
                    webViewClient = Pages(server, { isLoading = false }, { problem = true })
                    webChromeClient = object : WebChromeClient() {
                        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, parameters: FileChooserParams): Boolean {
                            waiting?.onReceiveValue(null)
                            waiting = callback
                            return runCatching { pick.launch(parameters.createIntent()) }.onFailure { waiting = null }.isSuccess
                        }
                    }
                    app.account.givePages()
                    loadUrl(server + path)
                    view = this
                }
            },
            Modifier.fillMaxSize(),
            onRelease = { it.destroy() },
        )
        if (problem) Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface), Alignment.Center) {
            Message(R.drawable.ic_cloud_off, t("Could not reach Bulud.", "Bulud ist nicht erreichbar.", "Bulud-a çatmaq olmur."), t("Is the phone in the right network?", "Ist das Handy im richtigen Netzwerk?", "Telefon düzgün şəbəkədədir?"), action = t("Try again", "Noch einmal", "Yenidən cəhd et"), onAction = { problem = false; isLoading = true; view?.loadUrl(server + path) })
        } else if (isLoading) CircularProgressIndicator(Modifier.align(Alignment.Center))
    }
}

/** Only the pages of our Bulud open in here. Everything else goes to the browser. */
private class Pages(private val server: String, private val onReady: () -> Unit, private val onProblem: () -> Unit) : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (request.url.toString().toHttpUrlOrNull()?.let(Address::base) == server) return false
        if (request.isForMainFrame && request.url.scheme in setOf("http", "https", "mailto")) runCatching { view.context.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
        return true
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) onProblem()
    }

    override fun onPageFinished(view: WebView, url: String) = onReady()
}
