package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import xyz.xiangban.xiaoban.common.community.ForumCategories
import xyz.xiangban.xiaoban.common.community.ForumDiscussionTabs
import xyz.xiangban.xiaoban.common.community.ForumSection
import xyz.xiangban.xiaoban.common.community.Load
import xyz.xiangban.xiaoban.common.community.WishBoardSlug

private enum class CommunitySection(val label: String) {
    Discover("发现"), Discuss("广场"), Intel("情报"), Resources("工具箱")
}

private enum class IntelTab(val key: String, val label: String) {
    News("news", "资讯"), OpenSource("opensource", "开源"), Rank("rankings", "模型榜"), Reset("reset", "重置监控")
}

private val IntelTabs = IntelTab.entries.map { it.key to it.label }
private val ResourceTabs = listOf(
    WishBoardSlug to "许愿池", SoftwareResourceTab to "开源软件", "nav" to "导航", MoviesResourceTab to "影视",
)

/** 各列表在末尾为悬浮导航留出空白，可以滚到导航下方。 */
@Composable
fun CommunityScreen(
    env: CommunityEnv,
    open: (Route) -> Unit,
    onPostDestination: (Route.NewPost) -> Unit = {},
    visible: Boolean = true,
    publishedMovieId: Long? = null,
) {
    var section by rememberSaveable { mutableStateOf(CommunitySection.Discover.name) }
    var intelSub by rememberSaveable { mutableStateOf(IntelTab.News.key) }
    val hotRankingOpenCount = rememberSaveable { if (intelSub == "hot") 1 else 0 }
    var discussSub by rememberSaveable { mutableStateOf(AllDiscussions) }
    var resourceSub by rememberSaveable { mutableStateOf(WishBoardSlug) }
    LaunchedEffect(publishedMovieId) {
        if (publishedMovieId != null) {
            section = CommunitySection.Resources.name
            resourceSub = MoviesResourceTab
        }
    }
    val intelTab = when (intelSub) {
        "hot", "open-source" -> IntelTab.OpenSource
        "rank" -> IntelTab.Rank
        else -> IntelTab.entries.firstOrNull { it.key == intelSub } ?: IntelTab.News
    }
    val current = when {
        section == "Home" && intelSub == "nav" -> CommunitySection.Resources
        section == "Home" && intelSub != "ideas" -> CommunitySection.Intel
        else -> CommunitySection.entries.firstOrNull { it.name == section } ?: CommunitySection.Discover
    }
    val discussionTab = when (discussSub) {
        "tag:design", "tag:3d", "3d" -> "design"
        else -> ForumDiscussionTabs.firstOrNull { it.first == discussSub }?.first ?: AllDiscussions
    }
    val resourceTab = when {
        section == "Home" && intelSub == "nav" -> "nav"
        resourceSub in setOf("directory:software", "open", "resource-open") -> SoftwareResourceTab
        else -> ResourceTabs.firstOrNull { it.first == resourceSub }?.first ?: WishBoardSlug
    }
    val loader = rememberLoader(env, "forum-categories") { ForumCategories(env.forum.categories()) }
    val categoryState by loader.state.collectAsState()
    val session by env.session.state.collectAsState()
    val notificationRevision by env.social.notificationRevision.collectAsState()
    val unread = if (session.loggedIn) {
        val notificationLoader = rememberLoader(env, listOf("community-notifications", session.accountId, session.generation, notificationRevision)) {
            env.forum.unreadCount()
        }
        val state by notificationLoader.state.collectAsState()
        (state as? Load.Ready)?.value ?: 0
    } else 0
    SideEffect {
        onPostDestination(
            if (current == CommunitySection.Resources) Route.NewPost(ForumSection.Resources, WishBoardSlug)
            else Route.NewPost(ForumSection.Discuss),
        )
    }

    fun showOpenSource() {
        intelSub = IntelTab.OpenSource.key
        section = CommunitySection.Intel.name
    }

    Column(Modifier.fillMaxSize().background(communityCanvas)) {
        CommunityHeader(
            current = current,
            unread = unread,
            onSelect = { section = it.name },
            onSearch = { open(Route.Search) },
            onNotifications = { open(if (session.loggedIn) Route.Notifications else Route.Login) },
        )
        when (current) {
            CommunitySection.Discover, CommunitySection.Discuss -> Unit
            CommunitySection.Intel -> CommunityTabRow(IntelTabs, intelTab.key) { intelSub = it }
            CommunitySection.Resources -> CommunityTabRow(ResourceTabs, resourceTab) {
                resourceSub = it
                section = CommunitySection.Resources.name
            }
        }
        if (current != CommunitySection.Discuss) Hairline()
        Box(Modifier.weight(1f).fillMaxWidth()) {
            RetainedTabPage(selected = current == CommunitySection.Discover) {
                IdeasFeed(env, categoryState, loader::reload, open)
            }
            IntelTab.entries.forEach { page ->
                key(page.key) {
                    RetainedTabPage(selected = current == CommunitySection.Intel && page == intelTab) {
                        when (page) {
                            IntelTab.News -> NewsTab(
                                env, open, ::showOpenSource,
                                visible = visible && current == CommunitySection.Intel && page == intelTab,
                            )
                            IntelTab.OpenSource -> OpenSourceTab(env, open, hotRankingOpenCount)
                            IntelTab.Rank -> RankTab(env, open)
                            IntelTab.Reset -> ResetMonitorTab(
                                env, visible = visible && current == CommunitySection.Intel && page == intelTab,
                            )
                        }
                    }
                }
            }
            RetainedTabPage(selected = current == CommunitySection.Discuss) {
                DiscussTab(env, discussionTab, { discussSub = it }, open)
            }
            ResourceTabs.forEach { (tab, _) ->
                key(tab) {
                    RetainedTabPage(selected = current == CommunitySection.Resources && tab == resourceTab) {
                        ResourceTab(env, tab, open, publishedMovieId)
                    }
                }
            }
        }
    }
}

@Composable
private fun CommunityHeader(
    current: CommunitySection,
    unread: Int,
    onSelect: (CommunitySection) -> Unit,
    onSearch: () -> Unit,
    onNotifications: () -> Unit,
) {
    val surface = communityBarSurface
    BoxWithConstraints(
        Modifier.fillMaxWidth().background(surface).statusBarsPadding().height(46.dp).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        val compact = maxWidth < 350.dp
        val iconWidth = if (compact) 28.dp else 34.dp
        val actionWidth = iconWidth * 2 + 4.dp
        Row(
            Modifier.fillMaxWidth().padding(horizontal = actionWidth).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(if (compact) 3.dp else 14.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CommunitySection.entries.forEach { section ->
                val active = section == current
                Box(
                    Modifier.height(46.dp).selectable(active, role = Role.Tab, onClick = { onSelect(section) })
                        .padding(horizontal = 2.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CommunityNavLabel(
                        section.label, active,
                        if (compact) feedText(14, 22.5) else feedText(if (active) 16 else 15, 22.5),
                        showUnderline = false,
                    )
                }
            }
        }
        Row(Modifier.align(Alignment.CenterEnd), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.width(iconWidth).height(34.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onSearch),
                contentAlignment = Alignment.Center) {
                XIcon(XIcons.NavSearch, tint = feedInk, size = 17.dp, description = "搜索社区")
            }
            Box(Modifier.width(iconWidth).height(34.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onNotifications),
                contentAlignment = Alignment.Center) {
                XIcon(XIcons.NavBell, tint = feedInk, size = 17.dp,
                    description = if (unread > 0) "通知，${unread}条未读" else "通知")
                if (unread > 0) Box(Modifier.align(Alignment.TopEnd).padding(3.5.dp).size(9.dp)
                    .background(surface, CircleShape).padding(1.5.dp).background(Brand, CircleShape))
            }
        }
    }
}
