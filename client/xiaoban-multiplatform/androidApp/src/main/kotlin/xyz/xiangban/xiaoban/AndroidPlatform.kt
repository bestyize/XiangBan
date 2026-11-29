package xyz.xiangban.xiaoban

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import xyz.xiangban.xiaoban.business.communitynative.PlatformActions
import xyz.xiangban.xiaoban.common.community.AppShortcut
import xyz.xiangban.xiaoban.common.community.TokenStorage
import xyz.xiangban.xiaoban.common.community.Tokens
import java.util.Locale

/** 令牌存在应用私有的 SharedPreferences 里（其他应用读不到）。后续可换成 Keystore 加密存储。 */
class SharedPrefsTokenStorage(context: Context) : TokenStorage {
    private val prefs = context.applicationContext.getSharedPreferences("community_session", Context.MODE_PRIVATE)

    override fun load(): Tokens? {
        val access = prefs.getString("access", null) ?: return null
        val refresh = prefs.getString("refresh", null) ?: return null
        // 旧版没有保存 uid；从已存储的账号令牌提取 sub，只用于隔离本地缓存，不用于鉴权。
        val accountId = prefs.getString("accountId", null) ?: runCatching {
            val payload = access.split('.').getOrNull(1) ?: return@runCatching null
            JSONObject(String(Base64.decode(payload, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8)).optString("sub").takeIf { it.isNotBlank() }
        }.getOrNull()
        return Tokens(access, refresh, prefs.getLong("expiresAt", 0), accountId)
    }

    override fun save(tokens: Tokens?) {
        prefs.edit().apply {
            if (tokens == null) clear() else {
                putString("access", tokens.accessToken)
                putString("refresh", tokens.refreshToken)
                putLong("expiresAt", tokens.expiresAtMillis)
                putString("accountId", tokens.accountId)
            }
        }.apply()
    }
}

/** 复制、系统分享、用浏览器打开链接。 */
class AndroidPlatformActions(
    private val context: Context,
    private val gate: () -> xyz.xiangban.xiaoban.common.community.SpeechGate? = { null },
    private val attachments: AndroidChatAttachments? = null,
    override val toolEnvironment: xyz.xiangban.xiaoban.business.communitynative.ToolEnvironmentController? = null,
    override val appUpdates: xyz.xiangban.xiaoban.business.communitynative.AppUpdates? = null,
    override val notifications: xyz.xiangban.xiaoban.business.communitynative.SystemNotificationBridge? = null,
    requestMic: suspend () -> Boolean = { false },
) : PlatformActions {
    private val voice = AndroidVoice(context, requestMic)
    override val voiceForeground get() = voice.foreground

    fun setVoiceForeground(active: Boolean) {
        voice.setForeground(active)
        if (!active) stopSpeaking()
    }

    fun releaseVoice() {
        setVoiceForeground(false)
        tts?.shutdown()
        tts = null
    }

    override suspend fun startRecording(): Boolean = voice.start()
    override fun stopRecording(): ByteArray? = voice.stop()
    override fun playAudio(bytes: ByteArray, mime: String, onDone: () -> Unit): Boolean = voice.play(bytes, onDone)
    override fun stopAudio() = voice.stopPlayback()
    override fun speechGate() = gate()
    override fun bargeInSafe(): Boolean = voice.echoSafe()
    override suspend fun streamRecording(onFrame: (ByteArray) -> Unit): (() -> Unit)? = voice.stream(onFrame) {}
    override suspend fun streamRecording(onFrame: (ByteArray) -> Unit, onFailure: (String) -> Unit): (() -> Unit)? =
        voice.stream(onFrame, onFailure)
    override fun listenOnce(onPartial: (String) -> Unit, onResult: (String?, String?) -> Unit): (() -> Unit)? = voice.listenOnce(onPartial, onResult)

    override fun copy(text: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("链接", text))
    }

    override fun share(title: String, url: String) = shareText(context.applicationContext, title, url)

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsFailed = false
    private var ttsWaiting: Pair<String, String>? = null
    private val ttsDone = java.util.concurrent.ConcurrentHashMap<String, (Boolean) -> Unit>()

    private fun speakWith(text: String, utteranceId: String, forCall: Boolean = false): Boolean {
        if (ttsFailed || forCall && !voiceForeground.value) return false
        val engine = tts ?: TextToSpeech(context.applicationContext) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            ttsFailed = !ttsReady
            val waiting = ttsWaiting
            ttsWaiting = null
            if (ttsReady) {
                tts?.language = Locale.CHINA
                tts?.setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build())
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { utteranceId?.let { ttsDone.remove(it)?.invoke(true) } }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { utteranceId?.let { ttsDone.remove(it)?.invoke(false) } }
                })
                waiting?.let { (line, id) -> tts?.speak(line, TextToSpeech.QUEUE_FLUSH, null, id) }
            } else {
                waiting?.let { (_, id) -> ttsDone.remove(id)?.invoke(false) }
            }
        }.also { tts = it }
        if (!ttsReady) { ttsWaiting = text to utteranceId; return true }
        return engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId) == TextToSpeech.SUCCESS
    }

    override fun speak(text: String): Boolean = speakWith(text.take(3900), "xiaoban")

    override fun speakText(text: String, onDone: (Boolean) -> Unit): Boolean {
        val id = "call-${System.nanoTime()}"
        ttsDone[id] = onDone
        val started = speakWith(text.take(3900), id, forCall = true)
        if (!started) ttsDone.remove(id)
        return started
    }

    override fun speakReply(text: String, onDone: (Boolean) -> Unit): Boolean {
        val id = "reply-${System.nanoTime()}"
        ttsDone[id] = onDone
        val started = speakWith(text.take(3900), id)
        if (!started) ttsDone.remove(id)
        return started
    }

    override fun stopSpeaking() {
        ttsWaiting = null
        ttsDone.clear()
        tts?.stop()
    }

    override fun enqueueSoftwareDownload(url: String, filename: String): Boolean {
        if (android.os.Build.VERSION.SDK_INT < 29) return false
        return runCatching {
            val manager = context.getSystemService(android.app.DownloadManager::class.java)
            val request = android.app.DownloadManager.Request(android.net.Uri.parse(url))
                .setTitle(filename)
                .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, filename)
            manager.enqueue(request)
        }.isSuccess
    }

    override fun openUrl(url: String) {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(view) }
    }

    override fun openInBrowser(url: String) {
        val browser = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            selector = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(browser) }
    }

    override val supportsChatAttachments: Boolean get() = attachments != null

    override suspend fun pickChatAttachment(image: Boolean) = attachments?.pick(image)
    override suspend fun prepareGeneratedChatImage(data: String) = attachments?.prepareGeneratedImage(data)

    private val creationSharing = AndroidCreationSharing(context)
    override suspend fun gamePackage(id: String) = creationSharing.gamePackage(id)
    override suspend fun shareGamePackage(id: String) = creationSharing.shareGame(id)
    override fun rememberCreatedGame(id: String) = AndroidGameHistory.opened(context, id)
    override fun forgetGame(id: String) = AndroidGameHistory.forget(context, id)
    override suspend fun creationCover(id: String) = creationSharing.cover(id)
    override suspend fun shareCreationPreview(title: String, description: String, cover: ByteArray?) = creationSharing.sharePreview(title, description, cover)
    private val gameLibrary = AndroidGameLibrary(context.applicationContext)
    override val communityGamesSupported = true
    override val recentCommunityGames get() = AndroidCommunityGames.recent(context)
    override suspend fun playCommunityRuntimeV2(download: xyz.xiangban.xiaoban.common.community.CommunityGameDownload, pack: xyz.xiangban.xiaoban.common.community.Pack): Boolean =
        (context as? android.app.Activity)?.let { AndroidRuntimeV2Community.play(it, download, pack) } ?: false
    override suspend fun playIdeaRuntime(download: xyz.xiangban.xiaoban.common.community.IdeaRuntimeDownload): Boolean =
        (context as? android.app.Activity)?.let { AndroidRuntimeV2Community.playIdea(it, download) } ?: false
    override suspend fun needsIdeaRuntimeMobileConfirmation(download: xyz.xiangban.xiaoban.common.community.IdeaRuntimeDownload): Boolean =
        AndroidRuntimeV2Community.needsIdeaMobileConfirmation(context, download)
    override fun communityNetworkOffline(): Boolean = AndroidRuntimeV2Community.isOffline(context)
    override suspend fun playCachedCommunityTool(id: Long, version: Int?): Boolean =
        (context as? android.app.Activity)?.let { AndroidRuntimeV2Community.playCachedTool(it, id, version) } ?: false
    override suspend fun invalidateCachedCommunityTools(id: Long, version: Int?) =
        AndroidRuntimeV2Community.invalidateOfflineTools(context, id, version)
    override suspend fun needsRuntimeV2MobileConfirmation(download: xyz.xiangban.xiaoban.common.community.CommunityGameDownload): Boolean =
        AndroidRuntimeV2Community.needsMobileConfirmation(context, download)
    override val workShortcutsSupported get() = Build.VERSION.SDK_INT >= 26 && context is ComponentActivity
    private var pinJob: Job? = null

    override fun pinWorkShortcut(work: AppShortcut) {
        if (Build.VERSION.SDK_INT < 26 || !work.valid || pinJob?.isActive == true) return
        val activity = context as? ComponentActivity ?: return
        val target = when (work.source) {
            "community" -> RuntimeWorkShortcut.forWork("", false, work.id.toLong())
            else -> RuntimeWorkShortcut.forWork(work.id, work.source == "local", 0)
        } ?: return
        pinJob = activity.lifecycleScope.launch {
            val icon = withContext(Dispatchers.IO) {
                runCatching {
                    when (work.source) {
                        "builtin" -> RuntimeV2Package.load(activity.assets, checkNotNull(bundledGameRoot(work.id)), work.id).iconBitmap()
                        "local" -> RuntimeV2Package.loadWorkspace(activity.filesDir.resolve("workspace/games").resolve(work.id), work.id).iconBitmap()
                        else -> AndroidRuntimeV2Community.cachedShortcutIcon(activity, checkNotNull(target.communityId))
                    }
                }.getOrNull()
            }
            target.pin(activity, work.title, icon)
        }
    }

    override val gamesSupported = true
    override val recentGames get() = AndroidGameHistory.flow(context)
    override suspend fun builtinGames() = gameLibrary.games()
    override suspend fun builtinGameCover(id: String) = gameLibrary.cover(id)
    override suspend fun builtinGameIcon(id: String) = gameLibrary.icon(id)
    override suspend fun creationThreeLibrary() = gameLibrary.threeLibrary()
    override fun openGame(id: String): Boolean =
        (context as? android.app.Activity)?.let { AndroidGameLauncher.open(it, id) } ?: false

    override suspend fun exportGame(id: String): Boolean = creationSharing.saveGame(id)

    override fun exitApp() {
        (context as? android.app.Activity)?.finish()
    }

    override fun setLandscape(landscape: Boolean) {
        val activity = context as? android.app.Activity ?: return
        activity.requestedOrientation =
            if (landscape) android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        // 横屏全屏时连状态栏也隐藏；从屏幕边缘滑一下会临时露出来，离开时只放回状态栏，导航栏整个应用都不显示（见 hideNavigationBar）。
        val controller = androidx.core.view.WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        if (landscape) {
            controller.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(androidx.core.view.WindowInsetsCompat.Type.statusBars())
        }
    }

    override fun openAppSettings(): Boolean {
        val settings = Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching { context.startActivity(settings) }.isSuccess
    }
}

internal fun shareText(context: Context, title: String, url: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, title)
        putExtra(Intent.EXTRA_TEXT, "$title $url")
    }
    val chooser = Intent.createChooser(send, title)
    if (context !is android.app.Activity) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(chooser)
}
