package com.novaplay.tv

import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.net.http.SslError
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * WebView de televisión que carga el frontend de NovaPlay del servidor autorizado.
 * - Navegación restringida al origen autorizado; HTTPS inválido nunca se acepta; sin puente JS nativo.
 * - Atrás: sale de pantalla completa → cierra menús/reproductor (Escape sintético hacia la página) → confirma salida en la portada.
 * - Reconexión con backoff; una caída del canal de control NO recarga la página ni reinicia la reproducción.
 */
class WebActivity : Activity() {
    companion object {
        const val EXTRA_URL = "url"
        private const val TAG = "NovaPlayTV"
        private const val HEALTH_EVERY_MS = 15_000L
        private const val PLAYING_POLL_MS = 5_000L
        private const val PROBE_JS = "(function(){var p=location.pathname;var m=!!document.querySelector('[aria-modal=\"true\"]');var f=!!document.fullscreenElement;return (p==='/'&&!m&&!f)?'root':'inner'})()"
        private const val ESCAPE_JS = "(function(){var t=document.activeElement||document.body;t.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}))})()"
        private const val PLAYING_JS = "(function(){var v=document.querySelector('video');return !!(v&&!v.paused&&!v.ended&&v.readyState>2)})()"
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val validator = Net.validator()
    private lateinit var store: ServerStore
    private lateinit var origin: ServerOrigin
    private lateinit var root: FrameLayout
    private var web: WebView? = null
    private lateinit var overlay: LinearLayout
    private lateinit var overlayMsg: TextView
    private lateinit var overlayHint: TextView
    private lateinit var overlayButtons: LinearLayout
    private var customView: View? = null
    private var customCb: WebChromeClient.CustomViewCallback? = null
    private var exitDialog: Dialog? = null
    private var mainFrameFailed = false
    private var failures = 0
    private var retry = 0
    private var resumed = false
    private var netCb: ConnectivityManager.NetworkCallback? = null
    private val debuggable by lazy { (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0 }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        store = ServerStore(PrefsKeyValue(this))
        val o = (UrlPolicy.parse(intent.getStringExtra(EXTRA_URL) ?: "") as? UrlResult.Ok)?.origin ?: store.load()?.origin
        if (o == null) { toMain(MainActivity.MODE_SEARCH); return }
        origin = o
        root = FrameLayout(this).apply { setBackgroundColor(Ui.BG) }
        setContentView(root)
        buildOverlay()
        createWeb()
        web?.loadUrl(origin.url)
        applyImmersive(true)
    }

    // ───────────────────────── WebView ─────────────────────────
    private fun createWeb() {
        web?.let { root.removeView(it); it.destroy() }
        val w = WebView(this)
        web = w
        w.setBackgroundColor(Ui.BG) // sin destello blanco
        w.isFocusable = true
        w.isFocusableInTouchMode = true
        if (debuggable) WebView.setWebContentsDebuggingEnabled(true) // nunca en distribución (release no es debuggable)
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION") databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false // autoplay autorizado (reproducción remota desde el iPhone)
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION") allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION") allowUniversalAccessFromFileURLs = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = userAgentString + " NovaPlayTV/${BuildInfo.VERSION}" // el servidor distingue la APK del navegador genérico
        }
        CookieManager.getInstance().apply { setAcceptCookie(true); setAcceptThirdPartyCookies(w, false) }
        w.webViewClient = client
        w.webChromeClient = chrome
        root.addView(w, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        w.requestFocus()
    }

    private val client = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val ok = NavPolicy.isAllowed(request.url.toString(), origin)
            if (!ok) Log.w(TAG, "Navegación bloqueada fuera del servidor autorizado: ${request.url.scheme}://${request.url.host}")
            return !ok // true = bloquear
        }
        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { mainFrameFailed = false }
        override fun onPageFinished(view: WebView, url: String?) {
            if (!mainFrameFailed) { failures = 0; retry = 0; hideOverlay() }
        }
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) { mainFrameFailed = true; onConnectionProblem("No se pudo cargar NovaPlay") }
        }
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) { handler.cancel() } // jamás se ignoran certificados
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "Proceso de render terminado; se recrea la WebView")
            createWeb(); web?.loadUrl(origin.url)
            return true
        }
    }

    private val chrome = object : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view; customCb = callback
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            web?.visibility = View.GONE
            applyImmersive(true)
        }
        override fun onHideCustomView() {
            val v = customView ?: return
            root.removeView(v); customView = null
            customCb?.onCustomViewHidden(); customCb = null
            web?.visibility = View.VISIBLE
            web?.requestFocus()
            applyImmersive(true)
        }
        override fun onPermissionRequest(request: PermissionRequest) { request.deny() } // sin cámara/micrófono
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply { eraseColor(Ui.BG) }
    }

    // ───────────────────────── superposición de reconexión ─────────────────────────
    private fun buildOverlay() {
        overlay = Ui.column(this).apply {
            gravity = Gravity.CENTER
            visibility = View.GONE
            isClickable = true
            addView(Ui.brand(this@WebActivity))
            overlayMsg = Ui.text(this@WebActivity, "", 26f, bold = true)
            addView(overlayMsg, Ui.lp(top = 32, ctx = this@WebActivity))
            overlayHint = Ui.text(this@WebActivity, "", 18f, Ui.MUTED)
            addView(overlayHint, Ui.lp(top = 8, ctx = this@WebActivity))
            overlayButtons = LinearLayout(this@WebActivity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
            addView(overlayButtons, Ui.lp(top = 28, ctx = this@WebActivity))
        }
        root.addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun showOverlay(msg: String, hint: String, buttons: Boolean) {
        overlayMsg.text = msg; overlayHint.text = hint
        overlayButtons.removeAllViews()
        if (buttons) {
            fun add(l: String, f: () -> Unit) = overlayButtons.addView(Ui.button(this, l) { f() }, Ui.lp().apply { leftMargin = Ui.dp(this@WebActivity, 8); rightMargin = Ui.dp(this@WebActivity, 8) })
            add("Reintentar") { retry = 0; failures = 0; checkNow() }
            add("Buscar servidor") { toMain(MainActivity.MODE_SEARCH) }
            add("Ajustes") { startActivity(Intent(this, SettingsActivity::class.java)) }
        }
        overlay.visibility = View.VISIBLE
        overlayButtons.getChildAt(0)?.requestFocus()
    }

    private fun hideOverlay() {
        if (overlay.visibility == View.VISIBLE) { overlay.visibility = View.GONE; (customView ?: web)?.requestFocus() }
    }

    // ───────────────────────── salud y reconexión ─────────────────────────
    private val healthTick = object : Runnable {
        override fun run() { if (resumed) checkNow(); main.postDelayed(this, HEALTH_EVERY_MS) }
    }

    private fun checkNow() {
        io.execute {
            val v = validator.validate(origin)
            main.post {
                if (isFinishing || !resumed) return@post
                if (v is Validation.Ok) onServerUp() else onConnectionProblem((v as Validation.Fail).reason)
            }
        }
    }

    private fun onServerUp() {
        failures = 0; retry = 0
        if (mainFrameFailed) { mainFrameFailed = false; web?.reload() } // solo si la página no llegó a cargar
        else hideOverlay() // la página sigue viva: el canal SSE se reconecta solo y la reproducción no se toca
    }

    private val retryRunnable = Runnable { checkNow() }

    private fun onConnectionProblem(reason: String) {
        failures++
        // Un fallo suelto no interrumpe nada; a partir del segundo se avisa.
        if (failures < 2 && !mainFrameFailed) return
        main.removeCallbacks(retryRunnable)
        if (retry >= Backoff.MAX_ATTEMPTS) {
            showOverlay("NovaPlay no está disponible", "$reason\nEs posible que el servidor haya cambiado de dirección.", buttons = true)
            return
        }
        val wait = Backoff.delayMs(retry++)
        showOverlay("Reconectando con NovaPlay…", "Intento $retry de ${Backoff.MAX_ATTEMPTS} · próximo en ${wait / 1000} s", buttons = true)
        main.postDelayed(retryRunnable, wait)
    }

    private fun registerNetwork() {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { main.post { if (resumed) { retry = 0; checkNow() } } }
        }
        netCb = cb
        try { cm.registerDefaultNetworkCallback(cb) } catch (_: Exception) { netCb = null }
    }

    // ───────────────────────── reproducción: pantalla encendida solo si hay vídeo ─────────────────────────
    private val playingTick = object : Runnable {
        override fun run() {
            web?.evaluateJavascript(PLAYING_JS) { r ->
                if (r == "true") window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            if (resumed) main.postDelayed(this, PLAYING_POLL_MS)
        }
    }

    // ───────────────────────── mando ─────────────────────────
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) handleBack()
            return true // se procesa una sola vez; el resto de teclas (D-pad, OK, multimedia) las gestiona la WebView / el foco de NovaPlay
        }
        return super.dispatchKeyEvent(event)
    }

    private fun handleBack() {
        if (exitDialog?.isShowing == true) { exitDialog?.dismiss(); return }
        if (customView != null) { chrome.onHideCustomView(); return } // 2) salir de pantalla completa
        if (overlay.visibility == View.VISIBLE) { confirmExit(); return }
        val w = web ?: return confirmExit()
        w.evaluateJavascript(PROBE_JS) { r ->
            if (r?.contains("root") == true) confirmExit() // 4) portada: confirmar salida
            else w.evaluateJavascript(ESCAPE_JS, null) // 1) cerrar menú · 3) volver: lo resuelve el sistema de foco/navegación de NovaPlay
        }
    }

    private fun confirmExit() {
        val d = Dialog(this)
        d.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val col = Ui.column(this).apply {
            setPadding(Ui.dp(this@WebActivity, 40), Ui.dp(this@WebActivity, 32), Ui.dp(this@WebActivity, 40), Ui.dp(this@WebActivity, 32))
            background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = Ui.dp(this@WebActivity, 20).toFloat(); setColor(Ui.BG); setStroke(Ui.dp(this@WebActivity, 1), 0xFF33334A.toInt()) }
            addView(Ui.text(this@WebActivity, "¿Salir de NovaPlay?", 26f, bold = true))
            val keep = Ui.button(this@WebActivity, "Seguir viendo", primary = true) { d.dismiss() }
            addView(keep, Ui.lp(top = 20, ctx = this@WebActivity))
            addView(Ui.button(this@WebActivity, "Ajustes de NovaPlay TV") { d.dismiss(); startActivity(Intent(this@WebActivity, SettingsActivity::class.java)) }, Ui.lp(top = 10, ctx = this@WebActivity))
            addView(Ui.button(this@WebActivity, "Salir") { d.dismiss(); finishAffinity() }, Ui.lp(top = 10, ctx = this@WebActivity))
        }
        d.setContentView(col)
        d.window?.setBackgroundDrawableResource(android.R.color.transparent)
        d.setOnDismissListener { applyImmersive(true) }
        exitDialog = d
        d.show()
        (col.getChildAt(1) as? View)?.requestFocus()
    }

    // ───────────────────────── ciclo de vida ─────────────────────────
    override fun onResume() {
        super.onResume()
        if (web == null) return
        resumed = true
        web?.onResume()
        registerNetwork()
        main.post(healthTick); main.post(playingTick)
        applyImmersive(true)
        if (AppState.reloadWeb) { AppState.reloadWeb = false; mainFrameFailed = false; web?.loadUrl(origin.url) }
    }

    override fun onPause() {
        resumed = false
        main.removeCallbacks(healthTick); main.removeCallbacks(playingTick); main.removeCallbacks(retryRunnable)
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // sin reproducción no se mantiene la pantalla encendida
        web?.evaluateJavascript("document.querySelectorAll('video').forEach(function(v){v.pause()})", null)
        web?.onPause()
        netCb?.let { try { (getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) } catch (_: Exception) {} }
        netCb = null
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        web?.let { root.removeView(it); it.destroy() }
        web = null
        super.onDestroy()
    }

    private fun toMain(mode: String) {
        startActivity(Intent(this, MainActivity::class.java).putExtra(MainActivity.EXTRA_MODE, mode).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }

    @Suppress("DEPRECATION")
    private fun applyImmersive(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            window.insetsController?.let {
                if (on) { it.hide(android.view.WindowInsets.Type.systemBars()); it.systemBarsBehavior = android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE }
                else it.show(android.view.WindowInsets.Type.systemBars())
            }
        } else {
            window.decorView.systemUiVisibility = if (on) (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION) else 0
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersive(true)
    }
}
