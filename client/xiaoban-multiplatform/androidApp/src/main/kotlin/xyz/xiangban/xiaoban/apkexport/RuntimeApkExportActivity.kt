package xyz.xiangban.xiaoban.apkexport

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import xyz.xiangban.xiaoban.AndroidForumPicker
import xyz.xiangban.xiaoban.AndroidPlatformActions
import xyz.xiangban.xiaoban.AndroidPrefs
import xyz.xiangban.xiaoban.CommunitySharingPlatform
import xyz.xiangban.xiaoban.ForumPickerPlatform
import xyz.xiangban.xiaoban.MOBILE_GAME_ID
import xyz.xiangban.xiaoban.MainActivity
import xyz.xiangban.xiaoban.SharedPrefsTokenStorage
import xyz.xiangban.xiaoban.XiaobanApplication
import xyz.xiangban.xiaoban.common.community.AndroidMobileWorkspace
import xyz.xiangban.xiaoban.common.community.MobileGame
import xyz.xiangban.xiaoban.common.community.MobileGameStore
import xyz.xiangban.xiaoban.common.community.localCopyOfCommunityWork
import xyz.xiangban.xiaoban.common.ui.theme.ThemeState
import kotlin.coroutines.resume

private const val WORK_ID = "work.id"
private const val WORK_KIND = "work.kind"
private const val AUTHOR_ID = "work.author"

// Both components below run in the main process, which owns the current account and cloud policy.
private suspend fun localExportWork(context: Context, request: Intent): MobileGame? = withContext(Dispatchers.IO) {
    try {
        if (!(context.applicationContext as XiaobanApplication).apkExportPolicy.isEnabled()) return@withContext null
        val id = request.getStringExtra(WORK_ID)?.takeIf(MOBILE_GAME_ID::matches) ?: return@withContext null
        val kind = request.getStringExtra(WORK_KIND) ?: return@withContext null
        val store = MobileGameStore(AndroidMobileWorkspace(context.filesDir.resolve("workspace")))
        if (request.hasExtra(AUTHOR_ID)) {
            store.localCopyOfCommunityWork(id, kind, request.getStringExtra(AUTHOR_ID), SharedPrefsTokenStorage(context).load()?.accountId)
        } else store.read(id).takeIf { it.kind == kind }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
}

class RuntimeApkExportAvailability : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                (context.applicationContext as XiaobanApplication).apkExportPolicy.refresh()
                pending.resultCode = if (localExportWork(context, intent) != null) Activity.RESULT_OK else Activity.RESULT_CANCELED
            } finally {
                pending.finish()
            }
        }
    }
}

/** Displays the same export sheet over the running work, with file pickers and signing in the main process. */
class RuntimeApkExportActivity : ComponentActivity() {
    private var work by mutableStateOf<MobileGame?>(null)
    private var checking: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        ThemeState.load(AndroidPrefs(this))
        val platform = CommunitySharingPlatform(ForumPickerPlatform(AndroidPlatformActions(this), AndroidForumPicker(this)), this)
        (application as XiaobanApplication).apkExportPolicy.syncWhileStarted(this)
        setContent {
            val allowed by platform.offlineApkExport.enabled.collectAsState()
            LaunchedEffect(allowed) { if (!allowed) finish() }
            if (allowed) work?.let { game ->
                platform.offlineApkExport.Sheet(platform, game, false, ::finish) {
                    MainActivity.editAfterApkExport.value = game.id
                    startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    finish()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        checking?.cancel()
        checking = lifecycleScope.launch {
            work = localExportWork(this@RuntimeApkExportActivity, intent)
            if (work == null && !isFinishing) {
                Toast.makeText(this@RuntimeApkExportActivity, "当前作品不可导出", Toast.LENGTH_SHORT).show()
                finish()
            }
        }
    }

    companion object {
        internal fun forWork(context: Context, id: String, kind: String, author: String? = null): Intent =
            Intent(context, RuntimeApkExportActivity::class.java).putExtra(WORK_ID, id).putExtra(WORK_KIND, kind).apply {
                if (author != null) putExtra(AUTHOR_ID, author)
            }

        internal suspend fun available(context: Context, target: Intent): Boolean = suspendCancellableCoroutine { waiting ->
            val check = Intent(target).setClass(context, RuntimeApkExportAvailability::class.java)
            context.sendOrderedBroadcast(check, null, object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    if (waiting.isActive) waiting.resume(resultCode == Activity.RESULT_OK)
                }
            }, null, Activity.RESULT_CANCELED, null, null)
        }
    }
}
