package xyz.xiangban.xiaoban.apkexport

import android.content.Context
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import io.ktor.client.HttpClient
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import xyz.xiangban.xiaoban.common.community.CLIENT_API_ORIGIN

internal const val APK_POLICY_REFRESH_MS = 5 * 60_000L
private const val OFFLINE_GRANT_MS = 24 * 60 * 60_000L
private const val FEATURES_URL = "$CLIENT_API_ORIGIN/api/v1/android/features"

/** Only the host's main process owns this policy. A network failure cannot extend a grant. */
internal class ApkExportPolicy(
    private val scope: CoroutineScope,
    private var grantedAt: Long,
    private val saveGrant: (Long) -> Unit,
    private val fetch: suspend () -> Boolean?,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var refreshing: Deferred<Unit>? = null
    private val flag = MutableStateFlow(false)
    val enabled = flag.asStateFlow()
    private var expiry: Job? = null

    init { applyGrant(grantedAt) }

    private fun remaining(at: Long): Long {
        val time = now()
        if (at <= 0 || time < at) return 0
        return (OFFLINE_GRANT_MS - (time - at)).coerceAtLeast(0)
    }

    @Synchronized
    private fun applyGrant(at: Long) {
        val duration = remaining(at)
        val validAt = if (duration > 0) at else 0L
        if (grantedAt != validAt) {
            saveGrant(validAt)
            grantedAt = validAt
        }
        flag.value = duration > 0
        expiry?.cancel()
        expiry = if (duration > 0) scope.launch {
            delay(duration)
            synchronized(this@ApkExportPolicy) {
                if (grantedAt == at) applyGrant(0)
            }
        } else null
    }

    @Synchronized
    fun isEnabled(): Boolean {
        if (grantedAt != 0L && remaining(grantedAt) == 0L) applyGrant(0)
        return flag.value
    }

    suspend fun refresh() {
        val request = synchronized(this) {
            refreshing?.takeIf { it.isActive } ?: scope.async {
                isEnabled()
                val allowed = fetch() ?: return@async
                applyGrant(if (allowed) now() else 0)
            }.also { refreshing = it }
        }
        request.await()
    }

    fun syncWhileStarted(owner: LifecycleOwner) {
        owner.lifecycleScope.launch {
            owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (isActive) {
                    refresh()
                    delay(APK_POLICY_REFRESH_MS)
                }
            }
        }
    }
}

internal fun createApkExportPolicy(context: Context, scope: CoroutineScope): ApkExportPolicy {
    val prefs = context.getSharedPreferences("android_features", Context.MODE_PRIVATE)
    val key = "apk_export_granted_at"
    val client = HttpClient {
        followRedirects = false
        install(HttpTimeout) { requestTimeoutMillis = 3_000 }
    }
    return ApkExportPolicy(
        scope, prefs.getLong(key, 0),
        saveGrant = { prefs.edit().putLong(key, it).apply() },
        fetch = { fetchApkExportFlag(client) },
    )
}

internal suspend fun fetchApkExportFlag(client: HttpClient): Boolean? = try {
    val response = client.get(FEATURES_URL)
    when (response.status.value) {
        200 -> (Json.parseToJsonElement(response.bodyAsText()) as? JsonObject)?.get("offlineApkExport") == JsonPrimitive(true)
        408, 429, in 500..599 -> null
        else -> false
    }
} catch (e: CancellationException) {
    throw e
} catch (_: SerializationException) {
    false
} catch (_: java.io.IOException) {
    null
}
