package dev.piremote.bulud.data

import android.content.Context
import android.os.Build
import android.webkit.CookieManager
import androidx.core.content.edit
import dev.piremote.bulud.BuildConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Who is signed in, and where. The app keeps the ticket that Bulud gave out, never the password. */
class Account(context: Context) {
    /** @param serverId stays the same when Bulud gets another address */
    data class Person(
        val server: String, val serverId: String, val id: String,
        val username: String, val name: String, val surname: String, val photo: Long,
    ) {
        val label get() = listOf(name, surname).filter(String::isNotBlank).joinToString(" ").ifEmpty { username }
        /** Whose files the notes of the sync are about */
        val owner get() = "$serverId $id"
    }

    private val store = context.getSharedPreferences("account", Context.MODE_PRIVATE)
    private val current = MutableStateFlow(read())
    val person: StateFlow<Person?> = current

    @Volatile var ticket: String? = store.getString("ticket", null)
        private set

    /** These two stay after signing out, so nobody has to type them again */
    val lastServer get() = store.getString("server", null).orEmpty()
    val lastName get() = store.getString("username", null).orEmpty()
    /** Whose notes the app has, also after signing out */
    val lastOwner get() = store.getString("owner", null)

    fun enter(new: Entered) {
        store.edit(commit = true) {
            putString("server", new.place.server)
            putString("serverId", new.place.id)
            putString("ticket", new.ticket)
            putString("id", new.me.id.toString())
            put(new.me)
            putString("owner", "${new.place.id} ${new.me.id}")
        }
        ticket = new.ticket
        current.value = read()
        givePages()
    }

    /** The same Bulud at another address */
    fun moveTo(server: String) {
        store.edit(commit = true) { putString("server", server) }
        current.value = read()
        givePages()
    }

    /** Somebody may change their name or photo in a browser */
    fun update(me: Me) {
        if (current.value?.id != me.id.toString()) return
        store.edit { put(me) }
        current.value = read()
    }

    private fun android.content.SharedPreferences.Editor.put(me: Me) {
        putString("username", me.username)
        putString("name", me.name)
        putString("surname", me.surname)
        putLong("photo", me.photo)
    }

    fun forget() {
        store.edit(commit = true) {
            remove("ticket")
            remove("id")
        }
        ticket = null
        current.value = null
        CookieManager.getInstance().removeAllCookies(null)
    }

    /** The pages of Bulud inside of the app come in with the same ticket */
    fun givePages() {
        val person = current.value ?: return
        val cookies = CookieManager.getInstance()
        cookies.removeAllCookies(null)
        cookies.setCookie(person.server, "$COOKIE=$ticket; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000")
    }

    private fun read(): Person? {
        val id = store.getString("id", null) ?: return null
        fun text(name: String) = store.getString(name, null).orEmpty()
        return Person(lastServer, text("serverId"), id, lastName, text("name"), text("surname"), store.getLong("photo", 0))
    }

    companion object {
        const val COOKIE = "bulud"
        /** Bulud shows it in the list of devices, and its page knows by it that it is inside of the app */
        val AGENT = "Mozilla/5.0 (Linux; Android ${Build.VERSION.RELEASE}; ${Build.MODEL.filter { it.code in 32..126 }}) BuludApp/${BuildConfig.VERSION_NAME}"
    }
}
