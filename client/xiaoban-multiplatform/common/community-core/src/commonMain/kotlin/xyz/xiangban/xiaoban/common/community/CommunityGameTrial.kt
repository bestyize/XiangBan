package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

private val PackVersion.runtimeProtocol: Int?
    get() = (manifest["runtimeProtocol"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull

internal fun Pack.isPublishedRuntimeV2(): Boolean = status == "published" && kind in setOf("game", "app") &&
    version > 0 && versions.any { it.version == version && it.runtimeProtocol == 2 }

/** Resource credentials are short lived; never persisted in history or passed to game JavaScript. */
@Serializable
data class CommunityGameDownload(
    @SerialName("pack_id") val packId: Long,
    val kind: String,
    val version: Int,
    val sha256: String,
    val size: Long,
    val url: String,
) {
    fun validate(pack: Pack, requestedVersion: Int): Int {
        require(pack.id == packId && pack.kind == kind && kind in setOf("game", "app") && pack.status == "published" && version == requestedVersion && version > 0) { "作品或版本已不可用" }
        val published = pack.versions.firstOrNull { it.version == version } ?: error("游戏版本不存在")
        val protocol = published.runtimeProtocol
        require(protocol == 2) { "这个作品使用旧版运行协议，手机已不再支持，请等作者更新" }
        require(Regex("[a-fA-F0-9]{64}").matches(sha256) && size in 1..MAX_RUNTIME_V2_BYTES.toLong()) { "作品包校验信息不完整或超过试玩大小限制" }
        require(published.sha256.equals(sha256, true) && published.size == size) { "游戏版本已更新，请重试" }
        return protocol
    }
    companion object {
        const val MAX_RUNTIME_V2_BYTES = 100 * 1024 * 1024
    }
}

@Serializable
data class RecentCommunityGame(val packId: Long, val version: Int, val title: String)

/** Last server approval for a locally cached community tool. */
@Serializable
data class CommunityToolApproval(
    val checkedAtMs: Long,
    val forumBase: String,
    val slug: String,
    val title: String,
    val author: String? = null,
    val legacyVersions: List<Int> = emptyList(),
    val authorId: String? = null,
) {
    fun isFresh(nowMs: Long): Boolean = nowMs - checkedAtMs in 0..(24 * 60 * 60 * 1000L)
}

/** Device-local history, independent of collection and author workspace; only successful ready events count. */
object CommunityGameHistory {
    fun decode(raw: String?): List<RecentCommunityGame> = runCatching {
        Json.decodeFromString<List<RecentCommunityGame>>(raw ?: "[]").filter { it.packId > 0 && it.version > 0 && it.title.isNotBlank() && it.title.length <= 200 }.distinctBy { it.packId }.take(12)
    }.getOrDefault(emptyList())
    fun opened(previous: List<RecentCommunityGame>, game: RecentCommunityGame) =
        (listOf(game) + previous).distinctBy { it.packId }.take(12)
    fun encode(games: List<RecentCommunityGame>) = Json.encodeToString(games)
}

const val MAX_LINKED_COMMUNITY_PACKS = 3

private fun linkedPackId(href: String, config: CommunityConfig): Long? {
    val url = if (href.startsWith("/packs/")) config.forumBase.trimEnd('/') + href else href
    return communityShareTarget(url, config)?.takeIf { it.kind == "pack" }?.id?.toLongOrNull()
}

/** Same-site pack URLs become cards after the public pack endpoint confirms availability. */
fun linkedCommunityPacks(html: String, config: CommunityConfig): List<Long> =
    Regex("""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE).findAll(html).mapNotNull { match ->
        linkedPackId(match.groupValues[1], config)
    }.distinct().take(MAX_LINKED_COMMUNITY_PACKS).toList()

internal sealed interface TopicExperienceLink {
    data class PackId(val id: Long) : TopicExperienceLink
    data class FeaturedApp(val slug: String) : TopicExperienceLink
}

private val StandaloneTopicAnchor = Regex(
    """<p>\s*<a\b[^>]*\shref\s*=\s*["']([^"']+)["'][^>]*>((?:(?!</?a\b|</p>).)*)</a>\s*</p>""",
    setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
)
private val BuiltinAppEntry = Regex("""([a-z0-9-]+)/index\.html""")

/** Authors attach a work as a link in its own paragraph. Inline citations remain in the body. */
internal fun topicExperienceLink(html: String, config: CommunityConfig): TopicExperienceLink? {
    val resourcePrefix = "${config.resourceBase.trimEnd('/')}/builtin-games/"
    return StandaloneTopicAnchor.findAll(html).firstNotNullOfOrNull { anchor ->
        if (htmlToPlain(anchor.groupValues[2]).isBlank()) return@firstNotNullOfOrNull null
        val href = anchor.groupValues[1]
        linkedPackId(href, config)?.let { TopicExperienceLink.PackId(it) }
            ?: href.takeIf { it.startsWith(resourcePrefix) }?.removePrefix(resourcePrefix)
                ?.let { BuiltinAppEntry.matchEntire(it)?.groupValues?.get(1) }
                ?.let { TopicExperienceLink.FeaturedApp(it) }
    }
}
