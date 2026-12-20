package com.novaplay.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun ok(s: String) = (UrlPolicy.parse(s) as UrlResult.Ok).origin
private fun err(s: String) = (UrlPolicy.parse(s) as UrlResult.Error).message

class UrlPolicyTest {
    @Test fun `normaliza IP privada con y sin puerto`() {
        assertEquals("http://192.168.1.16:3000", ok("192.168.1.16").url)
        assertEquals("http://192.168.1.5:8080", ok(" http://192.168.1.5:8080/ ").url)
        assertEquals("http://10.0.0.2:3000", ok("10.0.0.2").url)
        assertEquals("http://172.20.1.1:3000", ok("172.20.1.1").url)
    }
    @Test fun `acepta hostnames locales`() {
        assertEquals("http://novaplay.local:3000", ok("http://novaplay.local:3000").url)
        assertEquals("http://mac-de-equipo-ejemplo:3000", ok("mac-de-equipo-ejemplo").url)
        assertEquals("http://localhost:3000", ok("localhost").url)
        assertEquals("https://novaplay.local:443", ok("https://novaplay.local").url)
    }
    @Test fun `rechaza Internet`() {
        assertTrue(err("http://example.com").contains("red local"))
        assertTrue(err("8.8.8.8").contains("red local"))
        assertTrue(err("172.32.0.1").contains("red local"))
        assertTrue(err("192.169.0.1").contains("red local"))
        assertTrue(err("novaplay.com").contains("red local"))
    }
    @Test fun `rechaza esquemas, credenciales, rutas y puertos invalidos`() {
        assertTrue(err("ftp://192.168.1.2").contains("http"))
        assertTrue(err("file:///etc/passwd").contains("http"))
        assertTrue(err("javascript:alert(1)").isNotEmpty())
        assertTrue(err("http://user:pw@192.168.1.2").contains("usuario"))
        assertTrue(err("http://192.168.1.2:3000/admin").contains("sin ruta"))
        assertTrue(err("http://192.168.1.2:3000?x=1").contains("sin ruta"))
        assertTrue(err("http://192.168.1.2:70000").isNotEmpty())
        assertTrue(err("").contains("Escribe"))
        assertTrue(err("192.168.1.2 :3000").contains("espacios"))
    }
    @Test fun `ipv4 mal formada no pasa por hostname`() {
        assertTrue(err("192.168.1.256").isNotEmpty())
        assertTrue(err("192.168.1").isNotEmpty())
    }
}

class NavPolicyTest {
    private val o = ok("http://192.168.1.16:3000")
    @Test fun `solo el origen autorizado`() {
        assertTrue(NavPolicy.isAllowed("http://192.168.1.16:3000/", o))
        assertTrue(NavPolicy.isAllowed("http://192.168.1.16:3000/watch/abc?x=1", o))
        assertFalse(NavPolicy.isAllowed("http://192.168.1.17:3000/", o))
        assertFalse(NavPolicy.isAllowed("http://192.168.1.16:3001/", o))
        assertFalse(NavPolicy.isAllowed("https://192.168.1.16:3000/", o))
        assertFalse(NavPolicy.isAllowed("https://evil.example.com/", o))
        assertFalse(NavPolicy.isAllowed("http://192.168.1.16.evil.com:3000/", o))
        assertFalse(NavPolicy.isAllowed("javascript:alert(1)", o))
        assertFalse(NavPolicy.isAllowed("file:///sdcard/x", o))
        assertFalse(NavPolicy.isAllowed(null, o))
        assertFalse(NavPolicy.isAllowed("", o))
    }
    @Test fun `blob y about solo cuando corresponden`() {
        assertTrue(NavPolicy.isAllowed("blob:http://192.168.1.16:3000/uuid", o))
        assertFalse(NavPolicy.isAllowed("blob:http://evil.com/uuid", o))
        assertTrue(NavPolicy.isAllowed("about:blank", o))
        assertFalse(NavPolicy.isAllowed("about:srcdoc", o))
    }
}

class ServerValidatorTest {
    private val o = ok("http://192.168.1.16:3000")
    private fun v(vararg r: Pair<String, HttpReply?>) = ServerValidator({ u -> r.toMap()[u.removePrefix(o.url)] })
    @Test fun `acepta servidor con app novaplay`() {
        val r = v("/api/health" to HttpReply(200, """{"status":"ok","app":"novaplay","uptimeSeconds":5}""")).validate(o)
        assertTrue(r is Validation.Ok && !r.legacy)
    }
    @Test fun `no confia en otro app ni en el simple nombre`() {
        assertTrue(v("/api/health" to HttpReply(200, """{"status":"ok","app":"otra"}""")).validate(o) is Validation.Fail)
        assertTrue(v("/api/health" to HttpReply(200, """{"name":"NovaPlay"}""")).validate(o) is Validation.Fail)
        assertTrue(v("/api/health" to HttpReply(200, "<html>NovaPlay</html>")).validate(o) is Validation.Fail)
    }
    @Test fun `modo legacy exige uptime y portada con NovaPlay`() {
        val health = "/api/health" to HttpReply(200, """{"status":"ok","uptimeSeconds":12}""")
        assertTrue(v(health, "/" to HttpReply(200, "<title>NovaPlay · x</title>")).validate(o).let { it is Validation.Ok && it.legacy })
        assertTrue(v(health, "/" to HttpReply(200, "<title>Router</title>")).validate(o) is Validation.Fail)
    }
    @Test fun `errores de red y HTTP`() {
        val net = v().validate(o)
        assertTrue(net is Validation.Fail && net.network)
        val http = v("/api/health" to HttpReply(404, "")).validate(o)
        assertTrue(http is Validation.Fail && !http.network)
    }
}

class BackoffTest {
    @Test fun `crece y se limita`() {
        assertEquals(listOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L, 30_000L), (0..6).map { Backoff.delayMs(it) })
        assertEquals(2_000L, Backoff.delayMs(-3))
        assertTrue(Backoff.MAX_ATTEMPTS in 3..20)
    }
}

class FoundListTest {
    @Test fun `no duplica el mismo host y puerto`() {
        var l = emptyList<Found>()
        l = FoundList.merge(l, Found("NovaPlay", "192.168.1.2", 3000))
        l = FoundList.merge(l, Found("NovaPlay (2)", "192.168.1.2", 3000))
        l = FoundList.merge(l, Found("Otro", "192.168.1.3", 3000))
        assertEquals(listOf("192.168.1.2:3000", "192.168.1.3:3000"), l.map { it.key })
    }
}

class ServerStoreTest {
    private class Mem : KeyValue {
        val m = mutableMapOf<String, String>()
        override fun get(key: String) = m[key]
        override fun put(key: String, value: String?) { if (value == null) m.remove(key) else m[key] = value }
    }
    @Test fun `guarda carga y olvida`() {
        val kv = Mem(); val s = ServerStore(kv)
        assertNull(s.load())
        s.save(SavedServer(ok("192.168.1.9"), "NovaPlay"))
        val l = s.load()!!
        assertEquals("http://192.168.1.9:3000", l.origin.url); assertEquals("NovaPlay", l.name)
        assertTrue(ServerStore(kv).load() != null) // persiste entre instancias
        s.forget(); assertNull(s.load())
    }
    @Test fun `un valor guardado no valido se descarta`() {
        val kv = Mem(); kv.put("server_url", "http://evil.example.com:80"); kv.put("server_name", "x")
        assertNull(ServerStore(kv).load()); assertNull(kv.get("server_url"))
    }
    @Test fun `no guarda tokens ni credenciales`() {
        val kv = Mem(); ServerStore(kv).save(SavedServer(ok("192.168.1.9"), "N"))
        assertEquals(setOf("server_url", "server_name"), kv.m.keys)
    }
}
