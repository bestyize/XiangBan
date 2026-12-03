package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
internal data class FeaturedIdeaCatalog(val items: List<FeaturedIdea>)

@Serializable
data class FeaturedIdea(
    val id: String,
    val kind: String,
    val title: String,
    val description: String,
    val cover: String,
    val label: String? = null,
    val author: String,
    val date: String,
    val href: String,
    @SerialName("pack_slug") val packSlug: String? = null,
    val player: String? = null,
    val introduction: String? = null,
    val controls: FeaturedIdeaControls? = null,
    val site: String? = null,
    val repository: String? = null,
    val images: List<String> = emptyList(),
)

@Serializable
data class FeaturedIdeaControls(val mobile: String? = null, val desktop: String? = null)

private val ideaPlayerId = Regex("[a-z0-9][a-z0-9-]{1,39}")

fun isIdeaPlayerId(id: String): Boolean = ideaPlayerId.matches(id)

@Serializable
internal data class IdeaRuntimeDescriptor(val kind: String, val version: String, val sha256: String, val size: Long, val url: String)

data class IdeaRuntimeDownload(
    val id: String,
    val kind: String,
    val version: String,
    val sha256: String,
    val size: Long,
    val url: String,
)

@Serializable
sealed interface IdeaFeedEntry {
    val key: String

    @Serializable
    @SerialName("featured")
    data class Featured(val item: FeaturedIdea) : IdeaFeedEntry {
        override val key get() = "featured:${item.id}"
    }

    @Serializable
    @SerialName("pack")
    data class Work(val pack: Pack) : IdeaFeedEntry {
        override val key get() = "pack:${pack.id}"
    }

    @Serializable
    @SerialName("scheme")
    data class Plan(val scheme: IdeaFeedPlan) : IdeaFeedEntry {
        override val key get() = "scheme:${scheme.id}"
    }

    @Serializable
    @SerialName("topic")
    data class Post(val topic: Topic) : IdeaFeedEntry {
        override val key get() = "topic:${topic.id}"
    }
}

@Serializable
data class IdeaFeedPlan(val id: Long, val title: String, val author: PackAuthor, @SerialName("created_at") val createdAt: String)

@Serializable
data class IdeaFeedPage(val entries: List<IdeaFeedEntry>, @SerialName("has_more") val hasMore: Boolean)
