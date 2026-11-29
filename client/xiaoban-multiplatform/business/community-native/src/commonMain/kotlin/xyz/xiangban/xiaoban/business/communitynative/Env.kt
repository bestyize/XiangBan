package xyz.xiangban.xiaoban.business.communitynative

import io.ktor.client.HttpClient
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.websocket.WebSockets
import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import xyz.xiangban.xiaoban.common.community.AccountApi
import xyz.xiangban.xiaoban.common.community.AgentBridge
import xyz.xiangban.xiaoban.common.community.AgentRuntime
import xyz.xiangban.xiaoban.common.community.AppShortcut
import xyz.xiangban.xiaoban.common.community.ReminderScheduler
import xyz.xiangban.xiaoban.common.community.LocalSpeech
import xyz.xiangban.xiaoban.common.community.SpeechModels
import xyz.xiangban.xiaoban.common.community.VoicePlatform
import xyz.xiangban.xiaoban.common.community.ChatAttachment
import xyz.xiangban.xiaoban.common.community.MobileWorkspace
import xyz.xiangban.xiaoban.common.community.MobileGameStore
import xyz.xiangban.xiaoban.common.community.mobileWorkspaceTools
import xyz.xiangban.xiaoban.common.community.mobileGameTools
import xyz.xiangban.xiaoban.common.community.reminderTools
import xyz.xiangban.xiaoban.common.community.imageAgentTools
import xyz.xiangban.xiaoban.common.community.gatewayWebTools
import xyz.xiangban.xiaoban.common.community.postChatLines
import xyz.xiangban.xiaoban.common.community.AiGatewayApi
import xyz.xiangban.xiaoban.common.community.ChatHistoryFiles
import xyz.xiangban.xiaoban.common.community.TopicDrafts
import xyz.xiangban.xiaoban.common.community.InMemoryChatHistoryFiles
import xyz.xiangban.xiaoban.common.community.CommunityConfig
import xyz.xiangban.xiaoban.common.community.ForumApi
import xyz.xiangban.xiaoban.common.community.InMemoryTokenStorage
import xyz.xiangban.xiaoban.common.community.SessionManager
import xyz.xiangban.xiaoban.common.community.TokenStorage
import xyz.xiangban.xiaoban.common.link.InMemoryLinkStorage
import xyz.xiangban.xiaoban.common.link.InMemoryRemoteCache
import xyz.xiangban.xiaoban.common.link.LinkStorage
import xyz.xiangban.xiaoban.common.link.RemoteCache
import xyz.xiangban.xiaoban.common.link.PhoneLink
import xyz.xiangban.xiaoban.common.link.RemoteChatController

/** 各平台才能做的事：复制到剪贴板、系统分享面板、用浏览器打开链接。不提供时对应按钮不可用。 */
interface PlatformActions : VoicePlatform {
    val workShortcutsSupported: Boolean get() = false
    fun pinWorkShortcut(work: xyz.xiangban.xiaoban.common.community.AppShortcut) {}
    val offlineApkExport: OfflineApkExport? get() = null
    val toolEnvironment: ToolEnvironmentController? get() = null
    val appUpdates: AppUpdates? get() = null
    val notifications: SystemNotificationBridge? get() = null
    /** Public community links only; consumed after explicit confirmation or dismissal. */
    val communityLinks: kotlinx.coroutines.flow.StateFlow<String?> get() = EmptyCommunityLinks
    fun consumeCommunityLink() {}
    val communitySystemShareSupported: Boolean get() = true
    val communityPosterSupported: Boolean get() = false
    val communityPosterCopySupported: Boolean get() = false
    suspend fun createCommunityPoster(info: xyz.xiangban.xiaoban.common.community.CommunityShare): androidx.compose.ui.graphics.ImageBitmap? = null
    suspend fun encodeCommunityQr(text: String): List<BooleanArray>? = null
    suspend fun renderCommunityShareCard(
        content: xyz.xiangban.xiaoban.common.share.ShareContent,
        options: xyz.xiangban.xiaoban.common.share.ShareCardOptions,
    ): androidx.compose.ui.graphics.ImageBitmap? = null
    val supportsChatImageSave: Boolean get() = false
    suspend fun saveChatImage(bytes: ByteArray, mime: String): CommunityPosterResult = CommunityPosterResult.Unsupported
    suspend fun saveCommunityPoster(image: androidx.compose.ui.graphics.ImageBitmap): CommunityPosterResult = CommunityPosterResult.Unsupported
    suspend fun shareCommunityPoster(image: androidx.compose.ui.graphics.ImageBitmap): CommunityPosterResult = CommunityPosterResult.Unsupported
    suspend fun copyCommunityPoster(image: androidx.compose.ui.graphics.ImageBitmap): CommunityPosterResult = CommunityPosterResult.Unsupported
    val supportsChatAttachments: Boolean get() = false
    /** 普通附件使用系统文件选择器。评论可单独支持系统相册。 */
    val forumFilePickerSupported: Boolean get() = false
    suspend fun pickForumFile(image: Boolean, maxBytes: Long): xyz.xiangban.xiaoban.common.community.ForumUploadFile? = null
    val forumWorkPickerSupported: Boolean get() = false
    suspend fun pickForumWork(): xyz.xiangban.xiaoban.common.community.PreparedForumWork? = null
    suspend fun pickAppHtml(): xyz.xiangban.xiaoban.common.community.ForumUploadFile? = null
    val forumPhotoPickerSupported: Boolean get() = false
    suspend fun pickForumPhoto(maxBytes: Long): xyz.xiangban.xiaoban.common.community.ForumUploadFile? = pickForumFile(true, maxBytes)
    fun enqueueSoftwareDownload(url: String, filename: String): Boolean = false
    val forumDownloadSupported: Boolean get() = false
    suspend fun saveForumDownload(filename: String, bytes: ByteArray): CommunityPosterResult = CommunityPosterResult.Unsupported
    val forumCoverSupported: Boolean get() = false
    suspend fun renderForumCover(spec: ForumCoverSpec, thumbnail: Boolean = false): ForumCoverImage? = null
    suspend fun previewForumCover(file: xyz.xiangban.xiaoban.common.community.ForumUploadFile): ForumCoverImage? = null
    /** 更换头像：本机图片按 EXIF 摆正并限制边长后解码；裁好的 512 方图编码为 WebP。不支持时设置里的头像行打开网页。 */
    val avatarEditorSupported: Boolean get() = false
    suspend fun decodeAvatarImage(file: xyz.xiangban.xiaoban.common.community.ForumUploadFile): androidx.compose.ui.graphics.ImageBitmap? = null
    suspend fun encodeAvatarWebp(image: androidx.compose.ui.graphics.ImageBitmap): ByteArray? = null
    fun copy(text: String)
    fun share(title: String, url: String)
    fun openUrl(url: String)
    fun openInBrowser(url: String) = openUrl(url)
    /** 结束应用（最外面一页按返回）；平台不支持就什么也不做。 */
    fun exitApp() {}
    /** 在独立沙箱中试玩游戏；平台未实现时返回 false。 */
    fun openGame(id: String): Boolean = false
    val communityGamesSupported: Boolean get() = false
    val recentCommunityGames: kotlinx.coroutines.flow.StateFlow<List<xyz.xiangban.xiaoban.common.community.RecentCommunityGame>> get() = EmptyRecentCommunityGames
    suspend fun playCommunityRuntimeV2(download: xyz.xiangban.xiaoban.common.community.CommunityGameDownload, pack: xyz.xiangban.xiaoban.common.community.Pack): Boolean = false
    suspend fun playIdeaRuntime(download: xyz.xiangban.xiaoban.common.community.IdeaRuntimeDownload): Boolean = false
    suspend fun needsIdeaRuntimeMobileConfirmation(download: xyz.xiangban.xiaoban.common.community.IdeaRuntimeDownload): Boolean = false
    fun communityNetworkOffline(): Boolean = false
    suspend fun playCachedCommunityTool(id: Long, version: Int?): Boolean = false
    suspend fun invalidateCachedCommunityTools(id: Long, version: Int?) {}
    suspend fun needsRuntimeV2MobileConfirmation(download: xyz.xiangban.xiaoban.common.community.CommunityGameDownload): Boolean = false
    val gamesSupported: Boolean get() = false
    val recentGames: kotlinx.coroutines.flow.StateFlow<List<String>> get() = EmptyRecentGames
    suspend fun builtinGames(): List<xyz.xiangban.xiaoban.common.community.MobileGame> = emptyList()
    suspend fun builtinGameCover(id: String): ByteArray? = null
    suspend fun builtinGameIcon(id: String): ByteArray? = builtinGameCover(id)
    suspend fun creationThreeLibrary(): ByteArray? = null
    /** 把工作区作品导出为协议 2 的 ZIP 并保存到下载目录。 */
    suspend fun exportGame(id: String): Boolean = false
    /** Returns a validated local ZIP without uploading it; publishing still requires explicit submission. */
    suspend fun gamePackage(id: String): xyz.xiangban.xiaoban.common.community.ForumUploadFile? = null
    suspend fun shareGamePackage(id: String): Boolean = false
    fun rememberCreatedGame(id: String) {}
    fun forgetGame(id: String) {}
    suspend fun creationCover(id: String): ByteArray? = null
    suspend fun shareCreationPreview(title: String, description: String, cover: ByteArray?): Boolean = false
    /** 通过系统选择器读取用户明确选择的图片或文本文件。 */
    suspend fun pickChatAttachment(image: Boolean): ChatAttachment? = null
    suspend fun prepareGeneratedChatImage(data: String): String? = null
    /** 横屏全屏的页面（散点图）进入时锁成横屏，离开时恢复；平台不支持就什么也不做。 */
    fun setLandscape(landscape: Boolean) {}
    /** 打开系统里这个应用的设置页（让用户去开麦克风权限）；平台不支持就返回 false。 */
    fun openAppSettings(): Boolean = false
    /** 朗读一段文字；平台不支持就返回 false。 */
    fun speak(text: String): Boolean = false

    /** 用系统朗读念一段回复（按媒体音量，不是通话音量），念完回调 [onDone]；平台不支持返回 false。 */
    fun speakReply(text: String, onDone: (Boolean) -> Unit): Boolean = speakText(text, onDone)

    /** 开始录音（16kHz、单声道、16 位小端 PCM）；第一次会先向用户要麦克风权限。返回是否已经开始录。 */
    suspend fun startRecording(): Boolean = false
    /** 结束录音，拿到录下来的声音；没在录就是 null。 */
    fun stopRecording(): ByteArray? = null
}

/** 界面偏好（外观、主题色）的存放处；平台用自己的轻量存储实现，不提供就只在本次运行里记着。 */
interface AppPrefs : xyz.xiangban.xiaoban.common.ui.theme.ThemePrefs {
    override fun get(key: String): String?
    override fun put(key: String, value: String)
}

class InMemoryPrefs : AppPrefs {
    private val values = mutableMapOf<String, String>()
    override fun get(key: String) = values[key]
    override fun put(key: String, value: String) { values[key] = value }
}

fun defaultLinkHttpClient(): HttpClient = HttpClient {
    install(HttpTimeout) {
        connectTimeoutMillis = 10_000
        requestTimeoutMillis = 30_000
    }
    install(WebSockets)
    expectSuccess = false
}

/** 把网络层、登录态、互联客户端和平台能力装在一起，界面只拿这一个对象。 */
class CommunityEnv(
    val config: CommunityConfig = CommunityConfig(),
    storage: TokenStorage = InMemoryTokenStorage(),
    val platform: PlatformActions? = null,
    val client: HttpClient = defaultLinkHttpClient(),
    val linkStorage: LinkStorage = InMemoryLinkStorage(),
    val remoteCache: RemoteCache = InMemoryRemoteCache(),
    val scope: CoroutineScope = CoroutineScope(Dispatchers.Default + SupervisorJob()),
    /** 手机里的智能体内核（Android 上是 Rust 库）；没有就是纯云端聊天。 */
    agentBridge: AgentBridge? = null,
    /** 智能体保存对话的文件夹。 */
    agentDir: String? = null,
    /** 系统闹钟提醒；智能体的“设提醒”使用它。没有就不提供提醒。 */
    val reminders: ReminderScheduler? = null,
    /** 手机本地语音识别（安卓上是 sherpa-onnx 的 SenseVoice）；没有就只用云端和电脑上的识别。 */
    val speech: LocalSpeech? = null,
    val prefs: AppPrefs = InMemoryPrefs(),
    /** 小伴AI 的对话历史存在哪里；不提供就只在这次打开应用期间记着。 */
    val chatFiles: ChatHistoryFiles = InMemoryChatHistoryFiles(),
    val workspace: MobileWorkspace? = null,
    val utcOffsetMinutes: Int = 0,
) {
    val topicDrafts = TopicDrafts(chatFiles)
    /** 对话历史是不是会留到下次打开应用。 */
    val chatsKept: Boolean get() = chatFiles !is InMemoryChatHistoryFiles

    /** 朗读回复：回复下面的“朗读”、自动朗读和设置里的试听都走这一个，来源、音色、语速按声音设置。 */
    val reader: ReplyReader by lazy { ReplyReader(this) }

    val account = AccountApi(client, config)

    @OptIn(ExperimentalTime::class)
    private var accountChanged: (String?, String?) -> Unit = { _, _ -> }
    val communityGameBusy = kotlinx.coroutines.flow.MutableStateFlow(false)
    internal val appLibrary = AppLibraryState(prefs)

    fun isLocalAppFavorite(source: String, id: String): Boolean =
        appLibrary.favorites.any { it.source == source && it.id == id }

    fun setLocalAppFavorite(item: AppShortcut, saved: Boolean): Boolean {
        if (isLocalAppFavorite(item.source, item.id) != saved) appLibrary.toggle(item)
        return saved
    }

    val contentBookmarkRevision = kotlinx.coroutines.flow.MutableStateFlow(0)
    val session = SessionManager(account, storage, now = { Clock.System.now().toEpochMilliseconds() }, onAccountChanged = { old, new -> accountChanged(old, new) })
    val forum = ForumApi(client, config) { session.accessToken() }
    val content = xyz.xiangban.xiaoban.common.community.ContentPublishingApi(client, config) { session.accessToken() }
    val contentSocial = xyz.xiangban.xiaoban.common.community.ContentSocialApi(client, config) { session.accessToken() }
    val social = xyz.xiangban.xiaoban.common.community.SocialApi(client, config) { session.accessToken() }
    val challenges = xyz.xiangban.xiaoban.common.community.ChallengesApi(client, config) { session.accessToken() }
    val ai = AiGatewayApi(client, config, session,
        xyz.xiangban.xiaoban.common.community.PreferencesCustomModelStorage(prefs::get, prefs::put)) { session.accessToken() }

    val games: MobileGameStore? = workspace?.let(::MobileGameStore)

    @OptIn(ExperimentalTime::class)
    val agent: AgentRuntime? = if (agentBridge != null && agentDir != null) {
        val tools = reminders?.let { reminderTools(it) { Clock.System.now().toEpochMilliseconds() } }.orEmpty() +
            workspace?.let(::mobileWorkspaceTools).orEmpty() + games?.let { store ->
                mobileGameTools(store) { id -> platform?.rememberCreatedGame(id) }
            }.orEmpty() +
            mobileGameActionTools(games, workspace, platform) + gatewayWebTools(ai) +
            imageAgentTools(ai, chatFiles, { session.state.value.accountId }, workspace)
        AgentRuntime(agentBridge, { body, onLine -> ai.postChatLines(body, onLine) }, tools, agentDir, AGENT_SYSTEM_PROMPT, scope, utcOffsetMinutes = utcOffsetMinutes)
    } else null

    val phoneLink = PhoneLink(
        scope = scope,
        httpClient = client,
        storage = linkStorage,
        token = { session.accessToken() },
        deviceName = config.deviceName,
        baseUrl = config.linkBase,
    )
    /** 本地语音识别模型的下载与状态。 */
    val speechModels: SpeechModels? = speech?.downloads(client)

    val remoteChat = RemoteChatController(phoneLink, scope, remoteCache, session.state.value.accountId)

    init {
        val resetLock = Mutex()
        accountChanged = { old, new ->
            remoteChat.changeAccount(new)
            if (old != null && old != new) remoteCache.clearAccount(old)
            scope.launch { resetLock.withLock { phoneLink.resetForAccount() } }
        }
        scope.launch {
            phoneLink.start()
        }
    }
}

private const val AGENT_SYSTEM_PROMPT =
    "你是小伴，用户随身的温和、真诚、靠谱的 AI 伙伴。回答直接清晰、重点突出，默认使用简体中文。" +
        "你可以用工具帮用户做事；按当前对话权限执行，系统要求确认时等待用户。用户拒绝了就不要再试，直接告诉用户没有执行。" +
        "手机工作区内可以读写、编辑和搜索文本文件。制作游戏或工具前先用 app_read_format 读取规范，" +
        "用 todo 记录制作步骤，用 ask_user 澄清制作前影响结果的选择。用户要可用作品时，完成草稿后用 app_create 安装，再用 app_validate 校验，收到成功回执后再交付；" +
        "只有用户提出试玩或导出时才打开作品或分享面板。试玩反馈由宿主的作品卡片记录，交付后结清制作待办。用 app_runtime_read 查看本版本的启动、首局成绩和错误事件，" +
        "没有实际试玩记录不能声称已测试通过。作品在手机上全屏独立运行，需要触控操作，" +
        "也保留键鼠操作。用 lib_add 加入内置 Three.js，用 asset_import 请用户选择本地素材；" +
        "需要生成图片素材时用 image_generate，生图中断用 image_jobs 查找并复用原任务标记，避免重复扣费；" +
        "需要修改或取消提醒时先用 list_reminders 获取编号，再用 update_reminder 或 cancel_reminder。" +
        "按规范从草稿目录安装并使用相对路径引用素材，避免依赖 CDN。"

private val EmptyRecentCommunityGames = kotlinx.coroutines.flow.MutableStateFlow<List<xyz.xiangban.xiaoban.common.community.RecentCommunityGame>>(emptyList())
private val EmptyRecentGames = kotlinx.coroutines.flow.MutableStateFlow<List<String>>(emptyList())
