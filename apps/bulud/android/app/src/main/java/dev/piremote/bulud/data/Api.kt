package dev.piremote.bulud.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit

val json = Json {
    coerceInputValues = true
    ignoreUnknownKeys = true
}

/** Bulud said no. The word is for the app, like "changed". */
class ApiError(val status: Int, val word: String, message: String) : IOException(message)

/** Bulud does not know the ticket any more */
class SignedOut : IOException("Sign in again")

/** There is an answer, but not the one of a Bulud that knows this app */
class NotBulud(val isOld: Boolean) : IOException("no-bulud")

class NoAddress : IOException("no-address")

class Api(private val account: Account) {
    private val simple = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addInterceptor { chain -> chain.proceed(chain.request().newBuilder().header("User-Agent", Account.AGENT).build()) }
        .build()

    /** Shows the ticket with each request to our Bulud, and to nobody else. So it never follows to another address. */
    val http: OkHttpClient = simple.newBuilder().followRedirects(false).addInterceptor(::authorize).build()

    private fun authorize(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val server = account.person.value?.server ?: throw SignedOut()
        val ticket = account.ticket ?: throw SignedOut()
        if (Address.base(request.url) != server) return chain.proceed(request)
        val response = chain.proceed(request.signed(ticket))
        // Something else may answer with 401 as well, such as the page of a hotel's Wi-Fi
        if (response.code == 401 && "\"out\"" in response.peekBody(500).string()) {
            response.close()
            if (account.ticket == ticket) account.forget()
            throw SignedOut()
        }
        return response
    }

    private fun Request.signed(ticket: String) =
        newBuilder().header("Cookie", "${Account.COOKIE}=$ticket").header("X-Bulud", "1").build()

    // ---- coming in

    /** Finds the Bulud behind what somebody typed. Asks all likely places at once, and takes the best that answers. */
    suspend fun find(typed: String): Place = coroutineScope {
        val tries = Address.tries(typed)
        if (tries.isEmpty()) throw NoAddress()
        val answers = tries.map { async { runCatching { greet(it).first } } }
        val problems = mutableListOf<Throwable>()
        for (answer in answers) answer.await().onFailure { problems += it }.onSuccess { found ->
            answers.forEach { it.cancel() }
            return@coroutineScope found
        }
        throw problems.find { it is NotBulud && it.isOld } ?: problems.find { it is NotBulud } ?: problems.first()
    }

    /** @return who is at this address, without signing in */
    suspend fun greet(server: String, vararg query: Pair<String, String>, client: OkHttpClient = simple): Pair<Place, Hello> {
        val url = "$server/api/hello".toHttpUrl().newBuilder().apply { query.forEach { addQueryParameter(it.first, it.second) } }.build()
        return client.newBuilder().callTimeout(10, TimeUnit.SECONDS).build().newCall(Request.Builder().url(url).build()).answer { response ->
            val text = response.peekBody(4096).string()
            val hello = if (response.isSuccessful) runCatching { json.decodeFromString<Hello>(text) }.getOrNull() else null
            // Older ones only say that one has to sign in
            if (hello == null) throw NotBulud(isOld = response.code == 401 && "\"error\":\"out\"" in text)
            // It may have sent us from http to https
            Place(Address.base(response.request.url), hello.id, hello.bulud) to hello
        }
    }

    /**
     * Whether the Bulud at this address is the one that gave us our ticket. It has to prove
     * that it knows the ticket, so nobody gets to see the ticket who did not have it before.
     */
    suspend fun isOurs(place: Place): Boolean = withContext(Dispatchers.IO) {
        val kept = sha(account.ticket ?: return@withContext false)
        val nonce = UUID.randomUUID().toString()
        greet(place.server, "session" to kept.take(16), "nonce" to nonce).second.proof == sha("$nonce:$kept")
    }

    /** Changes nothing in the app yet, so a wrong password costs nobody the connection that works */
    suspend fun signIn(place: Place, username: String, password: String, code: String): Entered = withContext(Dispatchers.IO) {
        val body = jsonOf("username" to username.trim(), "password" to password, "code" to code.trim(), "stay" to true)
        val request = Request.Builder().url("${place.server}/api/login").header("X-Bulud", "1").post(body.toString().toRequestBody(JSON)).build()
        val ticket = simple.newBuilder().followRedirects(false).build().newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw response.toError()
            response.headers("Set-Cookie").firstNotNullOfOrNull { it.substringBefore(';').split('=', limit = 2).takeIf { (name) -> name == Account.COOKIE }?.getOrNull(1) }
                ?: throw NotBulud(isOld = false)
        }
        Entered(place, ticket, call(place, ticket, "me"))
    }

    /** In place of the first password that somebody got */
    suspend fun choosePassword(entered: Entered, old: String, new: String): Entered = withContext(Dispatchers.IO) {
        call<JsonElement>(entered.place, entered.ticket, "me/password", jsonOf("old" to old, "new" to new))
        Entered(entered.place, entered.ticket, call(entered.place, entered.ticket, "me"))
    }

    private inline fun <reified T> call(place: Place, ticket: String, path: String, body: JsonObject? = null): T {
        val request = Request.Builder().url("${place.server}/api/$path").apply { if (body != null) post(body.toString().toRequestBody(JSON)) }.build()
        return simple.newCall(request.signed(ticket)).execute().use { if (it.isSuccessful) json.decodeFromString(it.body.string()) else throw it.toError() }
    }

    /** Ends a session. If Bulud is away, it forgets the session by itself some day. */
    suspend fun leave(server: String, ticket: String) = withContext(Dispatchers.IO) {
        runCatching { call<JsonElement>(Place(server, "", ""), ticket, "logout", jsonOf()) }
        Unit
    }

    fun hangUp() = http.dispatcher.cancelAll()

    // ---- once somebody is in

    fun url(path: String, vararg query: Pair<String, Any?>): HttpUrl {
        val server = account.person.value?.server ?: throw SignedOut()
        val builder = "$server/api/$path".toHttpUrl().newBuilder()
        for ((name, value) in query) if (value != null) builder.addQueryParameter(name, value.toString())
        return builder.build()
    }

    suspend fun send(method: String, url: HttpUrl, body: RequestBody? = null): String = withContext(Dispatchers.IO) {
        val needed = body ?: if (method == "GET" || method == "DELETE") null else "{}".toRequestBody(JSON)
        http.newCall(Request.Builder().url(url).method(method, needed).build()).execute().use {
            if (it.isSuccessful) it.body.string() else throw it.toError()
        }
    }

    suspend inline fun <reified T> get(path: String, vararg query: Pair<String, Any?>): T =
        json.decodeFromString(send("GET", url(path, *query)))

    suspend inline fun <reified T> post(path: String, body: JsonObject): T =
        json.decodeFromString(send("POST", url(path), body.toString().toRequestBody(JSON)))

    suspend fun change(method: String, path: String, body: JsonObject? = null) {
        send(method, url(path), body?.toString()?.toRequestBody(JSON))
    }

    companion object {
        val JSON = "application/json".toMediaType()
        private fun sha(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}

/** Waits for an answer, and hangs up as soon as nobody waits for it any more */
private suspend fun <T> Call.answer(read: (Response) -> T): T = suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = waiting.resumeWith(Result.failure(e))
        override fun onResponse(call: Call, response: Response) = waiting.resumeWith(runCatching { response.use(read) })
    })
}

fun Response.toError(): ApiError {
    val answer = runCatching { json.parseToJsonElement(body.string()).jsonObject }.getOrNull()
    fun text(name: String) = (answer?.get(name) as? JsonPrimitive)?.content
    return ApiError(code, text("error").orEmpty(), text("text") ?: "Error $code")
}

fun jsonOf(vararg values: Pair<String, Any?>): JsonObject = JsonObject(values.associate { (name, value) -> name to toJson(value) })

private fun toJson(value: Any?): JsonElement = when (value) {
    null -> JsonNull
    is JsonElement -> value
    is Boolean -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is Iterable<*> -> JsonArray(value.map(::toJson))
    else -> JsonPrimitive(value.toString())
}
