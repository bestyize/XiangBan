package xyz.xiangban.xiaoban.apkexport

import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import xyz.xiangban.xiaoban.business.communitynative.PlatformActions
import xyz.xiangban.xiaoban.common.community.MobileGame
import xyz.xiangban.xiaoban.common.ui.theme.ThemeState
import java.io.ByteArrayInputStream

private const val ORIGIN = "https://apk-export.xiaoban.invalid"
private const val PAGE = "$ORIGIN/index.html"

// Only the packaged interface is served from this origin. Work HTML never runs in this WebView.
private val uiAssets = mapOf(
    "index.html" to "text/html", "sheet.css" to "text/css", "icons.js" to "text/javascript",
    "sheets.js" to "text/javascript", "export.js" to "text/javascript",
    "sunflower.svg" to "image/svg+xml", "carrot.svg" to "image/svg+xml",
)

@Composable
internal fun AndroidExportSheet(exporter: AndroidOfflineApkExport, platform: PlatformActions, game: MobileGame,
                               restore: Boolean, dismiss: () -> Unit, edit: () -> Unit) {
    val scope = rememberCoroutineScope()
    val currentDismiss by rememberUpdatedState(dismiss)
    val currentEdit by rememberUpdatedState(edit)
    val session = remember(game.id, restore, exporter) {
        ExportSheetSession(exporter, platform, game, restore, scope, { currentDismiss() }, { currentEdit() })
    }
    DisposableEffect(session) { onDispose { session.dispose() } }
    val density = LocalDensity.current
    val dark = ThemeState.dark
    val accent = ThemeState.accent.id
    val nav = (WindowInsets.navigationBars.getBottom(density) / density.density).toInt()
    val supported = remember { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) }
    Dialog(onDismissRequest = { if (supported) session.back() else currentDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        DisposableEffect(window) {
            window?.apply {
                setDimAmount(0f)
                setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
                if (Build.VERSION.SDK_INT >= 31) {
                    addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                    attributes = attributes.apply { blurBehindRadius = (2 * density.density).toInt() }
                }
            }
            onDispose {}
        }
        if (supported) {
            AndroidView(factory = { context -> newExportView(context, session) },
                modifier = Modifier.fillMaxSize().imePadding(),
                onRelease = { it.stopLoading(); it.destroy() },
                update = { session.theme(accent, dark, nav) })
        } else Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("请更新 Android System WebView 后再导出 APK")
        }
    }
}

@Suppress("SetJavaScriptEnabled")
private fun newExportView(context: Context, session: ExportSheetSession) = WebView(context).apply {
    setBackgroundColor(Color.TRANSPARENT)
    settings.javaScriptEnabled = true
    settings.allowFileAccess = false
    settings.allowContentAccess = false
    settings.blockNetworkLoads = true
    settings.textZoom = 100
    settings.useWideViewPort = true
    if (Build.VERSION.SDK_INT >= 26) importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    if (Build.VERSION.SDK_INT >= 29) isForceDarkAllowed = false
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val name = request.url.encodedPath.orEmpty().removePrefix("/")
            val type = uiAssets[name]
            if (type != null && request.url.toString() == "$ORIGIN/$name" && request.method == "GET") {
                return WebResourceResponse(type, "UTF-8", context.assets.open("apk-export-ui/$name"))
            }
            return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
        }
    }
    WebViewCompat.addWebMessageListener(this, "XbExport", setOf(ORIGIN)) { _, message, origin, mainFrame, _ ->
        if (mainFrame && origin == Uri.parse(ORIGIN) && message.type == WebMessageCompat.TYPE_STRING) {
            val data = message.data
            if (data != null && data.length <= 8192) {
                runCatching { JSONObject(data) }.getOrNull()?.let(session::action)
            }
        }
    }
    session.attach(this)
    loadUrl(PAGE)
}
