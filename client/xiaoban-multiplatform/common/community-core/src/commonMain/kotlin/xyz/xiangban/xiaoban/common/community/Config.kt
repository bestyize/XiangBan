package xyz.xiangban.xiaoban.common.community

const val CLIENT_API_ORIGIN = "https://manager.xiangban.xyz"

/** 社区、账号与 AI 网关服务的地址。账号中心要先登记 [clientId] 这个客户端，令牌的 audience 才会对得上论坛与 AI 网关的校验。 */
data class CommunityConfig(
    val forumBase: String = "https://chat.xiangban.xyz",
    val accountBase: String = "https://account.xiangban.xyz",
    val aiBase: String = "https://ai.xiangban.xyz",
    val clientId: String = "xiaoban-android",
    val linkBase: String = "https://link.xiangban.xyz/api/link",
    val deviceName: String = "小伴手机应用",
    val runtimeV2: Boolean = false,
    val resourceBase: String = "https://res.xiangban.xyz",
    val directForumUploads: Boolean = true,
    val modelCatalogueBase: String = CLIENT_API_ORIGIN,
)
