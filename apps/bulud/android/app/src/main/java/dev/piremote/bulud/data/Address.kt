package dev.piremote.bulud.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** What somebody types as the address of their Bulud: an IP, a name at home, or a domain, with or without "https" and a port */
object Address {
    const val PORT = 8099

    /** All that this could mean, the likely one first. Empty if it is no address. */
    fun tries(typed: String): List<String> {
        val text = typed.trim()
        if (text.isEmpty() || text.any(Char::isWhitespace)) return emptyList()
        val scheme = text.substringBefore("://", "").lowercase()
        if ("://" in text && scheme != "http" && scheme != "https") return emptyList()
        val url = (if (scheme.isEmpty()) "http://$text" else text).toHttpUrlOrNull() ?: return emptyList()
        val place = text.substringAfter("://").substringBefore('/').substringBefore('?').substringAfterLast('@')
        val hasPort = place.substringAfterLast(']').contains(':')
        fun at(scheme: String, port: Int? = null) = base(
            HttpUrl.Builder().scheme(scheme).host(url.host).apply { if (port != null) port(port) }.build(),
        )
        return when {
            hasPort && scheme.isNotEmpty() -> listOf(at(scheme, url.port))
            hasPort && isHome(url.host) -> listOf(at("http", url.port), at("https", url.port))
            hasPort -> listOf(at("https", url.port), at("http", url.port))
            scheme == "https" -> listOf(at("https"))
            scheme == "http" -> listOf(at("http"), at("http", PORT))
            isHome(url.host) -> listOf(at("http", PORT), at("http"), at("https"))
            else -> listOf(at("https"), at("http"), at("http", PORT))
        }
    }

    /** "http://192.168.1.20:8099", without a path and without a port that goes without saying */
    fun base(url: HttpUrl): String =
        HttpUrl.Builder().scheme(url.scheme).host(url.host).port(url.port).build().toString().trimEnd('/')

    /** As one would type it */
    fun short(server: String) = server.removePrefix("http://")

    private fun isHome(host: String) =
        ':' in host || '.' !in host || host.all { it.isDigit() || it == '.' } ||
            listOf(".local", ".lan", ".home", ".internal", ".box", ".home.arpa").any(host::endsWith)
}
