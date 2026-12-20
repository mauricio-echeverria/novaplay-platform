package com.novaplay.tv

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors

/** Configuración nativa accesible con el mando: estado del servidor, versiones y acciones. */
class SettingsActivity : Activity() {
    private val store by lazy { ServerStore(PrefsKeyValue(this)) }
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var statusView: TextView
    private lateinit var diagView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = store.load()
        val scroll = ScrollView(this).apply { setBackgroundColor(Ui.BG); isFillViewport = true }
        val col = Ui.column(this).apply { setPadding(Ui.dp(this@SettingsActivity, 64), Ui.dp(this@SettingsActivity, 28), Ui.dp(this@SettingsActivity, 64), Ui.dp(this@SettingsActivity, 28)) }
        scroll.addView(col)
        col.addView(Ui.brand(this))
        col.addView(Ui.text(this, "Ajustes de NovaPlay TV", 26f, bold = true), Ui.lp(top = 16, ctx = this))

        fun row(k: String, v: String): TextView {
            val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            r.addView(Ui.text(this, k, 18f, Ui.MUTED, center = false), LinearLayout.LayoutParams(Ui.dp(this, 260), LinearLayout.LayoutParams.WRAP_CONTENT))
            val t = Ui.text(this, v, 18f, center = false)
            r.addView(t)
            col.addView(r, Ui.lp(w = Ui.dp(this, 820), top = 6, ctx = this))
            return t
        }
        col.addView(View(this), Ui.lp(h = Ui.dp(this, 8)))
        row("Servidor", saved?.name ?: "Sin configurar")
        row("Dirección", saved?.origin?.host ?: "—")
        row("Puerto", saved?.origin?.port?.toString() ?: "—")
        statusView = row("Estado", if (saved == null) "Sin servidor" else "Comprobando…")
        row("Versión de la APK", BuildInfo.VERSION)
        row("Versión de Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        row("Versión de WebView", try { WebView.getCurrentWebViewPackage()?.versionName ?: "?" } catch (_: Exception) { "?" })
        row("Dispositivo", deviceName())

        fun btn(label: String, primary: Boolean = false, f: () -> Unit) = col.addView(Ui.button(this, label, primary) { f() }, Ui.lp(Ui.dp(this, 420), top = 10, ctx = this))
        col.addView(View(this), Ui.lp(h = Ui.dp(this, 12)))
        btn("Reintentar conexión", primary = true) { goMain(MainActivity.MODE_AUTO) }
        btn("Buscar servidores") { goMain(MainActivity.MODE_SEARCH) }
        btn("Cambiar servidor (manual)") { goMain(MainActivity.MODE_MANUAL) }
        btn("Reiniciar interfaz web") { AppState.reloadWeb = true; if (saved != null) goMain(MainActivity.MODE_AUTO) else finish() }
        btn("Cerrar sesión") { clearSession() }
        btn("Diagnóstico de conexión") { runDiagnostics() }
        btn("Olvidar servidor") { store.forget(); goMain(MainActivity.MODE_SEARCH) }
        btn("Volver") { finish() }
        diagView = Ui.text(this, "", 16f, Ui.MUTED, center = false)
        col.addView(diagView, Ui.lp(top = 16, ctx = this))
        setContentView(scroll)
        findFirstButton(col)?.requestFocus()

        if (saved != null) io.execute {
            val v = Net.validator().validate(saved.origin)
            main.post {
                statusView.text = when (v) { is Validation.Ok -> "Conectado (${v.latencyMs} ms)"; is Validation.Fail -> "No disponible: ${v.reason}" }
                statusView.setTextColor(if (v is Validation.Ok) Ui.OK else Ui.ERROR)
            }
        }
    }

    private fun findFirstButton(g: android.view.ViewGroup): View? {
        for (i in 0 until g.childCount) { val c = g.getChildAt(i); if (c is android.widget.Button) return c; if (c is android.view.ViewGroup) findFirstButton(c)?.let { return it } }
        return null
    }

    private fun deviceName(): String = try { Settings.Global.getString(contentResolver, "device_name") ?: Build.MODEL } catch (_: Exception) { Build.MODEL }

    private fun goMain(mode: String) {
        startActivity(Intent(this, MainActivity::class.java).putExtra(MainActivity.EXTRA_MODE, mode).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }

    /** Borra el perfil elegido y la vinculación Connect guardados en la WebView (localStorage/cookies). No revoca nada en el servidor. */
    private fun clearSession() {
        WebStorage.getInstance().deleteAllData()
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().flush()
        AppState.reloadWeb = true
        diagView.text = "Sesión cerrada en este televisor: al volver tendrás que elegir perfil y volver a vincular el dispositivo. (Los dispositivos vinculados se pueden revocar desde Perfil → Mis dispositivos o el Control Center.)"
    }

    private fun runDiagnostics() {
        diagView.text = "Ejecutando diagnóstico…"
        io.execute {
            val out = Diagnostics.run(this, store.load()?.origin)
            main.post { diagView.text = out }
        }
    }
}

object Diagnostics {
    fun run(ctx: android.content.Context, origin: ServerOrigin?): String {
        val sb = StringBuilder()
        sb.appendLine("Red: " + if (Net.hasNetwork(ctx)) "conectada" else "SIN CONEXIÓN")
        if (origin == null) { sb.appendLine("Servidor: no configurado."); return sb.toString() }
        sb.appendLine("Servidor: ${origin.url}")
        when (val v = Net.validator().validate(origin)) {
            is Validation.Ok -> sb.appendLine("NovaPlay: responde en ${v.latencyMs} ms" + if (v.legacy) " (servidor sin marca app=novaplay; modo compatible)" else " (identificado)")
            is Validation.Fail -> sb.appendLine("NovaPlay: ${v.reason}" + if (v.network) " Revisa que el servidor esté encendido y que la IP no haya cambiado (usa «Buscar servidores»)." else "")
        }
        return sb.toString().trim()
    }
}
