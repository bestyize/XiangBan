package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.xiangban.xiaoban.common.community.Load
import xyz.xiangban.xiaoban.common.community.NewsItem
import xyz.xiangban.xiaoban.common.community.Page

/** 小伴前沿使用真实文章封面，点击打开站内专题。 */
@Composable
internal fun FrontierSection(
    env: CommunityEnv,
    state: Load<Page<NewsItem>>,
    retry: () -> Unit,
    open: (Route) -> Unit,
    visible: Boolean,
) {
    if (state is Load.Ready && state.value.items.isEmpty()) return
    Column(Modifier.fillMaxWidth().communityFeedCard(16.dp).padding(start = 12.dp, top = 12.dp, end = 12.dp, bottom = 14.dp)) {
        when (state) {
            is Load.Ready -> FrontierCarousel(env, state.value.items.take(5), open, visible)
            is Load.Failed -> {
                FrontierHeading()
                Banner(state.message, warn = true, actionText = "重试", onAction = retry)
            }
            Load.Loading -> {
                FrontierHeading()
                Spinner(Modifier.fillMaxWidth().height(120.dp))
            }
        }
    }
}

@Composable
private fun FrontierHeading(indicator: @Composable RowScope.() -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("前沿", style = feedText(16), color = feedInk, fontWeight = FontWeight.Bold)
        indicator()
    }
}

@Composable
private fun FrontierCarousel(env: CommunityEnv, items: List<NewsItem>, open: (Route) -> Unit, visible: Boolean) {
    val pager = rememberPagerState { items.size }
    val selected = pager.currentPage.coerceIn(items.indices)
    val dragged by pager.interactionSource.collectIsDraggedAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(visible, items.size, pager.settledPage, dragged) {
        if (!visible || dragged || items.size < 2) return@LaunchedEffect
        while (true) {
            delay(6_000)
            if (!pager.isScrollInProgress) pager.animateScrollToPage((pager.currentPage + 1) % items.size)
        }
    }

    FrontierHeading {
        Text(
            "${(selected + 1).toString().padStart(2, '0')} / ${items.size.toString().padStart(2, '0')}",
            Modifier.background(feedFill, CircleShape).padding(horizontal = 7.dp, vertical = 3.dp),
            style = feedText(11, 14.0), color = feedMuted, fontWeight = FontWeight.SemiBold,
        )
        if (items.size > 1) {
            Spacer(Modifier.weight(1f))
            Row(
                Modifier.selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(1.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                items.forEachIndexed { index, article ->
                    val active = selected == index
                    Box(
                        Modifier.height(30.dp)
                            .semantics { contentDescription = "第 ${index + 1} 条：${article.title}" }
                            .selectable(selected = active, role = Role.Tab, onClick = {
                                scope.launch { pager.animateScrollToPage(index) }
                            })
                            .padding(horizontal = 2.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(Modifier.size(if (active) 22.dp else 7.dp, 7.dp)
                            .background(if (active) Brand else feedMuted.copy(alpha = .4f), CircleShape))
                    }
                }
            }
        }
    }

    HorizontalPager(
        pager,
        Modifier.fillMaxWidth().height(208.dp).clip(RoundedCornerShape(12.dp)).background(Color(0xFF141923)),
        key = { items[it].key },
    ) { page ->
        val article = items[page]
        val scrim = Color(0xFF0A0E16)
        val titleShadow = Shadow(Color.Black.copy(alpha = .55f), blurRadius = 6f)
        Box(Modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = "查看专题") {
            open(Route.FrontierArticle(article.key))
        }) {
            if (article.coverUrl.isNotBlank()) {
                Cover(env.forum.imageUrl(article.coverUrl), article.key.hashCode().toLong(), Modifier.fillMaxSize())
            }
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
                .74f to Color.Transparent, .86f to scrim.copy(alpha = .42f), 1f to scrim.copy(alpha = .82f),
            )))
            Column(
                Modifier.fillMaxSize().padding(horizontal = 13.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (article.source.isNotBlank()) FrontierBadge(article.source, Modifier.weight(1f, fill = false), source = true)
                    Spacer(Modifier.weight(1f))
                    val date = (article.sourcePublishedAt ?: article.publishedAt).take(10)
                    val byline = listOfNotNull(date.takeIf { it.length == 10 }?.drop(5), "示例".takeIf { article.sample }).joinToString(" · ")
                    if (byline.isNotBlank()) FrontierBadge(byline)
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(article.title, style = feedText(14.5, 19.6).copy(shadow = titleShadow),
                        fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (article.summary.isNotBlank()) {
                        Text(article.summary, style = feedText(12, 16.8).copy(shadow = titleShadow),
                            color = Color.White.copy(alpha = .84f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

@Composable
private fun FrontierBadge(text: String, modifier: Modifier = Modifier, source: Boolean = false) {
    Row(
        modifier.height(24.dp).background(Color(0x9E0C1018), CircleShape)
            .border(1.dp, Color.White.copy(alpha = .16f), CircleShape).padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (source) Dot(Brand, 6.dp)
        Text(text, style = feedText(11.5, 16.1), color = Color.White.copy(alpha = .94f),
            fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
