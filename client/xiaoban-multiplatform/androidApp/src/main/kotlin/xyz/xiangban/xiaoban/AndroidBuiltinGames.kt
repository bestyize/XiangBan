package xyz.xiangban.xiaoban

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

internal object AndroidBuiltinGames {
    internal data class Game(val id: String, val kind: String, val url: String, val sha256: String, val bytes: Long, val sourceSha256: String)
    private val locks = ConcurrentHashMap<String, Mutex>()
    private val archiveHash = Regex("[a-f0-9]{64}")

    private suspend fun validCache(root: File, game: Game): Boolean {
        var safe = true
        val files = root.walkTopDown().onEnter { dir ->
            if (Files.isSymbolicLink(dir.toPath())) { safe = false; false } else true
        }.filter { it.isFile && it != root.resolve(".complete") }.sortedBy { it.relativeTo(root).invariantSeparatorsPath }.toList()
        if (!safe || files.size > 3_000) return false
        val tree = MessageDigest.getInstance("SHA-256")
        var total = 0L
        for (file in files) {
            if (Files.isSymbolicLink(file.toPath()) || file.length() > 50L * 1024 * 1024) return false
            total += file.length()
            if (total > 100L * 1024 * 1024) return false
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val count = input.read(buffer)
                    if (count == -1) break
                    digest.update(buffer, 0, count)
                }
            }
            tree.update(file.relativeTo(root).invariantSeparatorsPath.toByteArray(Charsets.UTF_8))
            tree.update(0.toByte())
            tree.update(digest.digest())
        }
        return tree.digest().joinToString("") { "%02x".format(it) } == game.sourceSha256
    }

    suspend fun ensure(context: Context, id: String, allowFallback: Boolean = true): File {
        require(id in AndroidBuiltinDistribution.ids) { "没有找到内置作品" }
        val root = context.filesDir.resolve("builtin-games")
        val bundled by lazy {
            context.assets.open("builtin-games/distribution.json").use { AndroidBuiltinDistribution.bundled(it.readBytes(), id) }
        }
        return ensureIn(root, id, { bundled }, allowFallback) { path ->
            RuntimeV2Package.loadBuiltin(path, id, context.assets)
        }
    }

    private suspend fun verified(root: File, game: Game, load: (File) -> RuntimeV2Package): File? {
        val dir = root.resolve("${game.id}-${game.sha256}")
        return try {
            dir.takeIf {
                it.isDirectory && it.resolve(".complete").readText() == game.sha256 && validCache(it, game) &&
                    load(it).manifest.let { manifest -> manifest.id == game.id && manifest.kind == game.kind }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }

    internal suspend fun ensureIn(
        root: File, id: String, bundled: () -> Game, allowFallback: Boolean = true,
        download: suspend (String, Long, File) -> Unit = AndroidRuntimeV2Community::download,
        load: (File) -> RuntimeV2Package,
    ): File = withContext(Dispatchers.IO) {
        locks.computeIfAbsent(id) { Mutex() }.withLock {
            check(root.isDirectory || root.mkdirs() || root.isDirectory) { "无法创建游戏缓存" }
            RandomAccessFile(root.resolve("$id.lock"), "rw").channel.use { channel ->
                channel.lock().use {
                    val game = AndroidBuiltinDistribution.selected(root, id, bundled)
                    val target = try {
                        verified(root, game, load) ?: install(root, game, download, load)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        if (!allowFallback) throw e
                        val active = AndroidBuiltinDistribution.installed(root, id) ?: bundled()
                        return@withLock verified(root, active, load) ?: throw e
                    }
                    AndroidBuiltinDistribution.markInstalled(root, game)
                    root.listFiles().orEmpty().filter { it != target && it.isDirectory &&
                        it.name.startsWith("$id-") && archiveHash.matches(it.name.removePrefix("$id-")) }
                        .forEach { it.deleteRecursively() }
                    target
                }
            }
        }
    }

    private suspend fun install(root: File, game: Game, download: suspend (String, Long, File) -> Unit, load: (File) -> RuntimeV2Package): File {
        val target = root.resolve("${game.id}-${game.sha256}")
        val partial = root.resolve("${target.name}.part")
        download(game.url, game.bytes, partial)
        if (partial.length() != game.bytes || AndroidRuntimeV2Community.sha256(partial) != game.sha256) {
            partial.delete()
            error("游戏资源校验失败，请重试")
        }
        val staging = Files.createTempDirectory(root.toPath(), "unpack-${game.id}-").toFile()
        try {
            val manifest = RuntimeV2Archive.extract(partial, staging, game.kind)
            require(manifest.id == game.id) { "游戏包标识不匹配" }
            require(validCache(staging, game)) { "游戏解包校验失败" }
            load(staging)
            staging.resolve(".complete").writeText(game.sha256)
            currentCoroutineContext().ensureActive()
            if (target.exists()) check(target.deleteRecursively()) { "无法更新游戏缓存" }
            check(staging.renameTo(target)) { "无法保存游戏缓存" }
            return target
        } finally {
            staging.deleteRecursively()
            partial.delete()
        }
    }
}
