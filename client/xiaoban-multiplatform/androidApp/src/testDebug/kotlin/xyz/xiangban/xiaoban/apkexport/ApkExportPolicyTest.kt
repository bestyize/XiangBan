package xyz.xiangban.xiaoban.apkexport

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class ApkExportPolicyTest {
    private val day = 86_400_000L

    @Test fun onlyCloudCanGrantAndRevokeAcrossRestarts() = runTest {
        var persisted = 0L
        var remote: Boolean? = null
        fun open() = ApkExportPolicy(backgroundScope, persisted, { persisted = it }, { remote }, { day + testScheduler.currentTime })

        val policy = open()
        policy.refresh()
        assertFalse(policy.enabled.value)
        remote = true
        policy.refresh()
        assertTrue(policy.enabled.value)
        remote = null
        val restarted = open()
        restarted.refresh()
        assertTrue(restarted.isEnabled())
        remote = false
        restarted.refresh()
        assertFalse(restarted.enabled.value)
        assertFalse(open().isEnabled())
    }

    @Test fun onlyFreshCloudApprovalExtendsTheOfflineWindow() = runTest {
        var saved = 0L
        var remote: Boolean? = true
        val policy = ApkExportPolicy(backgroundScope, saved, { saved = it }, { remote }, { day + testScheduler.currentTime })
        policy.refresh()
        advanceTimeBy(day / 2)
        policy.refresh()
        advanceTimeBy(day / 2)
        remote = null
        policy.refresh()
        assertTrue(policy.isEnabled())
        advanceTimeBy(day / 2)
        runCurrent()
        assertFalse(policy.enabled.value)
        assertEquals(0L, saved)
    }

    @Test fun expiredAndFutureTimestampsDoNotAuthorizeOfflineExport() = runTest {
        for (stamp in listOf(day, day * 2 + 1)) {
            var stored = stamp
            val policy = ApkExportPolicy(backgroundScope, stored, { stored = it }, { null }, { day * 2 })
            assertFalse(policy.isEnabled())
            assertEquals(0L, stored)
        }
    }

    @Test fun foregroundAndRuntimeMenuShareAnInFlightRefresh() = runTest {
        var fetches = 0
        val response = CompletableDeferred<Boolean>()
        val policy = ApkExportPolicy(backgroundScope, 0, {}, {
            fetches++
            response.await()
        }, { day })
        val first = async { policy.refresh() }
        val second = async { policy.refresh() }
        runCurrent()
        assertEquals(1, fetches)
        first.cancel()
        response.complete(true)
        second.await()
        assertTrue(policy.isEnabled())
        assertEquals(1, fetches)
    }

    @Test fun publicResponseRequiresAnExplicitBooleanAndDistinguishesOutages() = runTest {
        var status = HttpStatusCode.OK
        var payload = """{"offlineApkExport":true}"""
        var offline = false
        HttpClient(MockEngine { request ->
            assertEquals("https://wallpaper.xiangban.xyz/api/v1/android/features", request.url.toString())
            if (offline) throw IOException("offline")
            respond(payload, status)
        }).use { client ->
            assertEquals(true, fetchApkExportFlag(client))
            for (body in listOf("""{"offlineApkExport":false}""", "{}", """{"offlineApkExport":"true"}""", "{")) {
                payload = body
                assertEquals(false, fetchApkExportFlag(client))
            }
            status = HttpStatusCode.NotFound
            assertEquals(false, fetchApkExportFlag(client))
            status = HttpStatusCode.ServiceUnavailable
            assertNull(fetchApkExportFlag(client))
            offline = true
            assertNull(fetchApkExportFlag(client))
        }
    }
}
