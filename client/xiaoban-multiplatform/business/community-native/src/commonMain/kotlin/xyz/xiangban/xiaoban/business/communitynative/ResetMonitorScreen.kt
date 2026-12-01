package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import xyz.xiangban.xiaoban.common.community.ResetEvent
import xyz.xiangban.xiaoban.common.community.ResetEventType
import xyz.xiangban.xiaoban.common.community.ResetMonitor
import xyz.xiangban.xiaoban.common.community.ResetMonitorMobileDays
import xyz.xiangban.xiaoban.common.community.ResetPlatform
import xyz.xiangban.xiaoban.common.community.ResetPlatformId
import xyz.xiangban.xiaoban.common.community.ResetPlatformStatus
import xyz.xiangban.xiaoban.common.community.formatScore
import xyz.xiangban.xiaoban.common.community.messageOf
import xyz.xiangban.xiaoban.common.community.parseIsoMillis
import xyz.xiangban.xiaoban.common.community.resetMonitorDate
import xyz.xiangban.xiaoban.common.community.resetMonitorElapsed
import xyz.xiangban.xiaoban.common.ui.theme.WarnDot

private const val ResetPollIntervalMillis = 60_000L
private const val BenchmarksUrl = "https://aireset.xiaban.xyz/benchmark/"
private val ResetNumberStyle = XType.Title.copy(fontFeatureSettings = "tnum")
private val ResetDateStyle = XType.Caption.copy(fontFeatureSettings = "tnum")

@Composable
internal fun ResetMonitorTab(env: CommunityEnv, visible: Boolean) {
    var monitor by remember(env) { mutableStateOf<ResetMonitor?>(null) }
    var error by remember(env) { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var selectedPlatform by rememberSaveable { mutableStateOf<ResetPlatformId?>(null) }
    var selectedType by rememberSaveable { mutableStateOf<ResetEventType?>(null) }
    var selectedMarkerId by rememberSaveable { mutableStateOf<String?>(null) }
    var recordId by rememberSaveable { mutableStateOf<String?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val uriHandler = LocalUriHandler.current
    val snapshot = monitor
    val record = snapshot?.events?.firstOrNull { it.id == recordId }

    LaunchedEffect(visible) {
        if (!visible) recordId = null
    }
    LaunchedEffect(env, lifecycle, visible, record != null, attempt) {
        if (!visible || record != null) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                try {
                    val data = env.forum.resetMonitor()
                    currentCoroutineContext().ensureActive()
                    monitor = data
                    error = null
                } catch (failure: Exception) {
                    currentCoroutineContext().ensureActive()
                    error = messageOf(failure)
                }
                delay(ResetPollIntervalMillis)
            }
        }
    }

    val timeline = remember(snapshot) { snapshot?.mobileTimeline().orEmpty() }
    val marker = timeline.firstOrNull { it.id == selectedMarkerId } ?: timeline.firstOrNull()
    val rows = remember(snapshot, selectedPlatform, selectedType) {
        snapshot?.history(selectedPlatform, selectedType).orEmpty()
    }
    val status = when {
        snapshot?.sample == true -> "示例数据" to WarnDot
        error != null -> "更新失败" to WarnDot
        snapshot == null -> "加载中" to MaterialTheme.colorScheme.onSurfaceVariant
        snapshot.hasPublishedData -> "实时" to Success
        else -> "暂无数据" to MaterialTheme.colorScheme.onSurfaceVariant
    }
    val clock = snapshot?.asOf?.let(::parseIsoMillis)

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = CommunityFeedPadding) {
            item(key = "overview") {
                Column(Modifier.padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    ResetOverview(
                        platforms = snapshot?.platforms.orEmpty(),
                        status = status,
                        clock = clock,
                        selected = selectedPlatform,
                        select = { selectedPlatform = if (selectedPlatform == it) null else it },
                        onBenchmarks = {
                            val platform = env.platform
                            if (platform != null) platform.openUrl(BenchmarksUrl) else uriHandler.openUri(BenchmarksUrl)
                        },
                    )
                    error?.let { Banner(it, warn = true, actionText = "重试", onAction = { attempt++ }) }
                }
            }
            item(key = "timeline") {
                ResetTimeline(timeline, marker) { selectedMarkerId = it.id }
            }
            resetHistory(
                selectedPlatform, { selectedPlatform = null }, selectedType, { selectedType = it },
                rows, open = { recordId = it.id },
            )
        }
        if (visible && record != null) {
            ResetEventDetails(record, onDismiss = { recordId = null })
        }
    }
}

@Composable
private fun ResetOverview(
    platforms: List<ResetPlatform>,
    status: Pair<String, Color>,
    clock: Long?,
    selected: ResetPlatformId?,
    select: (ResetPlatformId) -> Unit,
    onBenchmarks: () -> Unit,
) {
    WhiteCard {
        Row(
            Modifier.fillMaxWidth().padding(bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("御三家重置概览", Modifier.weight(1f, fill = false), style = XType.Section, fontWeight = FontWeight.SemiBold)
                ResetBadge(status.first, status.second)
            }
            Row(
                Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = onBenchmarks).padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text("订阅实测", style = XType.Secondary, color = LocalExtraColors.current.brandInk, maxLines = 1)
                XIcon(AiHomeIcons.ArrowUpRight, tint = LocalExtraColors.current.brandInk, size = 12.dp)
            }
        }
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ResetPlatformId.entries.forEach { platform ->
                val report = platforms.firstOrNull { it.id == platform }
                ResetOverviewTile(platform, report, clock, platform == selected, Modifier.weight(1f)) { select(platform) }
            }
        }
    }
}

@Composable
private fun ResetOverviewTile(
    platform: ResetPlatformId,
    report: ResetPlatform?,
    clock: Long?,
    selected: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    val surface = MaterialTheme.colorScheme.surface
    val neutral = LocalExtraColors.current.fill
    val last = report?.lastGlobalResetAt
    val date = last?.let(::resetMonitorDate)
    val status = report?.status ?: ResetPlatformStatus.Unknown
    val caption = if (status == ResetPlatformStatus.Compensation) "含补偿卡"
        else date?.let { "$it 重置" } ?: "暂无记录"
    val elapsed = clock?.let { resetMonitorElapsed(last, it) } ?: "—"
    val tone = when {
        status == ResetPlatformStatus.Compensation -> WarnDot
        date != null -> Success
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }

    Column(
        modifier.clip(shape)
            .background(if (selected) surface else neutral)
            .border(1.5.dp, if (selected) Brand else Color.Transparent, shape)
            .selectable(selected = selected, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ResetPlatformIcon(platform)
            Text(platform.shortName, style = XType.Secondary, fontWeight = FontWeight(650), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(elapsed, style = ResetNumberStyle, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Dot(tone, 6.dp)
            Text(caption, style = ResetDateStyle, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ResetTimeline(events: List<ResetEvent>, selected: ResetEvent?, select: (ResetEvent) -> Unit) {
    val eventsByCell = remember(events) { events.associateBy { it.platform to it.dayIndex } }
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    WhiteCard {
        Row(
            Modifier.fillMaxWidth().padding(bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("近 15 天动态", Modifier.weight(1f), style = XType.Section, fontWeight = FontWeight.SemiBold, maxLines = 2)
            ResetLegend("全局重置", Success)
            ResetLegend("重置卡/调整", WarnDot)
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ResetPlatformId.entries.forEach { platform ->
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.width(24.dp).semantics { contentDescription = platform.fullName },
                        contentAlignment = Alignment.Center,
                    ) {
                        ResetPlatformIcon(platform)
                    }
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        ResetMonitorMobileDays.forEach { day ->
                            val event = eventsByCell[platform to day]
                            ResetTimelineCell(event, event?.id == selected?.id, Modifier.weight(1f), select)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(start = 34.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("15 天前", style = ResetDateStyle, color = secondary)
                Text("今天", style = ResetDateStyle, color = secondary)
            }
        }

        Column(
            Modifier.fillMaxWidth().padding(top = 12.dp).clip(RoundedCornerShape(8.dp))
                .background(LocalExtraColors.current.fill).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (selected == null) Text("近 15 天暂无重置动态", style = XType.Secondary, color = secondary)
            else {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    ResetBadge(
                        "${selected.platform.fullName} · ${selected.type.label}", selected.type.dotColor,
                        Modifier.weight(1f, fill = false), onNeutral = true,
                    )
                    resetMonitorDate(selected.at, includeTime = !selected.dateOnly)?.let {
                        Text(it, Modifier.padding(start = 8.dp), style = ResetDateStyle, color = secondary, maxLines = 1)
                    }
                }
                Text(
                    selected.summary.ifBlank { selected.title },
                    style = XType.Secondary, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun ResetLegend(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.size(8.dp).background(color, RoundedCornerShape(2.dp)))
        Text(label, style = XType.Caption, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
    }
}

@Composable
private fun ResetTimelineCell(event: ResetEvent?, selected: Boolean, modifier: Modifier, select: (ResetEvent) -> Unit) {
    val shape = RoundedCornerShape(4.dp)
    val colors = MaterialTheme.colorScheme
    val fill = when (event?.type) {
        ResetEventType.Global -> Success
        ResetEventType.Banked, ResetEventType.Policy -> WarnDot
        null -> LocalExtraColors.current.fill
    }
    Box(
        modifier.height(20.dp).clip(shape).background(fill)
            .then(if (event == null) Modifier else Modifier
                .semantics { contentDescription = "${event.platform.fullName} · ${event.type.label}：${event.title}" }
                .selectable(selected = selected, role = Role.Button) { select(event) })
            .then(if (event != null && selected) Modifier.border(2.dp, colors.onSurface, shape) else Modifier),
    )
}

private fun LazyListScope.resetHistory(
    platform: ResetPlatformId?,
    clearPlatform: () -> Unit,
    type: ResetEventType?,
    selectType: (ResetEventType?) -> Unit,
    rows: List<ResetEvent>,
    open: (ResetEvent) -> Unit,
) {
    item(key = "history-filters") {
        ResetHistoryHeader(platform, clearPlatform, type, selectType, rows.size)
    }
    if (rows.isEmpty()) item(key = "history-empty") {
        Text("当前筛选条件下暂无重置记录", Modifier.historyCardPart(bottom = true)
            .padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp),
            style = XType.Secondary, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    itemsIndexed(rows, key = { _, event -> "reset-record-${event.id}" }) { index, event ->
        ResetHistoryRow(event, first = index == 0, last = index == rows.lastIndex) { open(event) }
    }
}

@Composable
private fun ResetHistoryHeader(
    platform: ResetPlatformId?,
    clearPlatform: () -> Unit,
    type: ResetEventType?,
    selectType: (ResetEventType?) -> Unit,
    count: Int,
) {
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.padding(top = 12.dp).historyCardPart(top = true).padding(start = 16.dp, top = 16.dp, end = 16.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("近期重置记录", style = XType.Section, fontWeight = FontWeight.SemiBold)
            if (platform != null) {
                Text(
                    "仅看 ${platform.shortName} ×",
                    Modifier.clip(CircleShape).border(1.dp, Brand, CircleShape)
                        .clickable(role = Role.Button, onClickLabel = "清除平台筛选", onClick = clearPlatform)
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    style = XType.Caption, color = LocalExtraColors.current.brandInk, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.weight(1f))
            Text("$count 条", style = ResetDateStyle, color = secondary, maxLines = 1)
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup().padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ResetTypePill("全部类型", selected = type == null) { selectType(null) }
            ResetEventType.entries.forEach { option ->
                ResetTypePill(option.label, selected = option == type) { selectType(option) }
            }
        }
    }
}

@Composable
private fun ResetHistoryRow(event: ResetEvent, first: Boolean, last: Boolean, open: () -> Unit) {
    Column(Modifier.historyCardPart(bottom = last).padding(horizontal = 16.dp)) {
        if (!first) Hairline()
        Column(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "查看记录详情", onClick = open)
                .padding(top = 12.dp, bottom = if (last) 16.dp else 12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(event.platform.historyName, style = XType.Secondary, fontWeight = FontWeight.SemiBold, maxLines = 1)
                ResetBadge(event.type.label, event.type.dotColor)
                Spacer(Modifier.weight(1f))
                resetMonitorDate(event.at)?.let {
                    Text(it, style = ResetDateStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Text(event.title, style = XType.Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Draw one continuous outlined card over lazily composed history rows. */
@Composable
private fun Modifier.historyCardPart(top: Boolean = false, bottom: Boolean = false): Modifier {
    val radius = 16.dp
    val shape = RoundedCornerShape(
        topStart = if (top) radius else 0.dp, topEnd = if (top) radius else 0.dp,
        bottomStart = if (bottom) radius else 0.dp, bottomEnd = if (bottom) radius else 0.dp,
    )
    val edgeColor = LocalExtraColors.current.hairline
    return fillMaxWidth().clip(shape).background(MaterialTheme.colorScheme.surface).drawWithContent {
        drawContent()
        val lineWidth = 1.dp.toPx()
        val halfLine = lineWidth / 2
        if (top || bottom) {
            val corner = radius.toPx()
            // Extend the hidden edge beyond this part; adjacent rows continue the side borders.
            drawRoundRect(
                color = edgeColor,
                topLeft = Offset(halfLine, if (top) halfLine else -corner),
                size = Size(size.width - lineWidth, size.height + corner - halfLine),
                cornerRadius = CornerRadius(corner - halfLine),
                style = Stroke(lineWidth),
            )
        } else {
            drawLine(edgeColor, Offset(halfLine, 0f), Offset(halfLine, size.height), lineWidth)
            drawLine(edgeColor, Offset(size.width - halfLine, 0f), Offset(size.width - halfLine, size.height), lineWidth)
        }
    }
}

@Composable
private fun ResetTypePill(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.heightIn(min = 32.dp).clip(CircleShape)
            .background(if (selected) colors.primary else LocalExtraColors.current.fill)
            .selectable(selected = selected, role = Role.Tab, onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = XType.Secondary, color = if (selected) colors.onPrimary else colors.onSurfaceVariant,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1)
    }
}

@Composable
private fun ResetEventDetails(event: ResetEvent, onDismiss: () -> Unit) {
    val uriHandler = LocalUriHandler.current
    BottomSheet(onDismiss, showHandle = true, cancelLabel = "关闭") {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(event.title, style = XType.Section, fontWeight = FontWeight.SemiBold)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween) {
                ResetBadge("${event.platform.fullName} · ${event.type.label}", event.type.dotColor, Modifier.weight(1f, fill = false))
                resetMonitorDate(event.at, includeTime = !event.dateOnly)?.let {
                    Text(it, Modifier.padding(start = 8.dp), style = ResetDateStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (event.summary.isNotBlank() && event.summary != event.title) Text(event.summary, style = XType.Secondary)
            if (event.scope.isNotBlank()) Text(event.scope, style = XType.Secondary, color = MaterialTheme.colorScheme.onSurfaceVariant)
            event.intervalDays?.let { Text("间隔 ${formatScore(it)} 天", style = ResetDateStyle, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            event.sourceUrl?.takeIf { it.startsWith("https://") }?.let { url ->
                Text(event.sourceName ?: "官方公告", Modifier.clickable(role = Role.Button) { runCatching { uriHandler.openUri(url) } },
                    style = XType.Secondary, color = MaterialTheme.colorScheme.primary)
            }
        }
    }
}

@Composable
private fun ResetBadge(label: String, dot: Color, modifier: Modifier = Modifier, onNeutral: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.heightIn(min = 24.dp).background(if (onNeutral) colors.surface else LocalExtraColors.current.fill, CircleShape)
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Dot(dot, 6.dp)
        Text(label, style = XType.Caption, color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ResetPlatformIcon(platform: ResetPlatformId) {
    val icon: ImageVector
    val tint: Color
    when (platform) {
        ResetPlatformId.ChatGpt -> {
            val logo = checkNotNull(BrandLogos.find("openai"))
            icon = logo.icon
            tint = logo.color
        }
        ResetPlatformId.Antigravity -> {
            icon = BrandLogos.Gemini.icon
            tint = Color(0xFF4285F4)
        }
        ResetPlatformId.Claude -> {
            icon = BrandLogos.Claude.icon
            tint = BrandLogos.Claude.color
        }
    }
    XIcon(icon, tint = tint, size = 14.dp)
}

private val ResetPlatformId.shortName: String get() = when (this) {
    ResetPlatformId.ChatGpt -> "ChatGPT"
    ResetPlatformId.Antigravity -> "反重力"
    ResetPlatformId.Claude -> "Claude"
}

private val ResetPlatformId.historyName: String get() = if (this == ResetPlatformId.ChatGpt) "ChatGPT / Codex" else shortName

private val ResetPlatformId.fullName: String get() = if (this == ResetPlatformId.Antigravity) "反重力 Antigravity" else historyName

private val ResetEventType.label: String get() = when (this) {
    ResetEventType.Global -> "全局重置"
    ResetEventType.Banked -> "重置卡"
    ResetEventType.Policy -> "政策调整"
}

private val ResetEventType.dotColor: Color @Composable get() = when (this) {
    ResetEventType.Global -> Success
    ResetEventType.Banked -> WarnDot
    ResetEventType.Policy -> MaterialTheme.colorScheme.onSurfaceVariant
}
