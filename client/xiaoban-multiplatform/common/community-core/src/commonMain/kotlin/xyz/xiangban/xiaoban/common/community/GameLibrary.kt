package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.json.*

/** Bundled games are read-only assets, never user workspace entries. */
object BuiltinMobileGames {
    const val PAINTING_ADVENTURE = "painting-adventure"
    const val REMOTE_CONTROL = "remote-control"
    const val QUICK_LAUNCH = "quick-launch"
    const val LIVE_WALLPAPERS = "live-wallpapers"
    val ids = listOf("block-puzzle", "dusk-glider", "ink-blade", PAINTING_ADVENTURE, "pro-cube", "snake-arena", "jade-gomoku", "merge-2048", "water-sort", "happy-match", "mbti", "egg-timer", REMOTE_CONTROL, QUICK_LAUNCH, LIVE_WALLPAPERS)
    /** Builtins shown under 精选工具 instead of 精选游戏. */
    val tools = setOf("mbti", "egg-timer", REMOTE_CONTROL, QUICK_LAUNCH, LIVE_WALLPAPERS)
    /** Tools whose entry and resources are shipped in the APK. */
    fun isBundledTool(id: String): Boolean = id == REMOTE_CONTROL || id == QUICK_LAUNCH || id == LIVE_WALLPAPERS
    fun isBundledAsset(id: String): Boolean = id == PAINTING_ADVENTURE || isBundledTool(id)
    fun isTool(id: String): Boolean = id in tools
    /** Tools draw a one-character serif mark instead of a cropped cover. */
    fun glyph(id: String): String? = when (id) {
        "mbti" -> "格"
        "egg-timer" -> "蛋"
        REMOTE_CONTROL -> "控"
        QUICK_LAUNCH -> "启"
        else -> null
    }
    fun genre(id: String): String = when (id) {
        "mbti" -> "测评"
        "egg-timer" -> "工具"
        REMOTE_CONTROL -> "工具"
        QUICK_LAUNCH -> "工具"
        LIVE_WALLPAPERS -> "壁纸"
        "water-sort", "snake-arena", "happy-match" -> "解压"
        PAINTING_ADVENTURE, "dusk-glider", "ink-blade" -> "冒险"
        else -> "益智"
    }
}

/** Most recent first, bounded and deduplicated; called only after the host receives game.ready. */
object MobileGameHistory {
    fun decode(raw: String?): List<String> = runCatching {
        Json.parseToJsonElement(raw ?: "[]").jsonArray.mapNotNull { value ->
            (value as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { Regex("[a-z0-9][a-z0-9-]{1,39}").matches(it) }
        }.distinct().take(12)
    }.getOrDefault(emptyList())
    fun opened(previous: List<String>, id: String): List<String> {
        require(Regex("[a-z0-9][a-z0-9-]{1,39}").matches(id))
        return (listOf(id) + previous).distinct().take(12)
    }
    fun encode(ids: List<String>): String = JsonArray(ids.map(::JsonPrimitive)).toString()
    fun available(ids: List<String>, games: List<MobileGame>): List<MobileGame> = ids.mapNotNull { id -> games.find { it.id == id } }
}
