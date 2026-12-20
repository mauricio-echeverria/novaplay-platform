package com.novaplay.tv

/** Resultado de comprobar que un host es de verdad NovaPlay. */
sealed class Validation {
    data class Ok(val latencyMs: Long, val legacy: Boolean) : Validation()
    data class Fail(val reason: String, val network: Boolean) : Validation()
}

/** Respuesta HTTP mínima (inyectable para pruebas). */
data class HttpReply(val code: Int, val body: String)

/**
 * No se confía en un servidor solo porque anuncie el nombre NovaPlay: se exige `GET /api/health` con
 * `{"status":"ok","app":"novaplay"}`. Servidores anteriores a esa marca (sin `app`) solo se aceptan si
 * además devuelven `uptimeSeconds` y la portada contiene «NovaPlay» (modo «legacy»).
 */
class ServerValidator(private val get: (url: String) -> HttpReply?, private val now: () -> Long = System::currentTimeMillis) {

    fun validate(origin: ServerOrigin): Validation {
        val t0 = now()
        val health = try { get("${origin.url}/api/health") } catch (e: Exception) { null }
            ?: return Validation.Fail("No responde (${origin.host}:${origin.port}).", network = true)
        val ms = now() - t0
        if (health.code != 200) return Validation.Fail("Respuesta HTTP ${health.code}; no parece NovaPlay.", network = false)
        if (!isOk(health.body)) return Validation.Fail("La respuesta de /api/health no es la de NovaPlay.", network = false)
        if (field(health.body, "app") == "novaplay") return Validation.Ok(ms, legacy = false)
        if (!health.body.contains("\"uptimeSeconds\"")) return Validation.Fail("El servidor no se identifica como NovaPlay.", network = false)
        val home = try { get("${origin.url}/") } catch (e: Exception) { null }
        return if (home != null && home.code == 200 && home.body.contains("NovaPlay")) Validation.Ok(ms, legacy = true)
        else Validation.Fail("El servidor no se identifica como NovaPlay.", network = false)
    }

    companion object {
        private fun field(json: String, name: String): String? =
            Regex("\"" + Regex.escape(name) + "\"\\s*:\\s*\"([^\"]{0,64})\"").find(json)?.groupValues?.get(1)
        fun isOk(json: String) = field(json, "status") == "ok"
    }
}

/** Reintentos con espera creciente y tope: 2, 4, 8, 16, 30, 30… segundos (nunca bucles de recarga sin pausa). */
object Backoff {
    private val STEPS = longArrayOf(2_000, 4_000, 8_000, 16_000, 30_000)
    fun delayMs(attempt: Int): Long = STEPS[attempt.coerceIn(0, STEPS.size - 1)]
    const val MAX_ATTEMPTS = 8
}

/** Servidor descubierto por mDNS. */
data class Found(val name: String, val host: String, val port: Int) {
    val key: String get() = "$host:$port"
}

/** Une resultados de resolución sin duplicados (mismo host:puerto) conservando el orden de llegada. */
object FoundList {
    fun merge(current: List<Found>, add: Found): List<Found> =
        if (current.any { it.key == add.key }) current else current + add
}
