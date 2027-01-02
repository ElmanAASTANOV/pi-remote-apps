package dev.piremote.bulud.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.piremote.bulud.App
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Address
import dev.piremote.bulud.data.ApiError
import dev.piremote.bulud.data.Entered
import dev.piremote.bulud.data.Found
import dev.piremote.bulud.data.t
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch

/** What is in the fields, and what happens when somebody presses the button. For the first sign-in and for later changes. */
private class Form(val app: App) {
    var isBusy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    /** Bulud wants the code from the phone as well */
    var wantsCode by mutableStateOf(false)
    var code by mutableStateOf("")
    /** Signed in with a first password, which has to go */
    var first by mutableStateOf<Entered?>(null)
    var newPassword by mutableStateOf("")

    suspend fun run(work: suspend () -> Unit) {
        if (isBusy) return
        isBusy = true
        problem = null
        try {
            work()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // Not a problem yet: it only wants to know more
            if ((error as? ApiError)?.word == "code") wantsCode = true
            else problem = if (error is ApiError || error is dev.piremote.bulud.data.NotBulud || error is dev.piremote.bulud.data.NoAddress) explain(error)
            else t("No answer from this address. At home, the phone has to be in the same Wi-Fi.", "Keine Antwort von dieser Adresse. Zu Hause muss das Handy im selben WLAN sein.", "Bu ünvandan cavab yoxdur. Evdə telefon eyni Wi-Fi-da olmalıdır.")
        } finally {
            isBusy = false
        }
    }

    /** @return false if something is still missing */
    suspend fun signIn(address: String, username: String, password: String): Boolean {
        val entered = app.api.signIn(app.api.find(address), username, password, code)
        if (entered.me.must) {
            first = entered
            return false
        }
        app.enter(entered)
        return true
    }

    suspend fun finish(password: String) = app.enter(app.api.choosePassword(first!!, password, newPassword))
}

/** Where Bulud is and who you are. The app asks this once. */
@Composable
fun ConnectScreen(app: App, offered: String?) {
    var address by rememberSaveable(offered) { mutableStateOf(Address.short(offered ?: app.account.lastServer)) }
    var username by rememberSaveable { mutableStateOf(app.account.lastName) }
    var password by remember { mutableStateOf("") }
    val form = remember { Form(app) }
    val scope = rememberCoroutineScope()
    fun go() { scope.launch { form.run { if (form.first != null) form.finish(password) else form.signIn(address, username, password) } } }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).imePadding().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp).height(188.dp).clip(MaterialTheme.shapes.extraLarge), Alignment.Center) {
            Image(painterResource(if (isNight()) R.drawable.sky_night else R.drawable.sky_day), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Box(Modifier.size(84.dp).clip(MaterialTheme.shapes.large).background(Color(0xFFEFF4FF)), Alignment.Center) { Image(painterResource(R.drawable.logo), null, Modifier.size(126.dp)) }
        }
        Column(Modifier.widthIn(max = 440.dp).padding(horizontal = 24.dp, vertical = 18.dp).navigationBarsPadding()) {
            val isLast = form.first != null
            Text(if (isLast) t("Your own password", "Dein eigenes Passwort", "Öz parolunuz") else t("Welcome", "Willkommen", "Xoş gəlmisiniz"), style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(4.dp))
            Text(
                if (isLast) t("You came in with a first password. Choose one that only you know.", "Du hast dich mit einem ersten Passwort angemeldet. Wähle eins, das nur du kennst.", "İlk parolla daxil oldunuz. Yalnız sizin bildiyiniz parol seçin.")
                else t("Your files, on your own device. The app asks this only once.", "Deine Dateien, auf deinem eigenen Gerät. Die App fragt nur einmal.", "Fayllarınız, öz cihazınızda. Tətbiq bunu yalnız bir dəfə soruşur."),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(20.dp))
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!isLast) {
                    Servers(app, address) { address = it; form.problem = null }
                    AddressField(address) { address = it }
                    NameField(username) { username = it }
                    PasswordField(password, t("Password", "Passwort", "Parol"), onGo = ::go) { password = it }
                    AnimatedVisibility(form.wantsCode) { CodeField(form.code, ::go) { form.code = it } }
                } else PasswordField(form.newPassword, t("New password, at least 8 letters or digits", "Neues Passwort, mindestens 8 Zeichen", "Yeni parol, ən azı 8 simvol"), isNew = true, onGo = ::go) { form.newPassword = it }
                Problem(form.problem)
                val isReady = if (isLast) form.newPassword.length >= 8 else address.isNotBlank() && username.isNotBlank() && password.isNotEmpty() && (!form.wantsCode || form.code.isNotBlank())
                MainButton(if (isLast) t("Save", "Speichern", "Saxla") else t("Sign in", "Anmelden", "Daxil ol"), isReady, form.isBusy, ::go)
            }
        }
    }
}

/** The address of Bulud and who signs in, while the app runs. What works goes on until the new one works too. */
@Composable
fun AccountScreen(model: UiModel, screen: Screen.Account) {
    val app = model.app
    val person = remember { app.account.person.value } ?: return
    var address by rememberSaveable { mutableStateOf(Address.short(screen.server ?: person.server)) }
    var username by rememberSaveable { mutableStateOf(person.username) }
    var password by remember { mutableStateOf("") }
    /** Another Bulud lies at that address, or the same one forgot us */
    var wantsPassword by remember { mutableStateOf(false) }
    val form = remember { Form(app) }
    val scope = rememberCoroutineScope()
    val isOther = !username.trim().equals(person.username, ignoreCase = true)

    fun done(text: String) {
        model.back()
        model.tell(text)
    }
    fun go() { scope.launch { form.run {
        when {
            form.first != null -> { form.finish(password); done(t("Signed in", "Angemeldet", "Daxil oldunuz")) }
            password.isNotEmpty() -> if (form.signIn(address, username, password)) done(t("Signed in as ${username.trim()}", "Angemeldet als ${username.trim()}", "${username.trim()} kimi daxil oldunuz"))
            else -> {
                val place = app.api.find(address)
                if (app.api.isOurs(place)) {
                    app.moveTo(place.server)
                    done(t("Connected to ${Address.short(place.server)}", "Verbunden mit ${Address.short(place.server)}", "${Address.short(place.server)} ünvanına qoşuldu"))
                } else {
                    wantsPassword = true
                    form.problem = t("Bulud at this address does not know this phone yet. Enter the password.", "Das Bulud an dieser Adresse kennt dieses Handy noch nicht. Gib das Passwort ein.", "Bu ünvandakı Bulud bu telefonu hələ tanımır. Parolu yazın.")
                }
            }
        }
    } } }

    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
        TitleBar(model, t("Server and account", "Server und Konto", "Server və hesab"))
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp).widthIn(max = 480.dp), Arrangement.spacedBy(10.dp)) {
            if (form.first == null) {
                Text(t("Address of Bulud", "Adresse von Bulud", "Bulud-un ünvanı"), style = MaterialTheme.typography.titleMedium)
                Text(
                    t("An IP with its port, or a web address. If it is the same Bulud, you stay signed in and the sync goes on.", "Eine IP mit Port oder eine Webadresse. Ist es dasselbe Bulud, bleibst du angemeldet und die Synchronisierung läuft weiter.", "Portu ilə IP və ya veb ünvan. Eyni Bulud-dursa, hesabınızda qalırsınız və sinxronlaşdırma davam edir."),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
                )
                AddressField(address) { address = it; form.problem = null }
                Servers(app, address, isQuiet = true) { address = it; form.problem = null }
                Spacer(Modifier.height(10.dp))
                Text(t("Who signs in", "Wer sich anmeldet", "Kim daxil olur"), style = MaterialTheme.typography.titleMedium)
                NameField(username) { username = it }
                PasswordField(password, if (isOther || wantsPassword) t("Password", "Passwort", "Parol") else t("Password, only if it changed", "Passwort, nur wenn es neu ist", "Parol, yalnız dəyişibsə"), onGo = ::go) { password = it }
                AnimatedVisibility(form.wantsCode) { CodeField(form.code, ::go) { form.code = it } }
                if (isOther) Text(
                    t("The sync stops for another account. Files in the folder “Bulud” stay on this phone.", "Für ein anderes Konto hält die Synchronisierung an. Dateien im Ordner „Bulud“ bleiben auf diesem Handy.", "Başqa hesab üçün sinxronlaşdırma dayanır. “Bulud” qovluğundakı fayllar bu telefonda qalır."),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                )
            } else {
                Text(t("Choose a password that only you know.", "Wähle ein Passwort, das nur du kennst.", "Yalnız sizin bildiyiniz parol seçin."))
                PasswordField(form.newPassword, t("New password, at least 8 letters or digits", "Neues Passwort, mindestens 8 Zeichen", "Yeni parol, ən azı 8 simvol"), isNew = true, onGo = ::go) { form.newPassword = it }
            }
            Problem(form.problem)
            val isReady = when {
                form.first != null -> form.newPassword.length >= 8
                address.isBlank() || username.isBlank() -> false
                isOther || wantsPassword -> password.isNotEmpty() && (!form.wantsCode || form.code.isNotBlank())
                else -> true
            }
            MainButton(t("Check and save", "Prüfen und speichern", "Yoxla və saxla"), isReady, form.isBusy, ::go)
        }
    }
}

@Composable
private fun Field(
    value: String, label: String, icon: Int, modifier: Modifier = Modifier, hint: String? = null,
    isPassword: Boolean = false, options: KeyboardOptions, onGo: () -> Unit = {}, onChange: (String) -> Unit,
) {
    var isShown by remember { mutableStateOf(false) }
    TextField(
        value, onChange, modifier.fillMaxWidth(), label = { Text(label, maxLines = 1) }, placeholder = hint?.let { { Text(it) } }, singleLine = true, shape = MaterialTheme.shapes.medium,
        leadingIcon = { Glyph(icon, size = 20.dp) }, keyboardOptions = options, keyboardActions = KeyboardActions(onGo = { onGo() }),
        visualTransformation = if (isPassword && !isShown) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        trailingIcon = if (isPassword && value.isNotEmpty()) { { androidx.compose.material3.IconButton({ isShown = !isShown }) { Glyph(R.drawable.ic_eye, t("Show password", "Passwort zeigen", "Parolu göstər"), size = 20.dp, tint = if (isShown) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant) } } } else null,
        colors = TextFieldDefaults.colors(
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, disabledIndicatorColor = Color.Transparent,
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHighest, unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        ),
    )
}

@Composable
private fun AddressField(value: String, onChange: (String) -> Unit) = Field(
    value, t("Address", "Adresse", "Ünvan"), R.drawable.ic_server, hint = t("cloud.example.com or an IP", "cloud.example.com oder eine IP", "cloud.example.com və ya IP"),
    options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next), onChange = onChange,
)

@Composable
private fun NameField(value: String, onChange: (String) -> Unit) = Field(
    value, t("Username", "Benutzername", "İstifadəçi adı"), R.drawable.ic_users, Modifier.semantics { contentType = ContentType.Username },
    options = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Next), onChange = onChange,
)

@Composable
private fun PasswordField(value: String, label: String, isNew: Boolean = false, onGo: () -> Unit, onChange: (String) -> Unit) = Field(
    value, label, R.drawable.ic_lock, Modifier.semantics { contentType = if (isNew) ContentType.NewPassword else ContentType.Password }, isPassword = true,
    options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Go), onGo = onGo, onChange = onChange,
)

@Composable
private fun CodeField(value: String, onGo: () -> Unit, onChange: (String) -> Unit) = Field(
    value, t("Code from your authenticator app", "Code aus deiner Code-App", "Kod tətbiqindəki kod"), R.drawable.ic_shield,
    options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Number, imeAction = ImeAction.Go), onGo = onGo, onChange = onChange,
)

@Composable
private fun Problem(text: String?) = AnimatedVisibility(text != null) {
    Text(
        text.orEmpty(), Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.errorContainer).padding(horizontal = 16.dp, vertical = 12.dp),
        color = MaterialTheme.colorScheme.onErrorContainer, style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
private fun MainButton(text: String, isReady: Boolean, isBusy: Boolean, onClick: () -> Unit) =
    Button(onClick, Modifier.fillMaxWidth().height(54.dp), enabled = isReady && !isBusy, shape = MaterialTheme.shapes.medium) {
        if (isBusy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.5.dp) else Text(text, style = MaterialTheme.typography.titleMedium)
    }

/** The Buluds that the app finds by itself. It can't find one that only has a web address. @param isQuiet looks only when somebody asks */
@Composable
private fun Servers(app: App, address: String, isQuiet: Boolean = false, onChoose: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var found by remember { mutableStateOf(emptyList<Found>()) }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf<Job?>(null) }
    fun look() {
        search?.cancel()
        found = emptyList()
        search = scope.launch {
            isSearching = true
            val port = address.substringAfterLast(':', "").toIntOrNull()?.takeIf { it in 1..65535 }
            app.discovery.search(port).catch { }.collect { one -> found = (found + one).distinctBy { it.address }.sortedBy { it.address } }
            isSearching = false
            hasSearched = true
        }
    }
    // Whoever comes with a link knows the address already
    LaunchedEffect(Unit) { if (!isQuiet && address.isBlank()) look() }
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().animateContentSize(), Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            if (isSearching) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
            Text(
                when {
                    isSearching -> t("Looking for Bulud in your network", "Sucht Bulud in deinem Netzwerk", "Şəbəkənizdə Bulud axtarılır")
                    found.isNotEmpty() -> t("In your network", "In deinem Netzwerk", "Şəbəkənizdə")
                    hasSearched -> t("Found none. Type the address that you use in the browser.", "Nichts gefunden. Gib die Adresse ein, die du im Browser benutzt.", "Tapılmadı. Brauzerdə istifadə etdiyiniz ünvanı yazın.")
                    else -> t("Is it in your network?", "Ist es in deinem Netzwerk?", "O, sizin şəbəkədədir?")
                },
                Modifier.weight(1f), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
            )
            if (!isSearching) TextButton(::look) { Text(if (hasSearched) t("Search again", "Neu suchen", "Yenidən axtar") else t("Search", "Suchen", "Axtar")) }
        }
        for (one in found) {
            val isChosen = one.address == address.trim()
            Row(
                Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(if (isChosen) colors.primaryContainer else colors.surfaceContainer)
                    .clickable { onChoose(one.address) }.padding(horizontal = 16.dp, vertical = 12.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                Glyph(R.drawable.ic_cloud, size = 24.dp, tint = colors.primary)
                Column(Modifier.weight(1f)) {
                    Text(one.name ?: one.address, fontWeight = FontWeight.Medium)
                    Text(if (one.name == null) "Bulud ${one.version}" else one.address, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                }
                if (isChosen) Glyph(R.drawable.ic_check, size = 20.dp, tint = colors.primary)
            }
        }
    }
}
