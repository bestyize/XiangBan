package xyz.xiangban.xiaoban.apkexport

import android.content.ActivityNotFoundException
import android.content.ClipData
import androidx.compose.runtime.Composable
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.FileProvider
import com.caverock.androidsvg.SVG
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import xyz.xiangban.xiaoban.business.communitynative.*
import xyz.xiangban.xiaoban.common.community.AndroidMobileWorkspace
import xyz.xiangban.xiaoban.common.community.MobileGame
import xyz.xiangban.xiaoban.common.community.MobileGameFormat
import xyz.xiangban.xiaoban.common.community.MobileGameStore
import xyz.xiangban.xiaoban.common.community.readMobileGameManifest
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

private fun apkExportPreferences(context: Context) = context.getSharedPreferences("offline_apk_export", Context.MODE_PRIVATE)
private const val EXPORT_ENABLED = "enabled"
internal fun offlineApkExportEnabled(context: Context) = apkExportPreferences(context).getBoolean(EXPORT_ENABLED, false)

internal class AndroidOfflineApkExport(
    private val context: Context,
    private val saveFile: suspend (File, String) -> CommunityPosterResult,
) : OfflineApkExport {
    private val prefs = apkExportPreferences(context)
    private val flag = MutableStateFlow(offlineApkExportEnabled(context))
    override val enabled = flag.asStateFlow()
    private val store by lazy { MobileGameStore(AndroidMobileWorkspace(context.filesDir.resolve("workspace"))) }
    private val outputs get() = context.cacheDir.resolve("exported-apks")

    @Composable
    override fun Sheet(platform: PlatformActions, game: MobileGame, restore: Boolean, dismiss: () -> Unit, edit: () -> Unit) {
        AndroidExportSheet(this, platform, game, restore, dismiss, edit)
    }

    override fun lastCode(id: String) = prefs.getInt("$id.code", 0)

    // Reserve only a name during inspection. A first export has no signing history until verification succeeds.
    private fun packageFor(id: String): String = prefs.getString("$id.pkg", null)
        ?: prefs.getString("$id.proposed", null) ?: ApkIdentity.newPackageName().also {
            prefs.edit().putString("$id.proposed", it).apply()
        }

    internal suspend fun presetIcon(id: String): ByteArray = withContext(Dispatchers.Default) {
        require(id in setOf("sunflower", "carrot"))
        context.assets.open("apk-export-ui/$id.svg").use { renderIcon(it.readBytes(), true) }
    }

    override fun setEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(EXPORT_ENABLED, enabled).apply()
        flag.value = enabled
    }
    private fun requireEnabled() = check(offlineApkExportEnabled(context)) { "请先在设置中开启实验性 APK 导出" }

    private fun wrappingKey(create: Boolean): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        check(create) { "本机发布密钥缺失，请恢复加密备份" }
        val spec = KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
    }

    private fun identity(id: String): ApkIdentity? {
        val pkg = prefs.getString("$id.pkg", null)
        val secret = prefs.getString("$id.sealed", null)
        if (pkg == null && secret == null && !prefs.contains("$id.code") && !prefs.contains("$id.cert")) return null
        try {
            val bytes = IdentityEncryption.open(wrappingKey(false), Base64.decode(requireNotNull(secret), Base64.NO_WRAP))
            val saved = try { ApkIdentity.decode(bytes, id) } finally { bytes.fill(0) }
            check(saved.packageName == pkg && saved.fingerprint == prefs.getString("$id.cert", null) &&
                saved.code == prefs.getInt("$id.code", 0))
            return saved
        } catch (e: Exception) { throw IllegalStateException("原签名缺失或无法读取，请先恢复 .xbkey 发布身份", e) }
    }

    private fun persist(identity: ApkIdentity) {
        val encoded = identity.encode()
        val sealed = try { IdentityEncryption.seal(wrappingKey(true), encoded) } finally { encoded.fill(0) }
        val id = identity.workId
        check(prefs.edit().putString("$id.pkg", identity.packageName).putString("$id.cert", identity.fingerprint)
            .putInt("$id.code", identity.code).putString("$id.sealed", Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()) { "无法保存发布身份" }
    }

    override suspend fun inspect(id: String): ApkExportCheck = withContext(Dispatchers.IO) {
        requireEnabled()
        val files = store.exportFiles(id)
        val game = readMobileGameManifest(files.first { it.path == "manifest.json" }.content)
        val check = OfflineCompatibility.check(game, files)
        val icon = runCatching { renderIcon(files.first { it.path == game.icon }.bytes, game.icon.endsWith(".svg", true)) }.getOrNull()
        lock.withLock {
            val savedIcon = prefs.getString("$id.icon", null)?.let { Base64.decode(it, Base64.NO_WRAP) }
            val options = ApkExportOptions(prefs.getString("$id.name", null) ?: game.name, prefs.getString("$id.orientation", null)
                ?: if (game.orientation == "landscape") "landscape" else "portrait", savedIcon,
                prefs.getString("$id.iconChoice", null) ?: if (savedIcon == null) "work" else "custom")
            val missing = try { identity(id); false } catch (_: IllegalStateException) { true }
            ApkExportCheck(options, icon, packageFor(id), lastCode(id), missing, check.blockers,
                if (icon != null) check.warnings else check.warnings + ApkFinding("作品图标无法读取", "点按图标，从相册或预设中选择后可生成。"),
                files.size, files.sumOf { it.bytes.size.toLong() })
        }
    }

    override suspend fun photoIcon(bytes: ByteArray): ByteArray = withContext(Dispatchers.Default) { requireEnabled(); renderIcon(bytes, false) }

    override suspend fun build(id: String, options: ApkExportOptions, stage: suspend (String) -> Unit): ExportedApk = withContext(Dispatchers.IO) {
        lock.withLock {
            requireEnabled()
            MobileGameFormat.id(id)
            require(options.name.isNotBlank() && options.name.codePointCount(0, options.name.length) <= 24 &&
                options.name.none(Char::isISOControl)) { "应用名需要 1 至 24 个字" }
            require(options.orientation in setOf("portrait", "landscape"))
            val job = currentCoroutineContext()
            suspend fun step(label: String) { job.ensureActive(); requireEnabled(); withContext(Dispatchers.Main) { stage(label) } }
            step("兼容性检查")
            val files = store.exportFiles(id)
            val game = readMobileGameManifest(files.first { it.path == "manifest.json" }.content)
            val check = OfflineCompatibility.check(game, files)
            require(check.blockers.isEmpty()) { check.blockers.joinToString("\n") { it.detail } }
            val icon = options.customIcon ?: renderIcon(files.first { it.path == game.icon }.bytes, game.icon.endsWith(".svg", true))
            prefs.edit().putString("$id.name", options.name).putString("$id.orientation", options.orientation)
                .putString("$id.iconChoice", options.iconChoice)
                .putString("$id.icon", options.customIcon?.let { Base64.encodeToString(it, Base64.NO_WRAP) }).apply()
            val previous = identity(id) ?: ApkIdentity.create(id, packageFor(id))
            check(previous.code < 2_100_000_000) { "版本号已达上限" }
            val next = previous.copy(code = previous.code + 1)
            val token = UUID.randomUUID().toString()
            val output = outputs.resolve(token)
            val temp = context.cacheDir.resolve("apk-build")
            // A single process-wide build owns this directory, including cleanup after process death.
            temp.deleteRecursively()
            check(temp.mkdirs()) { "无法创建临时打包目录" }
            var published = false
            try {
                step("本地资源封包")
                val available = context.cacheDir.usableSpace
                val required = files.sumOf { it.bytes.size.toLong() } * 3 + 12L * 1024 * 1024
                check(available > required) {
                    "本机可用存储空间不足（当前剩余 ${available / 1048576} MB，临时封包至少需要 ${required / 1048576 + 1} MB）。清理空间后可直接重试。"
                }
                val template = temp.resolve("template.apk")
                context.assets.open("offline-apk/template.bin").use { input -> template.outputStream().use(input::copyTo) }
                val unsigned = temp.resolve("unsigned.apk")
                StandaloneApk.pack(template, unsigned, files, next, options.name.trim(), options.orientation, icon) { job.ensureActive() }
                step("本机密钥签名")
                val signed = temp.resolve("signed.apk")
                StandaloneApk.sign(unsigned, signed, next)
                step("安装包验签")
                StandaloneApk.verify(signed, next)
                @Suppress("DEPRECATION")
                val parsed = context.packageManager.getPackageArchiveInfo(signed.path, 0)
                @Suppress("DEPRECATION")
                check(parsed?.packageName == next.packageName && parsed.versionCode == next.code) { "安装包的包名或版本校验失败" }
                job.ensureActive(); requireEnabled()
                outputs.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 7L * 86_400_000 }?.forEach { it.deleteRecursively() }
                check(output.mkdirs()) { "无法创建 APK 输出目录" }
                val version = apkVersion(next.code)
                val file = output.resolve("$id-$version.apk")
                check(signed.renameTo(file)) { "无法保存已验签的 APK" }
                persist(next)
                published = true
                ExportedApk(token, file.name, next.packageName, version, file.length())
            } finally {
                temp.deleteRecursively()
                if (!published) output.deleteRecursively()
            }
        }
    }

    override suspend fun backup(id: String, password: String): ByteArray = withContext(Dispatchers.IO) {
        requireEnabled(); MobileGameFormat.id(id)
        lock.withLock { IdentityEncryption.backup(checkNotNull(identity(id)) { "请先生成 APK" }, password) }
    }
    override suspend fun restore(id: String, password: String, file: ByteArray) = withContext(Dispatchers.IO) {
        requireEnabled()
        store.read(id)
        val restored = IdentityEncryption.restore(file, password, id)
        lock.withLock {
            requireEnabled()
            val knownPkg = prefs.getString("$id.pkg", null)
            val knownCert = prefs.getString("$id.cert", null)
            require((knownPkg == null || knownPkg == restored.packageName) && (knownCert == null || knownCert == restored.fingerprint)) {
                "备份与原发布身份不匹配"
            }
            persist(restored.copy(code = maxOf(restored.code, prefs.getInt("$id.code", 0))))
        }
    }

    private fun file(apk: ExportedApk): File {
        requireEnabled()
        require(UUID.fromString(apk.fileToken).toString() == apk.fileToken && apk.filename.matches(Regex("[a-z0-9-]+-1\\.0\\.[0-9]+\\.apk")))
        return outputs.resolve(apk.fileToken).resolve(apk.filename).also { check(it.isFile) { "安装包已被清理，请重新生成" } }
    }
    override suspend fun save(apk: ExportedApk) = saveFile(file(apk), APK_MIME)
    private fun uri(apk: ExportedApk) = FileProvider.getUriForFile(context, "${context.packageName}.community-posters", file(apk))
    override fun share(apk: ExportedApk) {
        val uri = uri(apk)
        val send = Intent(Intent.ACTION_SEND).setType(APK_MIME).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(apk.filename, uri)
        context.startActivity(Intent.createChooser(send, "分享 APK"))
    }
    override fun install(apk: ExportedApk): String {
        val uri = uri(apk)
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
            try {
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
                return "允许此来源后，请返回并再次点「本机试装」"
            } catch (_: ActivityNotFoundException) {
                // Some Android distributions expose the source confirmation only inside the installer.
            }
        }
        return try {
            context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            "已交给 Android 系统确认安装"
        } catch (_: ActivityNotFoundException) { "系统安装器不可用，可先保存 APK 到文件" }
    }

    private companion object {
        val lock = Mutex()
        const val KEY_ALIAS = "xiaoban.offline.apk.identity.v1"
        const val APK_MIME = "application/vnd.android.package-archive"

        fun renderIcon(bytes: ByteArray, svg: Boolean): ByteArray {
            val side = 192
            val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
            try {
                val canvas = Canvas(bitmap)
                if (svg) {
                    SVG.getFromInputStream(bytes.inputStream()).renderToCanvas(canvas, RectF(0f, 0f, side.toFloat(), side.toFloat()))
                } else {
                    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                    require(options.outWidth > 0 && options.outHeight > 0) { "图标无法解码，请更换图片" }
                    options.inSampleSize = 1
                    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > side * 2) options.inSampleSize *= 2
                    options.inJustDecodeBounds = false
                    val source = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)) { "图标无法解码" }
                    val scale = minOf(side.toFloat() / source.width, side.toFloat() / source.height)
                    val dx = (side - source.width * scale) / 2; val dy = (side - source.height * scale) / 2
                    try { canvas.drawBitmap(source, null, RectF(dx, dy, side - dx, side - dy), Paint(Paint.FILTER_BITMAP_FLAG)) }
                    finally { source.recycle() }
                }
                return ByteArrayOutputStream().use { out -> check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)); out.toByteArray() }
            } finally { bitmap.recycle() }
        }
    }
}
