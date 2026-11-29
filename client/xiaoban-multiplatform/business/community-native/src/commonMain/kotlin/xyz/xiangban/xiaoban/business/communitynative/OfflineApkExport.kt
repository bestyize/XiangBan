package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.runtime.Composable
import kotlinx.coroutines.flow.StateFlow
import xyz.xiangban.xiaoban.common.community.MobileGame

data class ApkExportOptions(val name: String, val orientation: String, val customIcon: ByteArray?,
    val iconChoice: String = if (customIcon == null) "work" else "custom",
)
data class ApkFinding(val title: String, val detail: String, val fix: String = "", val reference: String = "")
data class ApkExportCheck(
    val options: ApkExportOptions, val workIcon: ByteArray?, val packageName: String?, val lastCode: Int,
    val missingKey: Boolean, val blockers: List<ApkFinding>, val warnings: List<ApkFinding>,
    val fileCount: Int, val totalBytes: Long,
)
data class ExportedApk(val fileToken: String, val filename: String, val packageName: String, val version: String, val size: Long)

interface OfflineApkExport {
    val enabled: StateFlow<Boolean>
    fun lastCode(id: String): Int
    @Composable
    fun Sheet(platform: PlatformActions, game: MobileGame, restore: Boolean, dismiss: () -> Unit, edit: () -> Unit)
    fun setEnabled(enabled: Boolean)
    suspend fun inspect(id: String): ApkExportCheck
    suspend fun photoIcon(bytes: ByteArray): ByteArray
    suspend fun build(id: String, options: ApkExportOptions, stage: suspend (String) -> Unit): ExportedApk
    suspend fun backup(id: String, password: String): ByteArray
    suspend fun restore(id: String, password: String, file: ByteArray)
    suspend fun save(apk: ExportedApk): CommunityPosterResult
    fun share(apk: ExportedApk)
    fun install(apk: ExportedApk): String
}
