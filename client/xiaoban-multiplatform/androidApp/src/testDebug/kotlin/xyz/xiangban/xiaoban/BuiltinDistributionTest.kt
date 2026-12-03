package xyz.xiangban.xiaoban

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import xyz.xiangban.xiaoban.common.community.BuiltinMobileGames
import xyz.xiangban.xiaoban.common.community.MobileGameFile

class BuiltinDistributionTest {
    @get:Rule val temporary = TemporaryFolder()

    private val id = "merge-2048"
    private val source = File("../../../assets/game-packs/distribution.json").readBytes()
    private val bundled get() = AndroidBuiltinDistribution.bundled(source, id)

    private fun distribution(changes: Map<String, JsonElement>, future: Boolean = false): ByteArray {
        val json = Json.parseToJsonElement(source.decodeToString()).jsonObject
        val games = json.getValue("games").jsonArray.map { value ->
            if (value.jsonObject.getValue("id").jsonPrimitive.content == id) JsonObject(value.jsonObject + changes) else value
        }.toMutableList()
        if (future) games += buildJsonObject { put("id", "future-game"); put("kind", "future-format") }
        return JsonObject(json + ("games" to JsonArray(games))).toString().encodeToByteArray()
    }

    @Test fun invalidRefreshPreservesLastGoodDistributionAcrossOfflineStarts() = runBlocking {
        val root = temporary.newFolder()
        fun selected() = AndroidBuiltinDistribution.selected(root, id) { bundled }
        suspend fun offline() = AndroidBuiltinDistribution.refresh(root) { throw IOException("offline") }
        assertFalse(offline())
        assertEquals(bundled, selected())
        val updated = "a".repeat(64)
        val good = distribution(mapOf("sha256" to JsonPrimitive(updated)), future = true)
        assertTrue(AndroidBuiltinDistribution.refresh(root) { good })
        val invalid = listOf(
            "url" to JsonPrimitive(bundled.url.replace("res.xiangban.xyz", "example.com")),
            "url" to JsonPrimitive(bundled.url + "?v=1"), "sha256" to JsonPrimitive("A".repeat(64)),
            "sourceSha256" to JsonPrimitive("abc"), "bytes" to JsonPrimitive(RuntimeV2Archive.MAX_ZIP_BYTES + 1),
            "bytes" to JsonPrimitive(0), "bytes" to JsonPrimitive("100"), "kind" to JsonPrimitive("tool"),
            "id" to JsonPrimitive("missing"), "id" to JsonPrimitive("egg-timer"),
        )
        for ((key, value) in invalid) {
            assertFalse(key, AndroidBuiltinDistribution.refresh(root) { distribution(mapOf(key to value)) })
        }
        val unsupported = JsonObject(Json.parseToJsonElement(good.decodeToString()).jsonObject + ("version" to JsonPrimitive(2)))
        assertFalse(AndroidBuiltinDistribution.refresh(root) { unsupported.toString().encodeToByteArray() })
        assertFalse(AndroidBuiltinDistribution.refresh(root) { good + ByteArray(AndroidBuiltinDistribution.MAX_BYTES) })
        assertFalse(offline())
        assertTrue(good.contentEquals(root.resolve("distribution.json").readBytes()))
        assertEquals(updated, selected().sha256)
        root.resolve("distribution.json").writeText("corrupt")
        assertEquals(bundled, selected())
    }

    @Test fun fetchRequiresSuccessAndCapsStreamWithoutContentLength() = runBlocking {
        for ((status, body) in listOf(HttpStatusCode.OK to ByteArray(AndroidBuiltinDistribution.MAX_BYTES + 1),
            HttpStatusCode.Found to source, HttpStatusCode.OK to source)) {
            val client = HttpClient(MockEngine { request ->
                assertEquals(AndroidBuiltinDistribution.URL, request.url.toString())
                assertEquals("no-cache", request.headers["Cache-Control"])
                respond(body, status)
            }) { followRedirects = false }
            client.use {
                val result = runCatching { AndroidBuiltinDistribution.fetch(it) }
                assertEquals(status == HttpStatusCode.OK && body === source, result.isSuccess)
            }
        }
    }

    private fun release(text: String): Pair<ByteArray, ByteArray> {
        val files = listOf(
            MobileGameFile("cover.svg", "<svg/>".encodeToByteArray()),
            MobileGameFile("icon.svg", "<svg/>".encodeToByteArray()),
            MobileGameFile("index.html", "<head></head><script></script>$text".encodeToByteArray()),
            MobileGameFile("manifest.json", """{"schemaVersion":3,"runtimeProtocol":2,"id":"merge-2048","name":"2048","description":"Puzzle","version":"1","kind":"game","category":"puzzle","entry":"index.html","icon":"icon.svg","cover":"cover.svg","input":["touch"]}""".encodeToByteArray()),
        )
        fun digest() = MessageDigest.getInstance("SHA-256")
        fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
        val tree = digest()
        for (file in files) {
            tree.update(file.path.encodeToByteArray())
            tree.update(0.toByte())
            tree.update(digest().digest(file.bytes))
        }
        val zip = RuntimeV2Archive.encode(files)
        return distribution(mapOf("sha256" to JsonPrimitive(digest().digest(zip).hex()),
            "bytes" to JsonPrimitive(zip.size), "sourceSha256" to JsonPrimitive(tree.digest().hex()))) to zip
    }

    @Test fun failedZipKeepsVerifiedInstallAndSuccessfulRetrySwitchesOnlyThatGame() = runBlocking {
        val root = temporary.newFolder()
        val (first, oldZip) = release("old")
        val (second, newZip) = release("new")
        val oldGame = AndroidBuiltinDistribution.bundled(first, id)
        var available: ByteArray? = oldZip
        suspend fun ensure(allowFallback: Boolean = true) = AndroidBuiltinGames.ensureIn(root, id, { oldGame }, allowFallback,
            download = { _, _, file -> file.writeBytes(available ?: throw IOException("offline")) },
            load = { dir -> RuntimeV2Package.loadBuiltin(dir, id) { error("unexpected runtime asset") } })
        val old = ensure()
        root.resolve("$id.json").delete() // Cache made before the first remote-capable client.
        assertTrue(AndroidBuiltinDistribution.refresh(root) { second })
        available = null
        assertTrue(runCatching { ensure(false) }.isFailure)
        assertEquals(old, ensure())
        val original = old.resolve("index.html").readText()
        old.resolve("index.html").appendText("corrupt")
        assertTrue(runCatching { ensure() }.isFailure)
        old.resolve("index.html").writeText(original)
        val otherGame = root.resolve("$id-future-" + "a".repeat(64))
        assertTrue(otherGame.mkdir())
        available = newZip
        val wrongTree = second.decodeToString().replace(AndroidBuiltinDistribution.bundled(second, id).sourceSha256, "b".repeat(64))
        assertTrue(AndroidBuiltinDistribution.refresh(root) { wrongTree.encodeToByteArray() })
        assertTrue(runCatching { ensure(false) }.isFailure)
        assertEquals(old, ensure())
        assertTrue(AndroidBuiltinDistribution.refresh(root) { second })
        val new = ensure(false)
        assertEquals("$id-${AndroidBuiltinDistribution.bundled(second, id).sha256}", new.name)
        assertTrue(new.resolve("index.html").readText().endsWith("new"))
        assertFalse(old.exists())
        assertTrue(otherGame.isDirectory)
        // The active descriptor now refers to a remote release, independent of the APK.
        assertTrue(AndroidBuiltinDistribution.refresh(root) { first })
        available = null
        assertEquals(new, ensure())
    }

    @Test fun officialBundlesDownloadVerifyExtractAndOpenOffline() = runBlocking {
        val manifestPath = System.getenv("XIAOBAN_BUILTIN_DISTRIBUTION") ?: return@runBlocking
        val games = Json.parseToJsonElement(File(manifestPath).readText()).jsonObject.getValue("games").jsonArray
        val repo = requireNotNull(File(manifestPath).absoluteFile.parentFile?.parentFile?.parentFile)
        val runtime = repo.resolve("client/xiaoban-multiplatform/androidApp/src/main/builtin-runtime-v2")
        val cache = temporary.newFolder("builtin-cache")
        val expectedIds = BuiltinMobileGames.ids.filterNot(BuiltinMobileGames::isBundledAsset)
        assertEquals(expectedIds.size, games.size)
        assertEquals(expectedIds.toSet(), games.map { it.jsonObject.getValue("id").jsonPrimitive.content }.toSet())
        for (value in games) {
            val entry = value.jsonObject
            fun text(key: String) = entry.getValue(key).jsonPrimitive.content
            val id = text("id")
            val game = AndroidBuiltinGames.Game(id, text("kind"), text("url"), text("sha256"), text("bytes").toLong(), text("sourceSha256"))
            fun load(root: File) = RuntimeV2Package.loadBuiltin(root, id) { path -> runtime.resolve(path.substringAfterLast('/')).inputStream() }
            val destination = AndroidBuiltinGames.ensureIn(cache, id, { game }, load = ::load)
            val pack = load(destination)
            assertEquals(id, pack.manifest.id)
            val html = pack.open(pack.manifest.entry)!!.bufferedReader().use { it.readText() }
            assertTrue(html.indexOf("./builtin-runtime.js") < html.indexOf("<script", html.indexOf("./builtin-runtime.js") + 1))
            assertTrue(html.contains("./builtin-runtime.css"))
            assertTrue(pack.open(pack.manifest.icon)!!.use { it.read() } >= 0)
            if (id == "egg-timer") {
                assertEquals("model/gltf-binary", pack.mimeType("models/chicken-egg.glb"))
                assertTrue(pack.open("models/chicken-egg.glb")!!.use { it.read() } >= 0)
            }
            assertEquals(destination, AndroidBuiltinGames.ensureIn(cache, id, { game }, download = { _, _, _ -> error("offline") }, load = ::load))
            if (id == "merge-2048") {
                destination.resolve(pack.manifest.entry).appendText("<!-- corrupted -->")
                val repaired = AndroidBuiltinGames.ensureIn(cache, id, { game }, load = ::load)
                assertTrue(!repaired.resolve(pack.manifest.entry).readText().contains("<!-- corrupted -->"))
            }
        }
    }
}
