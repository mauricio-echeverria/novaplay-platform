package com.novaplay.tv

import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import java.util.concurrent.Executors

/**
 * Pantalla inicial nativa: busca el servidor (guardado → mDNS), valida que sea NovaPlay y abre la WebView.
 * Estados: buscando · encontrado · conectando · conectado · no disponible · error de red.
 */
class MainActivity : Activity() {
    enum class State { SEARCHING, FOUND, CONNECTING, CONNECTED, UNAVAILABLE, NETWORK_ERROR }

    companion object {
        const val EXTRA_MODE = "mode"
        const val MODE_AUTO = "auto"
        const val MODE_SEARCH = "search"
        const val MODE_MANUAL = "manual"
    }

    private val store by lazy { ServerStore(PrefsKeyValue(this)) }
    private val io = Executors.newCachedThreadPool()
    private val main = Handler(Looper.getMainLooper())
    private val validator = Net.validator()

    private lateinit var status: TextView
    private lateinit var detail: TextView
    private lateinit var progress: ProgressBar
    private lateinit var servers: LinearLayout
    private lateinit var actions: LinearLayout
    private lateinit var manualBox: LinearLayout
    private lateinit var input: EditText
    private lateinit var manualMsg: TextView

    private var nsd: NsdDiscovery? = null
    private var found: List<Found> = emptyList()
    private var runId = 0
    private var outstanding = 0
    private var discoveryDone = false
    private var state = State.SEARCHING

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildUi()
        handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    private fun handle(i: Intent) {
        when (i.getStringExtra(EXTRA_MODE) ?: MODE_AUTO) {
            MODE_MANUAL -> { begin(auto = false, discover = false); showManual(true) }
            MODE_SEARCH -> begin(auto = false, discover = true)
            else -> begin(auto = true, discover = true)
        }
    }

    // ───────────────────────── UI ─────────────────────────
    private fun buildUi() {
        val root = Ui.column(this).apply { gravity = Gravity.CENTER; setPadding(Ui.dp(this@MainActivity, 64), Ui.dp(this@MainActivity, 32), Ui.dp(this@MainActivity, 64), Ui.dp(this@MainActivity, 32)) }
        root.addView(Ui.brand(this))
        status = Ui.text(this, "", 26f, bold = true)
        root.addView(status, Ui.lp(top = 36, ctx = this))
        detail = Ui.text(this, "", 18f, Ui.MUTED)
        root.addView(detail, Ui.lp(top = 8, ctx = this))
        progress = ProgressBar(this).apply { isIndeterminate = true; indeterminateTintList = ColorStateList.valueOf(Ui.SECONDARY) }
        root.addView(progress, Ui.lp(Ui.dp(this, 40), Ui.dp(this, 40), 20, this))
        servers = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL }
        root.addView(servers, Ui.lp(top = 16, ctx = this))
        manualBox = buildManual()
        root.addView(manualBox, Ui.lp(top = 16, ctx = this))
        actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        root.addView(actions, Ui.lp(top = 28, ctx = this))
        setContentView(root)
    }

    private fun buildManual(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        visibility = View.GONE
        input = EditText(this@MainActivity).apply {
            hint = "http://novaplay.local:3000"
            setHintTextColor(Ui.MUTED); setTextColor(Ui.TEXT); setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 22f)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_DONE
            setSingleLine(true)
            setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_DONE) { tryManual(); true } else false }
        }
        addView(input, LinearLayout.LayoutParams(Ui.dp(this@MainActivity, 560), LinearLayout.LayoutParams.WRAP_CONTENT))
        manualMsg = Ui.text(this@MainActivity, "Escribe la IP o el nombre (ej. 192.168.1.20:3000 o novaplay.local). Sin puerto se usa 3000.", 16f, Ui.MUTED)
        addView(manualMsg, Ui.lp(top = 8, ctx = this@MainActivity))
        val row = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        row.addView(Ui.button(this@MainActivity, "Probar y guardar", primary = true) { tryManual() })
        row.addView(Ui.button(this@MainActivity, "Cancelar") { showManual(false) }, Ui.lp().apply { leftMargin = Ui.dp(this@MainActivity, 16) })
        addView(row, Ui.lp(top = 16, ctx = this@MainActivity))
    }

    private fun showManual(on: Boolean) {
        manualBox.visibility = if (on) View.VISIBLE else View.GONE
        if (on) {
            store.load()?.let { if (input.text.isNullOrEmpty()) input.setText(it.origin.url) }
            input.requestFocus()
        } else renderActions()
    }

    private fun setState(s: State, msg: String, hint: String = "") {
        state = s
        status.text = msg
        status.setTextColor(when (s) { State.CONNECTED -> Ui.OK; State.UNAVAILABLE, State.NETWORK_ERROR -> Ui.ERROR; else -> Ui.TEXT })
        detail.text = hint
        progress.visibility = if (s == State.SEARCHING || s == State.CONNECTING) View.VISIBLE else View.GONE
        renderActions()
    }

    private fun renderActions() {
        actions.removeAllViews()
        servers.removeAllViews()
        val saved = store.load()
        for (f in found) {
            val isSaved = saved?.origin?.host == f.host && saved.origin.port == f.port
            servers.addView(Ui.button(this, "${f.name}  ·  ${f.host}:${f.port}" + if (isSaved) "  (guardado)" else "", primary = true) { choose(f) }, Ui.lp(top = 10, ctx = this))
        }
        fun add(label: String, f: () -> Unit) = actions.addView(Ui.button(this, label) { f() }, Ui.lp().apply { leftMargin = Ui.dp(this@MainActivity, 8); rightMargin = Ui.dp(this@MainActivity, 8) })
        if (state != State.CONNECTING && state != State.CONNECTED) {
            add(if (state == State.SEARCHING) "Buscar de nuevo" else "Reintentar") { begin(auto = false, discover = true) }
            add("Configuración manual") { showManual(true) }
            add("Ajustes") { startActivity(Intent(this, SettingsActivity::class.java)) }
        }
        val first = if (servers.childCount > 0) servers.getChildAt(0) else if (actions.childCount > 0) actions.getChildAt(0) else null
        if (manualBox.visibility != View.VISIBLE) first?.requestFocus()
    }

    // ───────────────────────── flujo ─────────────────────────
    private fun begin(auto: Boolean, discover: Boolean) {
        val id = ++runId
        nsd?.stop(); nsd = null
        found = emptyList(); outstanding = 0; discoveryDone = false
        if (!Net.hasNetwork(this)) { setState(State.NETWORK_ERROR, "Sin conexión de red", "Comprueba el Wi-Fi del Chromecast y vuelve a intentarlo."); return }
        val saved = store.load()
        if (auto && saved != null) {
            setState(State.CONNECTING, "Conectando con ${saved.name}…", saved.origin.url)
            io.execute {
                val v = validator.validate(saved.origin)
                main.post {
                    if (id != runId) return@post
                    if (v is Validation.Ok) { setState(State.CONNECTED, "Conectado", saved.origin.url); openWeb(saved.origin) }
                    else discover(id, "El servidor guardado (${saved.origin.host}) no responde. Buscando NovaPlay en la red…")
                }
            }
        } else if (discover) discover(id, saved?.let { "Servidor guardado: ${it.origin.url}" } ?: "")
        else setState(State.UNAVAILABLE, "Configuración manual", "")
    }

    private fun discover(id: Int, hint: String) {
        setState(State.SEARCHING, "Buscando servidor NovaPlay…", hint)
        val d = NsdDiscovery(this, onFound = { f -> onFound(id, f) }, onDone = { main.post { if (id == runId) { discoveryDone = true; finishDiscovery() } } })
        nsd = d
        d.start()
    }

    private fun onFound(id: Int, f: Found) {
        if (id != runId) return
        val origin = (UrlPolicy.parse("http://${f.host}:${f.port}") as? UrlResult.Ok)?.origin ?: return
        outstanding++
        io.execute {
            val v = validator.validate(origin) // se exige respuesta de NovaPlay, no basta con el nombre anunciado
            main.post {
                outstanding--
                if (id == runId && v is Validation.Ok) {
                    found = FoundList.merge(found, f)
                    setState(State.FOUND, "Servidor encontrado", "Selecciona el servidor para conectarte y recordarlo.")
                }
                finishDiscovery()
            }
        }
    }

    private fun finishDiscovery() {
        if (!discoveryDone || outstanding > 0) return
        if (found.isEmpty()) {
            val saved = store.load()
            setState(State.UNAVAILABLE, "No se encontró NovaPlay en la red",
                "Comprueba que el servidor esté encendido y en la misma red." + (saved?.let { " Último servidor: ${it.origin.url}." } ?: "") + " También puedes escribir la dirección a mano.")
        } else if (state != State.FOUND) setState(State.FOUND, "Servidor encontrado", "Selecciona el servidor para conectarte y recordarlo.")
    }

    private fun choose(f: Found) {
        val origin = (UrlPolicy.parse("http://${f.host}:${f.port}") as? UrlResult.Ok)?.origin ?: return
        val prev = store.load()
        store.save(SavedServer(origin, f.name))
        runId++
        nsd?.stop()
        setState(State.CONNECTED, "Conectado a ${f.name}", origin.url + if (prev != null && prev.origin != origin) "\nAl cambiar de dirección tendrás que elegir perfil y volver a vincular el dispositivo." else "")
        openWeb(origin)
    }

    private fun tryManual() {
        val res = UrlPolicy.parse(input.text.toString())
        if (res is UrlResult.Error) { manualMsg.text = res.message; manualMsg.setTextColor(Ui.ERROR); return }
        val origin = (res as UrlResult.Ok).origin
        manualMsg.text = "Probando ${origin.url}…"; manualMsg.setTextColor(Ui.MUTED)
        io.execute {
            val v = validator.validate(origin)
            main.post {
                if (v is Validation.Ok) {
                    store.save(SavedServer(origin, origin.host))
                    runId++
                    showManual(false)
                    setState(State.CONNECTED, "Conectado", origin.url)
                    openWeb(origin)
                } else {
                    manualMsg.text = (v as Validation.Fail).reason; manualMsg.setTextColor(Ui.ERROR)
                }
            }
        }
    }

    private fun openWeb(origin: ServerOrigin) {
        startActivity(Intent(this, WebActivity::class.java).putExtra(WebActivity.EXTRA_URL, origin.url))
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && manualBox.visibility == View.VISIBLE) { showManual(false); return true }
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        runId++
        nsd?.stop()
        super.onDestroy()
    }
}
