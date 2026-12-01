package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.time.Instant

@Serializable
enum class ResetPlatformId {
    @SerialName("chatgpt") ChatGpt,
    @SerialName("antigravity") Antigravity,
    @SerialName("claude") Claude,
}

@Serializable
enum class ResetPlatformStatus {
    @SerialName("recent") Recent,
    @SerialName("stable") Stable,
    @SerialName("compensation") Compensation,
    @SerialName("unknown") Unknown,
}

@Serializable
enum class ResetEventType {
    @SerialName("global") Global,
    @SerialName("banked") Banked,
    @SerialName("policy") Policy,
}

@Serializable
data class ResetMonitor(
    @SerialName("as_of") val asOf: String,
    val sample: Boolean,
    val platforms: List<ResetPlatform>,
    val events: List<ResetEvent>,
) {
    val hasPublishedData: Boolean
        get() = events.isNotEmpty() || platforms.any {
            it.status != ResetPlatformStatus.Unknown || it.lastGlobalResetAt != null
        }

    fun history(platform: ResetPlatformId? = null, type: ResetEventType? = null): List<ResetEvent> =
        events.filter { (platform == null || it.platform == platform) && (type == null || it.type == type) }
            .sortedByDescending { parseIsoMillis(it.at) ?: Long.MIN_VALUE }

    /** 15 格对应 30 天索引中的 15..29。同一天的全部事件仍在记录列表。 */
    fun mobileTimeline(): List<ResetEvent> = history()
        .filter { it.dayIndex?.let(ResetMonitorMobileDays::contains) == true }
        .distinctBy { it.platform to it.dayIndex }
}

val ResetMonitorMobileDays = 15..29

@Serializable
data class ResetPlatform(
    val id: ResetPlatformId,
    val source: String,
    val status: ResetPlatformStatus,
    @SerialName("last_global_reset_at") val lastGlobalResetAt: String? = null,
    val summary: String,
    @SerialName("count_30d") val count30d: Int,
    @SerialName("average_interval_days") val averageIntervalDays: Double? = null,
    @SerialName("pending_cards") val pendingCards: Int? = null,
)

@Serializable
data class ResetEvent(
    val id: String,
    val platform: ResetPlatformId,
    val type: ResetEventType,
    val at: String,
    val title: String,
    val summary: String,
    val scope: String,
    @SerialName("interval_days") val intervalDays: Double? = null,
    @SerialName("day_index") val dayIndex: Int? = null,
    @SerialName("source_name") val sourceName: String? = null,
    @SerialName("source_url") val sourceUrl: String? = null,
    @SerialName("date_only") val dateOnly: Boolean = false,
)

private const val MinuteMillis = 60_000L
private const val HourMillis = 60 * MinuteMillis
private const val DayMillis = 24 * HourMillis

/** 共同按东八区显示日期，不受设备所在时区影响。 */
fun resetMonitorDate(iso: String, includeTime: Boolean = false): String? {
    val millis = parseIsoMillis(iso) ?: return null
    val local = Instant.fromEpochMilliseconds(millis + 8 * HourMillis).toString()
    return if (includeTime) "${local.substring(5, 10)} ${local.substring(11, 16)}" else local.substring(5, 10)
}

fun resetMonitorElapsed(iso: String?, asOfMillis: Long): String? {
    val resetAt = iso?.let(::parseIsoMillis) ?: return null
    val elapsed = asOfMillis - resetAt
    return when {
        elapsed < 0 -> null
        elapsed >= DayMillis -> "${elapsed / DayMillis} 天前"
        elapsed >= HourMillis -> "${elapsed / HourMillis} 小时前"
        elapsed >= MinuteMillis -> "${elapsed / MinuteMillis} 分钟前"
        else -> "刚刚"
    }
}
