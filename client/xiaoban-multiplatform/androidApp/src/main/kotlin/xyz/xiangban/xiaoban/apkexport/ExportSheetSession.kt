package xyz.xiangban.xiaoban.apkexport

import android.util.Base64
import android.webkit.WebView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import xyz.xiangban.xiaoban.business.communitynative.ApkExportOptions
import xyz.xiangban.xiaoban.business.communitynative.ApkFinding
import xyz.xiangban.xiaoban.business.communitynative.CommunityPosterResult
import xyz.xiangban.xiaoban.business.communitynative.ExportedApk
import xyz.xiangban.xiaoban.business.communitynative.PlatformActions
import xyz.xiangban.xiaoban.common.community.ForumUploadFile
import xyz.xiangban.xiaoban.common.community.MobileGame

private val stages = listOf("兼容性检查", "本地资源封包", "本机密钥签名", "安装包验签")
private fun obj(vararg fields: Pair<String, Any?>) = JSONObject().apply { fields.forEach { (k, v) -> put(k, v) } }
private fun ByteArray?.png() = this?.let { Base64.encodeToString(it, Base64.NO_WRAP) }.orEmpty()
private fun List<ApkFinding>.json() = JSONArray(map { obj("title" to it.title, "detail" to it.detail, "fix" to it.fix, "reference" to it.reference) })

internal class ExportSheetSession(
    private val exporter: AndroidOfflineApkExport,
    private val platform: PlatformActions,
    private val work: MobileGame,
    private val restoreAtOpen: Boolean,
    private val scope: CoroutineScope,
    private val dismiss: () -> Unit,
    private val edit: () -> Unit,
) {
    private var web: WebView? = null
    private var ready = false
    private var theme = JSONObject()
    private var buildJob: Job? = null
    private var actionJob: Job? = null
    private var customIcon: ByteArray? = null
    private var backupFile: ForumUploadFile? = null
    private var result: ExportedApk? = null
    private var initial = true

    fun attach(view: WebView) { web = view }

    fun theme(accent: String, dark: Boolean, nav: Int) {
        if (theme.optString("accent") == accent && theme.optBoolean("dark") == dark && theme.optInt("inset") == nav) return
        theme = obj("accent" to accent, "dark" to dark, "inset" to nav)
        emit("theme", theme)
    }

    private fun emit(event: String, data: JSONObject = JSONObject()) {
        if (ready) web?.evaluateJavascript(
            "window.apkExportEvent(${JSONObject.quote(event)},${JSONObject.quote(data.toString())})", null)
    }
    fun back() { if (ready) emit("back") else dismiss() }

    fun dispose() {
        ready = false
        web = null
        actionJob?.cancel()
        buildJob?.cancel()
        forgetFile()
    }
    private fun forgetFile() { backupFile?.bytes?.fill(0); backupFile = null }

    private fun runAction(block: suspend () -> Unit) {
        if (actionJob?.isActive == true || buildJob?.isActive == true) return
        actionJob = scope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { emit("finished", obj("message" to (e.message ?: "操作失败，请重试"))) }
        }
    }

    private suspend fun inspect(restored: Boolean = false) {
        val check = try { exporter.inspect(work.id) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            val issue = ApkFinding("无法读取本机作品", e.message ?: "读取失败", "检查本机文件后重新检查。")
            emit("inspection", obj("check" to obj("blockers" to listOf(issue).json(), "warnings" to JSONArray(),
                "passed" to JSONArray()), "options" to obj("name" to work.name)))
            return
        }
        val passed = JSONArray()
        passed.put(obj("label" to "入口", "detail" to "作品入口 index.html 完整"))
        if (check.blockers.none { it.title == "本地资源缺失" || it.title == "存在外部资源依赖" })
            passed.put(obj("label" to "素材", "detail" to "${check.fileCount} 个本地文件已检查"))
        passed.put(obj("label" to "体积", "detail" to "包内文件体积符合限制"))
        if (initial || restored) customIcon = check.options.customIcon
        emit("inspection", obj(
            "check" to obj("lastCode" to check.lastCode, "packageName" to check.packageName,
                "missingKey" to check.missingKey, "warnings" to check.warnings.json(), "blockers" to check.blockers.json(),
                "workIcon" to check.workIcon.png(), "fileCount" to check.fileCount, "totalBytes" to check.totalBytes, "passed" to passed),
            "options" to obj("name" to check.options.name, "orientation" to check.options.orientation,
                "iconId" to check.options.iconChoice, "customIcon" to customIcon.png()),
            "restore" to (initial && restoreAtOpen), "restored" to restored))
        initial = false
    }

    private fun build(request: JSONObject) {
        if (buildJob?.isActive == true || actionJob?.isActive == true) return
        buildJob = scope.launch {
            try {
                val kind = request.getString("icon")
                val icon = when (kind) {
                    "work" -> null
                    "custom" -> requireNotNull(customIcon) { "请重新选择图标" }
                    else -> exporter.presetIcon(kind)
                }
                val options = ApkExportOptions(request.getString("name"), request.getString("orientation"), icon, kind)
                val apk = exporter.build(work.id, options) { stage ->
                    val step = stages.indexOf(stage)
                    // Fraction of the four real packaging stages already completed.
                    emit("progress", obj("step" to step, "progress" to (step * 100 / stages.size)))
                }
                result = apk
                emit("built", obj("name" to options.name.trim(), "filename" to apk.filename,
                    "packageName" to apk.packageName, "code" to apk.version.substringAfterLast('.').toInt() + 1, "bytes" to apk.size))
            } catch (e: CancellationException) { emit("cancelled"); throw e }
            catch (e: Exception) { emit("failed", obj("message" to (e.message ?: "生成失败，请重试"))) }
        }
    }

    fun action(request: JSONObject) {
        when (request.optString("action")) {
            "ready" -> if (!ready) { ready = true; emit("theme", theme); runAction { inspect() } }
            "close" -> if (buildJob?.isActive != true) dismiss()
            "edit" -> if (buildJob?.isActive != true) edit()
            "inspect" -> runAction { inspect() }
            "build" -> build(request)
            "cancel" -> buildJob?.cancel()
            "photo" -> runAction {
                val photo = platform.pickForumPhoto(10 * 1024 * 1024L)
                if (photo == null) emit("finished") else {
                    customIcon = exporter.photoIcon(photo.bytes)
                    emit("photo", obj("png" to customIcon.png()))
                }
            }
            "share" -> result?.let { runAction { exporter.share(it) } }
            "install" -> result?.let { runAction { emit("finished", obj("message" to exporter.install(it))) } }
            "save" -> result?.let { apk -> runAction { saveResult(exporter.save(apk), "saved") } }
            "do-backup" -> runAction {
                val bytes = exporter.backup(work.id, request.getString("password"))
                try { saveResult(platform.saveForumDownload("${work.id}-identity.xbkey", bytes), "backed-up") }
                finally { bytes.fill(0) }
            }
            "pick-file" -> runAction {
                val file = platform.pickForumFile(false, IdentityEncryption.MAX_BACKUP.toLong())
                if (file == null) emit("finished") else {
                    forgetFile(); backupFile = file
                    emit("file", obj("name" to file.name))
                }
            }
            "forget-file" -> forgetFile()
            "do-restore" -> runAction {
                val file = requireNotNull(backupFile) { "请选择加密备份文件" }
                exporter.restore(work.id, request.getString("password"), file.bytes)
                forgetFile()
                inspect(restored = true)
            }
        }
    }
    private fun saveResult(status: CommunityPosterResult, savedEvent: String) {
        when (status) {
            CommunityPosterResult.Saved -> emit(savedEvent)
            CommunityPosterResult.Cancelled -> emit("finished")
            else -> emit("finished", obj("message" to "保存失败，请重试"))
        }
    }
}
