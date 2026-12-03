package xyz.xiangban.xiaoban

import io.ktor.client.HttpClient
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.header
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.utils.io.readRemaining
import kotlinx.coroutines.CancellationException
import kotlinx.io.readByteArray
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import xyz.xiangban.xiaoban.common.community.BuiltinMobileGames
import java.io.File
import java.io.RandomAccessFile

internal object AndroidBuiltinDistribution {
    const val URL = "https://res.xiangban.xyz/builtin-games/distribution.json"
    const val MAX_BYTES = 64 * 1024
    val ids = BuiltinMobileGames.ids.filterNot(BuiltinMobileGames::isBundledAsset)
    private val hash = Regex("[a-f0-9]{64}")
    private val url = Regex("https://res\\.xiangban\\.xyz/files/[a-f0-9]{32}\\.zip")

    private fun JsonObject.string(key: String) = getValue(key).jsonPrimitive.let {
        require(it.isString)
        it.content
    }

    private fun JsonObject.integer(key: String) = getValue(key).jsonPrimitive.let {
        require(!it.isString)
        val number = it.content.toLong()
        require(number.toString() == it.content)
        number
    }

    private fun game(item: JsonObject): AndroidBuiltinGames.Game {
        val game = AndroidBuiltinGames.Game(item.string("id"), item.string("kind"), item.string("url"),
            item.string("sha256"), item.integer("bytes"), item.string("sourceSha256"))
        require(game.id in ids && game.kind in setOf("game", "app") && url.matches(game.url) &&
            hash.matches(game.sha256) && hash.matches(game.sourceSha256) && game.bytes in 1..RuntimeV2Archive.MAX_ZIP_BYTES)
        return game
    }

    private fun parse(bytes: ByteArray): Map<String, AndroidBuiltinGames.Game> {
        require(bytes.size <= MAX_BYTES)
        val json = Json.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)).jsonObject
        require(json.integer("version") == 1L)
        val games = mutableMapOf<String, AndroidBuiltinGames.Game>()
        for (value in json.getValue("games").jsonArray) {
            val item = value.jsonObject
            val id = item.string("id")
            if (id in ids) require(games.put(id, game(item)) == null)
        }
        require(games.size == ids.size)
        return games
    }

    // Serialize file locks in this JVM as well as between the app and the runner process.
    @Synchronized private fun <T> locked(root: File, block: () -> T): T {
        check(root.isDirectory || root.mkdirs() || root.isDirectory)
        return RandomAccessFile(root.resolve("distribution.lock"), "rw").channel.use { channel ->
            channel.lock().use { block() }
        }
    }

    private fun atomicWrite(file: File, bytes: ByteArray) {
        val temp = File.createTempFile(file.name, ".tmp", file.parentFile)
        try {
            temp.writeBytes(bytes)
            check(temp.renameTo(file)) { "无法保存游戏配置" }
        } finally {
            temp.delete()
        }
    }

    internal suspend fun fetch(client: HttpClient): ByteArray =
        client.prepareGet(URL) { header("Cache-Control", "no-cache") }.execute { response ->
            require(response.status.value == 200)
            response.bodyAsChannel().readRemaining(MAX_BYTES + 1L).readByteArray().also { require(it.size <= MAX_BYTES) }
        }

    suspend fun refresh(root: File, fetchBytes: suspend () -> ByteArray = {
        HttpClient {
            followRedirects = false
            install(HttpTimeout) { requestTimeoutMillis = 5_000 }
        }.use { fetch(it) }
    }): Boolean = try {
        val bytes = fetchBytes()
        parse(bytes)
        locked(root) { atomicWrite(root.resolve("distribution.json"), bytes) }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    fun bundled(bytes: ByteArray, id: String) = parse(bytes).getValue(id)

    fun selected(root: File, id: String, bundled: () -> AndroidBuiltinGames.Game): AndroidBuiltinGames.Game =
        runCatching {
            locked(root) {
                val file = root.resolve("distribution.json")
                require(file.length() in 1..MAX_BYTES.toLong())
                parse(file.readBytes()).getValue(id)
            }
        }.getOrElse { bundled() }

    // Installed metadata changes only after ZIP, extracted tree and manifest all pass.
    fun installed(root: File, id: String): AndroidBuiltinGames.Game? = runCatching {
        val file = root.resolve("$id.json")
        require(file.length() in 1..MAX_BYTES.toLong())
        game(Json.parseToJsonElement(file.readText()).jsonObject).also { require(it.id == id) }
    }.getOrNull()

    fun markInstalled(root: File, game: AndroidBuiltinGames.Game) {
        if (installed(root, game.id) == game) return
        val json = buildJsonObject {
            put("id", game.id)
            put("kind", game.kind)
            put("url", game.url)
            put("sha256", game.sha256)
            put("bytes", game.bytes)
            put("sourceSha256", game.sourceSha256)
        }
        atomicWrite(root.resolve("${game.id}.json"), json.toString().encodeToByteArray())
    }
}
