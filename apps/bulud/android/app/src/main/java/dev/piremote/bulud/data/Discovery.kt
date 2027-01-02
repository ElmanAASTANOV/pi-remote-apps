package dev.piremote.bulud.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.TimeUnit

/** A Bulud in the same network */
data class Found(val address: String, val name: String?, val version: String)

/** Knocks at each address of the home network, and says where a Bulud opens */
class Discovery(context: Context, private val api: Api) {
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)

    /** @param extraPort one that somebody typed */
    fun search(extraPort: Int? = null): Flow<Found> = channelFlow {
        val ports = listOfNotNull(extraPort, Address.PORT).distinct()
        for ((network, own) in homes()) {
            val client = OkHttpClient.Builder().socketFactory(network.socketFactory).followRedirects(false)
                .callTimeout(5, TimeUnit.SECONDS).build()
            // Larger networks exist, but at home the last number is the only one that differs
            for (last in 1..254) {
                val bytes = own.address.also { it[3] = last.toByte() }
                for (port in ports) launch(knocks) {
                    val host = InetAddress.getByAddress(bytes)
                    if (isOpen(network, host, port)) check(client, host, port)?.let { send(it) }
                }
            }
        }
    }.flowOn(Dispatchers.IO)

    /** Wi-Fi and cable, also while the phone prefers its mobile data */
    @Suppress("DEPRECATION")
    private fun homes(): List<Pair<Network, Inet4Address>> = connectivity.allNetworks.flatMap { network ->
        val can = connectivity.getNetworkCapabilities(network)
        val isHome = can != null && !can.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
            (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
        if (!isHome) emptyList()
        else connectivity.getLinkProperties(network)?.linkAddresses.orEmpty().map { it.address }
            .filterIsInstance<Inet4Address>().filter { it.isSiteLocalAddress }.map { network to it }
    }

    private fun isOpen(network: Network, host: InetAddress, port: Int) = try {
        network.socketFactory.createSocket().use { it.connect(InetSocketAddress(host, port), KNOCK_MILLIS) }
        true
    } catch (_: IOException) {
        false
    }

    private suspend fun check(client: OkHttpClient, host: InetAddress, port: Int): Found? = try {
        val (_, hello) = api.greet("http://${host.hostAddress}:$port", client = client)
        if (!hello.set) null
        else Found("${host.hostAddress}:$port", host.canonicalHostName.takeIf { it != host.hostAddress }?.substringBefore('.'), hello.bulud)
    } catch (_: IOException) {
        null
    }

    private companion object {
        const val KNOCK_MILLIS = 800
        /** So many at once that it takes seconds, but not so many that a router gives up */
        val knocks = Dispatchers.IO.limitedParallelism(120)
    }
}
