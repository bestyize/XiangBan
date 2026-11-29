package xyz.xiangban.offline

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.PopupMenu
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import xyz.xiangban.xiaoban.RuntimeV2Storage
import java.net.URLConnection
import kotlin.math.roundToInt

/** A single packaged work. All resource requests are answered locally, with no Android permissions. */
class WorkActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var runtimeInfo: JSONObject? = null
    private var bridgeScript: ScriptHandler? = null
    private var document: JavaScriptReplyProxy? = null
    private var visible = false
    private var ready = false
    private var closing = false
    private var failed = false
    private var playing = false
    private var isGame = false
    private val timeout = Runnable { if (!ready && !isFinishing) fail("作品没有在 10 秒内完成启动") }
    private val origin = "https://work.xiaoban.invalid"
    private val segments = Regex("[A-Za-z0-9_-][A-Za-z0-9._-]*")
    private fun dp(n: Int) = (n * resources.displayMetrics.density).roundToInt()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            fail("请更新 Android 系统 WebView 后再打开作品")
            return
        }
        val manifest = assets.open("work/manifest.json").bufferedReader().use { JSONObject(it.readText()) }
        isGame = manifest.getString("kind") == "game"
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        root = FrameLayout(this)
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        val menu = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
            text = "⋮"
            setTextSize(TypedValue.COMPLEX_UNIT_DIP, 16f)
            contentDescription = "作品菜单"
            setPadding(0, 0, 0, 0)
            minHeight = 0
            minWidth = 0
            setOnClickListener { anchor ->
                PopupMenu(this@WorkActivity, anchor).apply {
                    menu.add("重新打开").setOnMenuItemClickListener { recreate(); true }
                    menu.add("退出作品").setOnMenuItemClickListener { closeWork(); true }
                }.show()
            }
        }
        val menuLayout = FrameLayout.LayoutParams(dp(48), dp(48), Gravity.TOP or Gravity.RIGHT)
        root.addView(menu, menuLayout)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            setSupportMultipleWindows(false)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                assetPath(request.url) == null
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val path = assetPath(request.url)
                if (request.method == "GET" && path != null) {
                    val input = try { assets.open("work/$path") } catch (_: java.io.IOException) { null }
                    if (input != null) return WebResourceResponse(mime(path), null, 200, "OK", mapOf(
                        "Content-Security-Policy" to "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'",
                        "Cache-Control" to "no-store",
                    ), input)
                }
                return WebResourceResponse("text/plain", "UTF-8", 404, "Not found", emptyMap(), null)
            }
        }
        val bridge = assets.open("bridge.js").bufferedReader().use { it.readText() }
            .replace("__XB_CAPABILITIES__", "[]")
        WebViewCompat.addWebMessageListener(web, "xbNative", setOf(origin)) { _, message, source, mainFrame, reply ->
            if (mainFrame && source.toString().trimEnd('/') == origin) message.data?.let { receive(it, reply) }
        }
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::back)
        }
        val entryUrl = "$origin/${manifest.getString("entry")}"
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val menuRight = safe.right + dp(8)
            if (menuLayout.topMargin != safe.top || menuLayout.rightMargin != menuRight) {
                menuLayout.topMargin = safe.top
                menuLayout.rightMargin = menuRight
                menu.layoutParams = menuLayout
            }
            val previous = runtimeInfo
            val next = info(safe, menuLayout)
            if (previous?.toString() != next.toString()) {
                runtimeInfo = next
                val dark = next.getString("theme") == "dark"
                menu.setTextColor(if (dark) Color.WHITE else Color.DKGRAY)
                menu.setShadowLayer(dp(1).toFloat(), 0f, 0f, if (dark) Color.DKGRAY else Color.WHITE)
                // Each new document can read the current geometry in its first inline script.
                bridgeScript?.remove()
                bridgeScript = WebViewCompat.addDocumentStartJavaScript(
                    web, bridge.replace("__XB_INITIAL_INFO__", next.toString()), setOf(origin),
                )
                if (previous == null) {
                    web.loadUrl(entryUrl)
                    web.postDelayed(timeout, 10_000)
                } else {
                    if (previous.getString("orientation") != next.getString("orientation")) event("orientation", next.getString("orientation"))
                    if (previous.getString("theme") != next.getString("theme")) event("theme", next.getString("theme"))
                    if (previous.getJSONObject("safeArea").toString() != next.getJSONObject("safeArea").toString() ||
                        previous.getJSONObject("capsule").toString() != next.getJSONObject("capsule").toString()) {
                        event("safearea", JSONObject().put("safeArea", next.getJSONObject("safeArea")).put("capsule", next.getJSONObject("capsule")))
                    }
                }
            }
            insets
        }
        setContentView(root)
        updateSystemBars()
    }

    @Suppress("DEPRECATION")
    private fun updateSystemBars() {
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= 28) window.navigationBarDividerColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= 29) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
        val config = resources.configuration
        WindowCompat.getInsetsController(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            val light = config.uiMode and Configuration.UI_MODE_NIGHT_MASK != Configuration.UI_MODE_NIGHT_YES
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
            if (config.orientation == Configuration.ORIENTATION_LANDSCAPE) hide(WindowInsetsCompat.Type.systemBars())
            else show(WindowInsetsCompat.Type.systemBars())
        }
        ViewCompat.requestApplyInsets(root)
    }

    private fun assetPath(url: Uri): String? {
        if (url.scheme != "https" || url.encodedAuthority != "work.xiaoban.invalid") return null
        val path = url.encodedPath?.removePrefix("/") ?: return null
        return path.takeIf { it.split('/').all(segments::matches) }
    }

    private fun mime(path: String): String = when (path.substringAfterLast('.').lowercase()) {
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "svg" -> "image/svg+xml"
        "woff2" -> "font/woff2"
        "glb" -> "model/gltf-binary"
        "gltf" -> "model/gltf+json"
        "ogg" -> "audio/ogg"
        else -> URLConnection.guessContentTypeFromName(path) ?: "application/octet-stream"
    }

    private fun info(safe: Insets, menu: FrameLayout.LayoutParams): JSONObject {
        val cfg = resources.configuration
        val scale = resources.displayMetrics.density
        return JSONObject().put("platform", "android").put("sdkVersion", 2)
            .put("orientation", if (cfg.orientation == Configuration.ORIENTATION_LANDSCAPE) "landscape" else "portrait")
            .put("theme", if (cfg.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES) "dark" else "light")
            .put("locale", cfg.locales[0].toLanguageTag()).put("query", JSONObject()).put("legacySave", JSONObject.NULL)
            .put("safeArea", JSONObject().put("top", safe.top / scale).put("right", safe.right / scale)
                .put("bottom", safe.bottom / scale).put("left", safe.left / scale))
            .put("capsule", JSONObject().put("top", menu.topMargin / scale).put("right", menu.rightMargin / scale)
                .put("width", menu.width / scale).put("height", menu.height / scale))
    }

    private fun receive(payload: String, reply: JavaScriptReplyProxy) {
        if (isDestroyed || payload.length > RuntimeV2Storage.MAX_MESSAGE_BYTES) return
        val call = runCatching { JSONObject(payload) }.getOrNull() ?: return
        if (call.optString("channel") != "xiaban.app" || call.optInt("protocol") != 2 || call.optString("kind") != "call") return
        val params = call.optJSONObject("params") ?: JSONObject()
        fun result(value: Any? = null, code: String? = null) {
            if (isDestroyed || document !== reply) return
            val msg = envelope("result").put("id", call.opt("id")).put("ok", code == null)
            if (code == null) msg.put("value", value ?: JSONObject.NULL) else msg.put("error", JSONObject().put("code", code))
            reply.postMessage(msg.toString())
        }
        when (val method = call.optString("method")) {
            "document.connect" -> { document = reply; result(JSONObject().put("info", runtimeInfo)); if (visible) event("show") }
            "ready" -> { ready = true; web.removeCallbacks(timeout); result() }
            "document.error" -> { result(); if (!ready) fail("作品启动时出错") }
            "exit" -> { result(); closeWork() }
            "storage.get", "storage.set", "storage.remove", "storage.keys" ->
                RuntimeV2Storage.submit(filesDir.resolve("work-storage.json"), method, params, payload, ::result)
            "game.start" -> if (isGame && ready) { playing = true; result() } else result(code = "invalid")
            "game.progress", "game.result" -> {
                if (playing && params.optDouble("score").let { it.isFinite() && it >= 0 && it == it.toLong().toDouble() }) {
                    if (method == "game.result") playing = false
                    result()
                } else result(code = "invalid")
            }
            "game.session" -> if (isGame) result() else result(code = "invalid")
            else -> result(code = "unsupported")
        }
    }

    private fun envelope(kind: String) = JSONObject().put("protocol", 2).put("channel", "xiaban.host").put("kind", kind)
    private fun event(name: String, data: Any = JSONObject.NULL) =
        document?.postMessage(envelope("event").put("name", name).put("data", data).toString())

    override fun onResume() {
        super.onResume()
        if (::root.isInitialized) updateSystemBars()
        visible = true
        event("show")
    }
    override fun onPause() { if (visible) event("hide"); visible = false; super.onPause() }
    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        if (::root.isInitialized) updateSystemBars()
    }
    @Deprecated("System back also handles work history")
    override fun onBackPressed() = back()
    private fun back() { if (::web.isInitialized && web.canGoBack()) web.goBack() else closeWork() }
    private fun closeWork() {
        if (closing) return
        closing = true
        if (!::web.isInitialized) { finish(); return }
        if (visible) { visible = false; event("hide") }
        web.postDelayed({ RuntimeV2Storage.afterWrites { if (!isDestroyed) finish() } }, 500)
    }
    private fun fail(message: String) {
        if (failed || closing || isFinishing || isDestroyed) return
        failed = true
        if (::web.isInitialized) web.removeCallbacks(timeout)
        AlertDialog.Builder(this).setMessage(message).setPositiveButton("重新打开") { _, _ -> recreate() }
            .setNegativeButton("退出作品") { _, _ -> closeWork() }.setOnCancelListener { closeWork() }.show()
    }
    override fun onDestroy() {
        document = null
        bridgeScript?.remove()
        if (::web.isInitialized) {
            web.removeCallbacks(timeout)
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }
}
