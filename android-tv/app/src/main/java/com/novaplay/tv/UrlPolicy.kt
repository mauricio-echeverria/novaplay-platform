package com.novaplay.tv

import java.net.URI

/** Servidor NovaPlay: origen HTTP(S) normalizado (esquema + host + puerto). */
data class ServerOrigin(val scheme: String, val host: String, val port: Int) {
    val url: String get() = "$scheme://${hostForUrl()}:$port"
    private fun hostForUrl() = if (host.contains(':')) "[$host]" else host
    override fun toString() = url
}

sealed class UrlResult {
    data class Ok(val origin: ServerOrigin) : UrlResult()
    data class Error(val message: String) : UrlResult()
}

/**
 * Validación estricta de direcciones. NovaPlay solo vive en la red local: se aceptan IPv4 privadas,
 * loopback, nombres `.local`, nombres de una sola etiqueta (p. ej. `mac-de-equipo-ejemplo`) y `localhost`.
 * Nunca dominios públicos ni IPs públicas (la WebView no debe cargar Internet).
 */
object UrlPolicy {
    const val DEFAULT_PORT = 3000

    fun parse(raw: String): UrlResult {
        var s = raw.trim()
        if (s.isEmpty()) return UrlResult.Error("Escribe la dirección del servidor.")
        if (s.length > 200) return UrlResult.Error("La dirección es demasiado larga.")
        if (s.any { it.isWhitespace() || it.isISOControl() }) return UrlResult.Error("La dirección no puede contener espacios.")
        if (!s.contains("://")) s = "http://$s"
        val uri = try { URI(s) } catch (_: Exception) { return UrlResult.Error("Dirección no válida.") }
        val scheme = uri.scheme?.lowercase() ?: return UrlResult.Error("Dirección no válida.")
        if (scheme != "http" && scheme != "https") return UrlResult.Error("Solo se admite http:// o https://.")
        if (uri.userInfo != null) return UrlResult.Error("No incluyas usuario ni contraseña en la dirección.")
        val rawHost = uri.host ?: return UrlResult.Error("Falta el nombre o la IP del servidor.")
        val host = rawHost.removePrefix("[").removeSuffix("]").lowercase()
        if (!isLocalHost(host)) return UrlResult.Error("Solo se permiten servidores de tu red local (IP privada, nombre .local o sin dominio).")
        val path = uri.rawPath.orEmpty()
        if ((path.isNotEmpty() && path != "/") || uri.rawQuery != null || uri.rawFragment != null) {
            return UrlResult.Error("Escribe solo la dirección y el puerto, sin ruta (ej. http://novaplay.local:3000).")
        }
        val port = if (uri.port == -1) (if (scheme == "https") 443 else DEFAULT_PORT) else uri.port
        if (port !in 1..65535) return UrlResult.Error("Puerto fuera de rango (1–65535).")
        return UrlResult.Ok(ServerOrigin(scheme, host, port))
    }

    fun isLocalHost(host: String): Boolean {
        if (host == "localhost") return true
        ipv4(host)?.let { return isPrivateV4(it) }
        if (host.contains(':')) return host == "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")
        if (host.endsWith(".local")) return host.length > ".local".length && labelsOk(host)
        return !host.contains('.') && labelsOk(host) // nombre de una sola etiqueta (red local)
    }

    private fun labelsOk(host: String) =
        host.split('.').all { it.isNotEmpty() && it.length <= 63 && it.all { c -> c.isLetterOrDigit() || c == '-' } && !it.startsWith('-') && !it.endsWith('-') }

    private fun ipv4(host: String): IntArray? {
        val parts = host.split('.')
        if (parts.size != 4) return null
        val n = parts.map { p -> if (p.isNotEmpty() && p.length <= 3 && p.all { it.isDigit() }) p.toInt() else return null }
        return if (n.all { it in 0..255 }) n.toIntArray() else null
    }

    private fun isPrivateV4(a: IntArray): Boolean = when {
        a[0] == 10 -> true
        a[0] == 127 -> true
        a[0] == 172 && a[1] in 16..31 -> true
        a[0] == 192 && a[1] == 168 -> true
        a[0] == 169 && a[1] == 254 -> true // link-local
        else -> false
    }
}

/** Restricción de navegación de la WebView al servidor autorizado. */
object NavPolicy {
    fun isAllowed(url: String?, origin: ServerOrigin): Boolean {
        if (url.isNullOrEmpty()) return false
        val u = try { URI(url) } catch (_: Exception) { return false }
        val scheme = u.scheme?.lowercase() ?: return false
        if (scheme == "about") return url == "about:blank"
        if (scheme == "blob") return url.startsWith("blob:${origin.url}/") || url.startsWith("blob:${origin.scheme}://${origin.host}:${origin.port}/")
        if (scheme != origin.scheme) return false
        val host = u.host?.lowercase()?.removePrefix("[")?.removeSuffix("]") ?: return false
        val port = if (u.port == -1) (if (scheme == "https") 443 else 80) else u.port
        return host == origin.host && port == origin.port
    }
}
