package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import xyz.xiangban.xiaoban.common.community.MovieEntry
import xyz.xiangban.xiaoban.common.community.Page
import xyz.xiangban.xiaoban.common.community.messageOf
import xyz.xiangban.xiaoban.common.community.navigationUrl

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MoviesTab(env: CommunityEnv, open: (Route) -> Unit) {
    val scope = rememberCoroutineScope()
    val uriHandler = LocalUriHandler.current
    var listing by remember(env) { mutableStateOf<Page<MovieEntry>?>(null) }
    var requestedPage by remember(env) { mutableStateOf<Int?>(null) }
    var error by remember(env) { mutableStateOf<String?>(null) }
    var retryRefresh by remember(env) { mutableStateOf(false) }

    fun load(refresh: Boolean = false) {
        val previous = listing
        if (requestedPage != null || (!refresh && previous?.hasMore == false)) return
        val pageNumber = if (refresh) 1 else (previous?.page ?: 0) + 1
        requestedPage = pageNumber
        error = null
        scope.launch {
            try {
                val page = env.forum.movies(pageNumber)
                listing = if (refresh || previous == null) page
                    else page.copy(items = (previous.items + page.items).distinctBy(MovieEntry::key))
            } catch (failure: CancellationException) {
                throw failure
            } catch (failure: Exception) {
                error = messageOf(failure)
                retryRefresh = refresh
            } finally {
                requestedPage = null
            }
        }
    }

    LaunchedEffect(env) { load() }
    val current = listing
    val cards = current?.items.orEmpty()
    PullToRefreshBox(
        isRefreshing = requestedPage == 1 && current != null,
        onRefresh = { load(refresh = true) },
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 20.dp + NavInset),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(cards, key = MovieEntry::key) { movie ->
                val url = navigationUrl(movie.url).takeIf { movie.url.startsWith("https://", ignoreCase = true) }
                MovieCard(movie, enabled = movie.topicId != null || url != null) {
                    val topicId = movie.topicId
                    if (topicId != null) open(Route.Topic(topicId))
                    else if (url != null) {
                        val platform = env.platform
                        if (platform != null) platform.openInBrowser(url) else uriHandler.openUri(url)
                    }
                }
            }
            if (cards.isEmpty()) {
                item {
                    when {
                        error != null -> CenterMessage(error.orEmpty(), "重试", { load(refresh = true) }, Modifier.padding(vertical = 48.dp))
                        current == null -> Spinner(Modifier.height(160.dp))
                        else -> CenterMessage("暂无影视内容", modifier = Modifier.padding(vertical = 48.dp))
                    }
                }
            } else if (current != null && (current.hasMore || error != null)) {
                item {
                    LoadMoreFooter(
                        current.hasMore && requestedPage != 1, error, current.page,
                        onMore = { load() }, onRetry = { load(refresh = retryRefresh) },
                    )
                }
            }
        }
    }
}

@Composable
private fun MovieCard(movie: MovieEntry, enabled: Boolean, open: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val extra = LocalExtraColors.current
    Column(
        Modifier.fillMaxWidth().outlinedCard(16.dp)
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = "查看", onClick = open)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier.size(36.dp).background(extra.fill, RoundedCornerShape(8.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Text(movie.glyph, style = XType.Secondary, color = colors.onSurface, fontWeight = FontWeight.Bold)
            }
            Column(Modifier.weight(1f)) {
                Text(movie.title, style = XType.Body, color = colors.onSurface, fontWeight = FontWeight(650),
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(movie.category, style = XType.Caption, color = extra.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            NeutralDotTag(
                movie.tag, if (movie.tone == "ok") Success else extra.ink3,
                modifier = Modifier.widthIn(max = 112.dp),
            )
        }
        Text(movie.summary, style = XType.Secondary, color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HorizontalDivider(thickness = 1.dp, color = extra.hairline)
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(movie.domain, Modifier.weight(1f), style = XType.Caption, color = extra.ink3,
                    fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("查看", style = XType.Caption, color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium)
                    XIcon(XIcons.ChevronRight, tint = colors.onSurfaceVariant, size = 12.dp)
                }
            }
        }
    }
}
