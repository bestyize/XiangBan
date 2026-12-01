package xyz.xiangban.xiaoban.common.community

enum class ForumSection { Ideas, Discuss, Resources, Site }

const val DiscussRootSlug = "discuss"
const val WishBoardSlug = "resource-help"
const val SoftwareBoardSlug = "resource-software"
const val MoviesBoardSlug = "resource-movies"

val ForumResourcePostingTabs = listOf(
    WishBoardSlug to "许愿池",
    SoftwareBoardSlug to "开源软件",
    MoviesBoardSlug to "影视",
)

val ForumDiscussionTabs = listOf(
    "design" to "设计",
    "learn" to "教程",
    "casual-chat" to "闲聊",
    "casual-help" to "互助",
    "site" to "站务",
)

val ForumDiscussionFeed = (listOf(DiscussRootSlug) + ForumDiscussionTabs.map { it.first }).joinToString(",")

/** 分类接口提供板块归属和发帖限制。固定的社区栏目顺序与服务端分类契约一致。 */
class ForumCategories(categories: List<Category>) {
    private val byId = categories.associateBy { it.id }
    private val parentIds = categories.filter { it.status == "active" }.mapNotNull { it.parentId }.toSet()
    private val active = categories.filter { category ->
        category.status == "active" &&
            category.kind != "uncategorized" && !category.slug.endsWith("-uncategorized") &&
            (category.parentId == null || parent(category)?.status == "active")
    }
    val boards = active.filter { it.id !in parentIds }

    fun parent(category: Category): Category? = byId[category.parentId]

    fun find(slug: String): Category? = active.firstOrNull { it.slug == slug }

    fun section(category: Category): ForumSection {
        val parent = parent(category)
        return when (category.section ?: parent?.section) {
            "ideas" -> ForumSection.Ideas
            "discuss" -> ForumSection.Discuss
            "resources" -> ForumSection.Resources
            "site" -> ForumSection.Site
            else -> when (parent?.slug ?: category.slug) {
                "create", "xiaoban" -> ForumSection.Ideas
                "resources", "share" -> ForumSection.Resources
                "site" -> ForumSection.Site
                else -> ForumSection.Discuss
            }
        }
    }

    fun boardsIn(section: ForumSection): List<Category> = boards.filter { section(it) == section }

    fun allowsShortTitle(board: Category): Boolean = board.allowShortTitle == true

    fun canPost(board: Category, trustLevel: Int): Boolean = postingEnabled(board) && trustLevel >= board.requiredPostLevel

    fun postingEnabled(board: Category): Boolean =
        board in active && (board in boards || board.slug == DiscussRootSlug) &&
            board.postingEnabled && parent(board)?.postingEnabled != false
}

val Category.requiredPostLevel: Int
    get() = if (adminOnly) 3 else minPostLevel.coerceIn(0, 3)
