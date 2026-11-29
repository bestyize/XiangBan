package xyz.xiangban.xiaoban

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.ViewTreeObserver
import android.widget.Toast
import androidx.annotation.RequiresApi
import com.caverock.androidsvg.SVG
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.util.UUID
import kotlin.coroutines.resume

/** Identifies a work without carrying runtime permissions, download URLs, or a file path. */
internal data class RuntimeWorkShortcut private constructor(val source: String, val id: String) {
    enum class PinResult { Requested, AlreadyPinned, Rejected }

    val communityId: Long? get() = if (source == "community") id.toLong() else null
    private val key: String get() = "work:$source:$id"

    fun matchesLocalSource(): Boolean =
        (bundledGameRoot(id) != null) == (source == "builtin")

    @RequiresApi(26)
    fun isPinned(activity: Activity): Boolean =
        activity.getSystemService(ShortcutManager::class.java).pinnedShortcuts.any { it.id == key && it.isEnabled }

    @RequiresApi(26)
    suspend fun pin(activity: Activity, title: String, icon: Bitmap?): Boolean {
        val result = withContext(Dispatchers.IO) {
            runCatching { requestPin(activity, title, icon) }.getOrDefault(PinResult.Rejected)
        }
        if (result == PinResult.AlreadyPinned) {
            Toast.makeText(activity, "快捷方式已在桌面", Toast.LENGTH_SHORT).show()
            return true
        }
        val askAboutPermission = if (result == PinResult.Requested) {
            delay(1_200)
            val focused = activity.hasWindowFocus()
            if (!focused) activity.awaitShortcutWindowFocus()
            delay(250)
            if (withContext(Dispatchers.IO) { runCatching { isPinned(activity) }.getOrDefault(false) }) return true
            focused
        } else true
        if (!activity.isFinishing && !activity.isDestroyed) {
            Toast.makeText(activity, "未添加到桌面", Toast.LENGTH_SHORT).show()
            if (askAboutPermission && Build.MANUFACTURER.equals("Xiaomi", ignoreCase = true)) {
                AlertDialog.Builder(activity).setTitle("尚未添加到桌面")
                    .setMessage("请在小伴的应用权限中检查「桌面快捷方式」是否已允许，然后再试。")
                    .setNegativeButton("取消", null).setPositiveButton("去设置") { _, _ -> activity.openShortcutSettings() }.show()
            }
        }
        return false
    }

    @RequiresApi(26)
    fun requestPin(activity: Activity, title: String, icon: Bitmap?): PinResult {
        val manager = activity.getSystemService(ShortcutManager::class.java)
        if (isPinned(activity)) return PinResult.AlreadyPinned
        if (!manager.isRequestPinShortcutSupported) return PinResult.Rejected
        val launch = Intent(activity, MainActivity::class.java)
            .setAction(ACTION_OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_KEY, key)
            .putExtra(EXTRA_TOKEN, UUID.randomUUID().toString())
        val shortcut = ShortcutInfo.Builder(activity, key)
            .setShortLabel(title)
            .setIcon(icon?.let {
                val scale = minOf(1f, manager.iconMaxWidth.toFloat() / it.width, manager.iconMaxHeight.toFloat() / it.height)
                val bitmap = if (scale < 1f) Bitmap.createScaledBitmap(it, (it.width * scale).toInt().coerceAtLeast(1),
                    (it.height * scale).toInt().coerceAtLeast(1), true) else it
                Icon.createWithBitmap(bitmap)
            } ?: Icon.createWithResource(activity, R.mipmap.ic_launcher))
            .setIntent(launch)
            .build()
        val result = Intent(activity, RuntimeWorkShortcutResult::class.java)
            .setData(Uri.Builder().scheme("xiaoban").authority("pinned-work").appendPath(key).build())
        val callback = PendingIntent.getBroadcast(activity, 0, result, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
        if (manager.requestPinShortcut(shortcut, callback.intentSender)) return PinResult.Requested
        callback.cancel()
        return PinResult.Rejected
    }

    companion object {
        const val ACTION_OPEN = "xyz.xiangban.xiaoban.action.OPEN_PINNED_WORK"
        private const val EXTRA_KEY = "runtime.v2.shortcut.key"
        private const val EXTRA_TOKEN = "runtime.v2.shortcut.token"

        fun forWork(gameId: String, workspace: Boolean, packId: Long): RuntimeWorkShortcut? = when {
            packId > 0 -> RuntimeWorkShortcut("community", packId.toString())
            MOBILE_GAME_ID.matches(gameId) ->
                RuntimeWorkShortcut(if (workspace) "local" else "builtin", gameId)
            else -> null
        }

        @RequiresApi(26)
        fun fromPinnedIntent(activity: Activity, intent: Intent): RuntimeWorkShortcut? {
            if (intent.action != ACTION_OPEN) return null
            val key = intent.getStringExtra(EXTRA_KEY) ?: return null
            val token = intent.getStringExtra(EXTRA_TOKEN) ?: return null
            val parts = key.split(':', limit = 4)
            if (parts.size != 3 || parts[0] != "work") return null
            val (_, source, id) = parts
            val target = when (source) {
                "community" -> forWork("", false, id.toLongOrNull() ?: return null)
                "builtin", "local" -> forWork(id, source == "local", 0)
                else -> null
            } ?: return null
            // MainActivity is exported. Accept only the identity of a shortcut actually pinned for this app.
            val manager = activity.getSystemService(ShortcutManager::class.java)
            return target.takeIf {
                it.key == key && manager.pinnedShortcuts.any { shortcut ->
                    shortcut.id == key && shortcut.isEnabled && shortcut.intent?.getStringExtra(EXTRA_TOKEN) == token
                }
            }
        }
    }
}

private suspend fun Activity.awaitShortcutWindowFocus() = suspendCancellableCoroutine { continuation ->
    val view = window.decorView
    val listener = object : ViewTreeObserver.OnWindowFocusChangeListener {
        override fun onWindowFocusChanged(focused: Boolean) {
            if (!focused) return
            view.viewTreeObserver.removeOnWindowFocusChangeListener(this)
            if (continuation.isActive) continuation.resume(Unit)
        }
    }
    view.viewTreeObserver.addOnWindowFocusChangeListener(listener)
    continuation.invokeOnCancellation { view.post { view.viewTreeObserver.removeOnWindowFocusChangeListener(listener) } }
    if (hasWindowFocus()) listener.onWindowFocusChanged(true)
}

internal fun Activity.openShortcutSettings() {
    val miui = Intent("miui.intent.action.APP_PERM_EDITOR")
        .setPackage("com.miui.securitycenter").putExtra("extra_pkgname", packageName)
    val settings = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
    runCatching { startActivity(miui) }.recoverCatching { startActivity(settings) }
}

internal fun RuntimeV2Package.iconBitmap(): Bitmap? {
    val path = manifest.icon
    if (path.endsWith(".svg", ignoreCase = true)) {
        return runCatching { open(path)?.use { stream ->
            Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888).also {
                SVG.getFromInputStream(stream).renderToCanvas(Canvas(it), android.graphics.RectF(0f, 0f, 192f, 192f))
            }
        } }.getOrNull()
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open(path)?.use { BitmapFactory.decodeStream(it, null, options) }
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    options.inSampleSize = 1
    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > 384) options.inSampleSize *= 2
    options.inJustDecodeBounds = false
    return open(path)?.use { BitmapFactory.decodeStream(it, null, options) }
}

class RuntimeWorkShortcutResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Toast.makeText(context, "已添加到桌面", Toast.LENGTH_SHORT).show()
    }
}
