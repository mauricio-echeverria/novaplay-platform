package com.novaplay.tv

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import java.net.HttpURLConnection
import java.net.URL

object Net {
    /** GET sencillo con tiempos cortos, sin redirecciones y sin cuerpo grande (máx. 64 KB). Solo se usa para NovaPlay en la LAN. */
    fun get(url: String, timeoutMs: Int = 3_000): HttpReply? = try {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = timeoutMs
        c.readTimeout = timeoutMs
        c.instanceFollowRedirects = false
        c.setRequestProperty("User-Agent", "NovaPlayTV/${BuildInfo.VERSION}")
        try {
            val code = c.responseCode
            val body = (if (code in 200..299) c.inputStream else c.errorStream)?.use { it.readNBytes(65_536).toString(Charsets.UTF_8) }.orEmpty()
            HttpReply(code, body)
        } finally { c.disconnect() }
    } catch (_: Exception) { null }

    fun validator() = ServerValidator({ get(it) })

    fun hasNetwork(ctx: Context): Boolean {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) || caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
    }
}

/** Señales entre pantallas (Ajustes → WebView) dentro del mismo proceso. */
object AppState { @Volatile var reloadWeb = false }

object BuildInfo { const val VERSION = "1.0.0" }

/**
 * Descubrimiento `_novaplay._tcp` con NsdManager. Resuelve de uno en uno (limitación de NsdManager),
 * entrega cada servicio resuelto en el hilo principal y se detiene sola tras [timeoutMs].
 * No escanea puertos ni direcciones: solo escucha anuncios mDNS.
 */
class NsdDiscovery(private val ctx: Context, private val onFound: (Found) -> Unit, private val onDone: () -> Unit) {
    private val nsd = ctx.applicationContext.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val main = Handler(Looper.getMainLooper())
    private var multicast: WifiManager.MulticastLock? = null
    private var listener: NsdManager.DiscoveryListener? = null
    private val pending = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    @Volatile private var active = false

    fun start(timeoutMs: Long = 8_000) {
        if (active) return
        active = true
        try {
            val wifi = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            multicast = wifi.createMulticastLock("novaplay-nsd").apply { setReferenceCounted(false); acquire() }
        } catch (_: Exception) {}
        val l = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onServiceFound(info: NsdServiceInfo) { main.post { pending.add(info); next() } }
            override fun onServiceLost(info: NsdServiceInfo) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { main.post { stop() } }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
        }
        listener = l
        try { nsd.discoverServices("_novaplay._tcp", NsdManager.PROTOCOL_DNS_SD, l) } catch (_: Exception) { stop(); return }
        main.postDelayed({ stop() }, timeoutMs)
    }

    @Suppress("DEPRECATION")
    private fun next() {
        if (resolving || !active) return
        val info = pending.removeFirstOrNull() ?: return
        resolving = true
        try {
            nsd.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) { main.post { resolving = false; next() } }
                override fun onServiceResolved(s: NsdServiceInfo) {
                    val host = s.host?.hostAddress?.substringBefore('%')
                    main.post {
                        resolving = false
                        if (host != null && s.port in 1..65535 && active) onFound(Found(s.serviceName ?: "NovaPlay", host, s.port))
                        next()
                    }
                }
            })
        } catch (_: Exception) { resolving = false; next() }
    }

    fun stop() {
        if (!active) return
        active = false
        main.removeCallbacksAndMessages(null)
        try { listener?.let { nsd.stopServiceDiscovery(it) } } catch (_: Exception) {}
        try { multicast?.release() } catch (_: Exception) {}
        listener = null
        pending.clear()
        onDone()
    }
}
