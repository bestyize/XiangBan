package xyz.xiangban.xiaoban.common.community

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ResetMonitorTest {
    @Test fun `public endpoint keeps sample, source, and optional event details`() = runTest {
        val server = FakeServer()
        server.on("/api/discover/reset-monitor", body = """
            {
              "as_of":"2026-11-29T10:00:00Z","sample":true,
              "platforms":[{"id":"chatgpt","source":"OpenAI","status":"compensation","last_global_reset_at":"2026-11-27T03:16:00Z",
                            "summary":"发放重置卡","count_30d":4,"average_interval_days":7.2,"pending_cards":1}],
              "events":[{"id":"card","platform":"chatgpt","type":"banked","at":"2026-11-27T03:16:00Z","title":"发放重置卡",
                         "summary":"限流补偿","scope":"Plus / Pro","interval_days":6.8,"day_index":27}]
            }
        """.trimIndent())
        val api = ForumApi(server.client, CommunityConfig()) { error("public endpoint should not request a token") }
        val result = api.resetMonitor()
        assertEquals("/api/discover/reset-monitor", server.requests.single().url.encodedPath)
        assertNull(server.requests.single().headers["Authorization"])
        assertTrue(result.sample)
        assertTrue(result.hasPublishedData)
        assertEquals(ResetPlatformId.ChatGpt, result.platforms.single().id)
        assertEquals(ResetPlatformStatus.Compensation, result.platforms.single().status)
        assertEquals(7.2, result.platforms.single().averageIntervalDays)
        assertEquals(ResetEventType.Banked, result.events.single().type)
        assertEquals("Plus / Pro", result.events.single().scope)
        assertEquals(27, result.events.single().dayIndex)
    }

    @Test fun `highlights the latest event per cell in the 15 day window`() {
        val old = event("old", day = 14, at = "2026-11-14T22:00:00+08:00")
        val other = event("other", day = null, at = "2026-10-12T00:00:00Z")
        val recent = event("recent", day = 29, at = "2026-11-29T05:00:00Z")
        val first = event("first", day = 15, at = "2026-11-15T00:00:00+08:00")
        val firstLater = first.copy(id = "first-later", at = "2026-11-15T03:00:00Z", type = ResetEventType.Policy)
        val claude = recent.copy(id = "claude", platform = ResetPlatformId.Claude, type = ResetEventType.Banked)
        val monitor = ResetMonitor("2026-11-29T10:00:00Z", false, emptyList(), listOf(old, first, recent, firstLater, claude, other))

        assertEquals(15, ResetMonitorMobileDays.count())
        assertEquals(listOf(recent, claude, firstLater), monitor.mobileTimeline())
        assertEquals(listOf(recent, first, old, other), monitor.history(ResetPlatformId.ChatGpt, ResetEventType.Global))
        assertEquals(listOf(claude), monitor.history(type = ResetEventType.Banked))
    }

    @Test fun `empty monitor stays unknown and dates use Shanghai clock`() {
        val monitor = ResetMonitor("2026-11-29T10:00:00Z", false, emptyList(), emptyList())
        assertFalse(monitor.hasPublishedData)
        assertTrue(monitor.mobileTimeline().isEmpty())
        assertEquals("12-01", resetMonitorDate("2026-11-30T23:30:00Z"))
        assertEquals("12-01 07:30", resetMonitorDate("2026-11-30T23:30:00Z", includeTime = true))
        assertEquals("2 天前", resetMonitorElapsed("2026-11-27T03:16:00Z", parseIsoMillis(monitor.asOf)!!))
        assertNull(resetMonitorElapsed("2026-12-01T00:00:00Z", parseIsoMillis(monitor.asOf)!!))
        assertNull(resetMonitorElapsed(null, parseIsoMillis(monitor.asOf)!!))
    }

    private fun event(id: String, day: Int?, at: String) = ResetEvent(
        id, ResetPlatformId.ChatGpt, ResetEventType.Global, at, "", "", "", dayIndex = day,
    )
}
