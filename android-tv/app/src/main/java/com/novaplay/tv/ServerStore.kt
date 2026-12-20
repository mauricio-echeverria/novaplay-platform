package com.novaplay.tv

import android.content.Context

/** Almacén clave-valor mínimo (SharedPreferences en la app, mapa en las pruebas). */
interface KeyValue {
    fun get(key: String): String?
    fun put(key: String, value: String?)
}

class PrefsKeyValue(context: Context) : KeyValue {
    private val p = context.getSharedPreferences("novaplay_tv", Context.MODE_PRIVATE)
    override fun get(key: String): String? = p.getString(key, null)
    override fun put(key: String, value: String?) { p.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply() }
}

/** Servidor autorizado por el usuario (se guarda solo el origen y el nombre; ningún token ni credencial). */
data class SavedServer(val origin: ServerOrigin, val name: String)

class ServerStore(private val kv: KeyValue) {
    fun load(): SavedServer? {
        val url = kv.get(K_URL) ?: return null
        val origin = (UrlPolicy.parse(url) as? UrlResult.Ok)?.origin ?: run { forget(); return null }
        return SavedServer(origin, kv.get(K_NAME) ?: origin.host)
    }

    fun save(server: SavedServer) {
        kv.put(K_URL, server.origin.url)
        kv.put(K_NAME, server.name)
    }

    fun forget() { kv.put(K_URL, null); kv.put(K_NAME, null) }

    private companion object { const val K_URL = "server_url"; const val K_NAME = "server_name" }
}
