package xyz.xiangban.xiaoban.common.community

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import kotlin.test.*

class MobileGamesTest {
    private val game = MobileGame("touch-runner", "触控跑酷", "点按跳跃并挑战最高分", category = "action")
    private val svg = "<svg xmlns='http://www.w3.org/2000/svg'/>"
    private val gif = "GIF89a".encodeToByteArray() + byteArrayOf(1, 0, 1, 0, -128, 0, 0)
    private val files = listOf(MobileGameFile("index.html", "<!doctype html><script src='game.js'></script>"), MobileGameFile("game.js", "let score = 0;"),
        MobileGameFile("icon.svg", svg), MobileGameFile("cover.svg", svg))

    @Test
    fun `community actions resolve only the signed in authors local protocol two work`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        store.create(game, files)
        assertEquals(game, store.localCopyOfCommunityWork(game.id, game.kind, "mine", "mine"))
        assertNull(store.localCopyOfCommunityWork(game.id, game.kind, "other", "mine"))
        assertNull(store.localCopyOfCommunityWork(game.id, game.kind, "mine", null))
        assertNull(store.localCopyOfCommunityWork(game.id, game.kind, null, null))
        assertNull(store.localCopyOfCommunityWork(game.id, "app", "mine", "mine"))
        assertNull(store.localCopyOfCommunityWork("missing-work", game.kind, "mine", "mine"))
        workspace.write("games/${game.id}/manifest.json", """{"schemaVersion":2,"runtimeProtocol":1}""")
        assertNull(store.localCopyOfCommunityWork(game.id, game.kind, "mine", "mine"))
    }

    @Test
    fun `import single HTML creates an exportable V2 app with startup handshake`() = runTest {
        val store = MobileGameStore(MemoryMobileWorkspace())
        val prolog = "\uFEFF<!-- local source --><!DOCTYPE html><html lang='zh'><head data-example='a>b'>"
        val body = "<title>计数</title></head><body><button onclick='this.textContent++'>0</button></body></html>"
        val file = ForumUploadFile("计数 & 练习.HTM", "text/html", (prolog + body).encodeToByteArray())
        val imported = store.importHtml(file)
        assertEquals("计数 & 练习", imported.name)
        assertEquals("app", imported.kind)
        assertNotEquals(imported.id, store.importHtml(file).id)
        assertEquals(imported, store.validate(imported.id))

        val exported = store.exportFiles(imported.id).associate { it.path to it.content }
        assertEquals(setOf("manifest.json", "index.html", "icon.svg", "cover.svg"), exported.keys)
        val manifest = Json.parseToJsonElement(exported.getValue("manifest.json")).jsonObject
        assertEquals(3, manifest.getValue("schemaVersion").jsonPrimitive.int)
        assertEquals(2, manifest.getValue("runtimeProtocol").jsonPrimitive.int)
        val page = exported.getValue("index.html")
        assertTrue(page.startsWith("$prolog<script>"))
        assertContains(page, "window.xb?.ready?.()")
        assertTrue(page.endsWith(body))
        assertContains(exported.getValue("cover.svg"), "计数 &amp; 练习")
    }

    @Test
    fun `invalid HTML selections do not create work`() = runTest {
        val store = MobileGameStore(MemoryMobileWorkspace())
        for (file in listOf(
            ForumUploadFile("notes.txt", "text/plain", "<p>Valid text".encodeToByteArray()),
            ForumUploadFile("empty.html", "text/html", "\uFEFF \n".encodeToByteArray()),
            ForumUploadFile("binary.html", "text/html", byteArrayOf(0xFF.toByte())),
            ForumUploadFile("large.html", "text/html", ByteArray(MaxImportedHtmlBytes + 1)),
        )) {
            assertFailsWith<IllegalArgumentException> { store.importHtml(file) }
        }
        assertTrue(store.list().isEmpty())
    }

    @Test
    fun `delete removes only selected work progress and logs`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        store.create(game, files)
        val other = game.copy(id = "other-game")
        store.create(other, files)
        for (id in listOf(game.id, other.id)) {
            workspace.write("saves/$id.json", "{\"level\":2}")
            workspace.write("logs/$id.txt", "runtime")
        }
        workspace.write("drafts/original/index.html", "draft")
        store.delete(game.id)
        assertEquals(listOf(other), store.list())
        assertEquals(listOf("saves/${other.id}.json"), workspace.list("saves").map { it.path })
        assertEquals("runtime", workspace.read("logs/${other.id}.txt"))
        assertEquals("draft", workspace.read("drafts/original/index.html"))
        assertEquals(listOf("logs/${other.id}.txt"), workspace.list("logs").map { it.path })
        for (id in listOf("../other-game", "dusk-glider", "", "games")) {
            assertFails { store.delete(id) }
        }
        assertEquals(other, store.validate(other.id))
        store.delete(other.id)
        assertTrue(store.list().isEmpty())
    }

    @Test
    fun `delete without progress succeeds and failure restores the complete work`() = runTest {
        val memory = MemoryMobileWorkspace()
        var failPath: String? = null
        val workspace = object : MobileWorkspace by memory {
            override suspend fun remove(path: String, recursive: Boolean) {
                if (path == failPath) { failPath = null; error("storage unavailable") }
                memory.remove(path, recursive)
            }
        }
        val store = MobileGameStore(workspace)
        store.create(game, files)
        store.delete(game.id)
        assertTrue(store.list().isEmpty())
        store.create(game, files)
        workspace.write("saves/${game.id}.json", "{\"level\":3}")
        workspace.write("logs/${game.id}.txt", "keep log")
        val before = store.exportFiles(game.id)
        failPath = "logs/${game.id}.txt"
        assertFailsWith<IllegalStateException> { store.delete(game.id) }
        assertEquals(before, store.exportFiles(game.id))
        assertEquals("{\"level\":3}", workspace.read("saves/${game.id}.json"))
        assertEquals("keep log", workspace.read("logs/${game.id}.txt"))
    }

    @Test
    fun `export has a protocol 2 manifest and excludes saves and runtime logs`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        store.create(game, files)
        workspace.write("saves/${game.id}.json", "{\"level\":2}")
        workspace.write("logs/${game.id}.txt", "runtime")
        val exported = store.exportFiles(game.id)
        val manifest = Json.parseToJsonElement(exported.first().content).jsonObject
        assertEquals("manifest.json", exported.first().path)
        assertEquals(3, manifest.getValue("schemaVersion").jsonPrimitive.int)
        assertEquals(2, manifest.getValue("runtimeProtocol").jsonPrimitive.int)
        assertEquals("game", manifest.getValue("kind").jsonPrimitive.content)
        assertEquals(game.id, manifest.getValue("id").jsonPrimitive.content)
        assertEquals("action", manifest.getValue("category").jsonPrimitive.content)
        assertEquals("icon.svg", manifest.getValue("icon").jsonPrimitive.content)
        assertEquals(listOf("touch", "mouse", "keyboard"), manifest.getValue("input").jsonArray.map { it.jsonPrimitive.content })
        assertEquals(setOf("manifest.json", "index.html", "game.js", "icon.svg", "cover.svg"), exported.map { it.path }.toSet())
        assertEquals(game, store.validate(game.id))
        assertEquals(listOf(game), store.list())
    }

    @Test
    fun `validation covers identifiers metadata paths and text limits`() {
        for (id in listOf("a", "A-game", "-game", "game-", "a_game", "pro-cube", "jade-gomoku", "mbti")) {
            assertFailsWith<IllegalArgumentException>(id) { MobileGameFormat.metadata(game.copy(id = id)) }
        }
        for (path in listOf("../index.html", "/index.html", "a\\game.js", "a:b.js", "a/.hidden.js", "a/b/c/d/e/f/g.js", "assets/a.png", "a.exe", "__MACOSX/game.js", "manifest.json/game.js")) {
            assertFailsWith<IllegalArgumentException>(path) { MobileGameFormat.files(files + MobileGameFile(path, "x")) }
        }
        MobileGameFormat.files(files + MobileGameFile("lib/util.mjs", "export {}"))
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + MobileGameFile("GAME.JS", "x")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + MobileGameFile("manifest.json", "{}")) }
        for (name in MobileGameFormat.required) {
            assertFailsWith<IllegalArgumentException>(name) { MobileGameFormat.files(files.filterNot { it.path == name }) }
        }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + MobileGameFile("big.js", "a".repeat(MobileGameFormat.FILE_BYTES + 1))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + (1..MobileGameFormat.FILES).map { MobileGameFile("file$it.js", "x") }) }
        val fullTextFile = ByteArray(MobileGameFormat.FILE_BYTES) { 'a'.code.toByte() }
        val fullPack = (1..MobileGameFormat.TOTAL_BYTES / MobileGameFormat.FILE_BYTES).map { MobileGameFile("file$it.js", fullTextFile) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + fullPack) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + listOf(MobileGameFile("folder.js", "x"), MobileGameFile("folder.js/child.js", "x"))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.files(files + listOf(MobileGameFile("Art/sprite.gif", gif), MobileGameFile("art/notes.txt", "x"))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(name = "字".repeat(25))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(description = "字".repeat(81))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(name = "\u0085")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(orientation = "diagonal")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(category = "tool")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(kind = "app", category = "action")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(kind = "effect")) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(input = listOf("mouse"))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(input = listOf("touch", "gamepad"))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(capabilities = listOf("pointer"))) }
        assertFailsWith<IllegalArgumentException> { MobileGameFormat.metadata(game.copy(version = "1.0 beta")) }
        assertEquals("tool", MobileGameFormat.metadata(game.copy(kind = "app", category = "tool", capabilities = listOf("camera"))).category)
        assertEquals("😀".repeat(24), MobileGameFormat.metadata(game.copy(name = "😀".repeat(24))).name)
    }

    @Test
    fun `draft installation requires exactly one source and generates its own manifest`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        files.forEach { workspace.write("drafts/runner/${it.path}", it.content) }
        val create = mobileGameTools(store).first { it.name == "app_create" }
        val base = buildJsonObject { put("id", game.id); put("name", game.name); put("description", game.description); put("source_dir", "drafts/runner"); put("category", "action") }
        assertFalse(create.run(JsonObject(base - "source_dir")).ok)
        assertFalse(create.run(JsonObject(base + ("files" to JsonArray(emptyList())))).ok)
        assertFalse(create.run(JsonObject(base + ("source_dir" to JsonPrimitive("../outside")))).ok)
        assertTrue(create.run(base).ok)
        assertEquals(files.toSet(), store.exportFiles(game.id).filterNot { it.path == "manifest.json" }.toSet())
        assertFalse(create.run(base).ok)
        assertTrue(create.run(JsonObject(base + ("overwrite" to JsonPrimitive(true)))).ok)
        val tool = JsonObject(base + mapOf("overwrite" to JsonPrimitive(true), "kind" to JsonPrimitive("app"), "category" to JsonPrimitive("tool")))
        assertTrue(create.run(tool).ok)
        assertEquals("app", store.validate(game.id).kind)
        assertFalse(create.run(JsonObject(tool + ("category" to JsonPrimitive("puzzle")))).ok)
        workspace.write("drafts/runner/manifest.json", "{}")
        assertFalse(create.run(JsonObject(base + ("overwrite" to JsonPrimitive(true)))).ok)
    }

    @Test
    fun `invalid replacement and write failure preserve original game`() = runTest {
        val memory = MemoryMobileWorkspace()
        var failPath: String? = null
        val workspace = object : MobileWorkspace by memory {
            override suspend fun write(path: String, content: String) {
                if (path == failPath) { failPath = null; error("disk full") }
                memory.write(path, content)
            }
        }
        val store = MobileGameStore(workspace)
        store.create(game, files + MobileGameFile("assets/sprite.gif", gif))
        val before = store.exportFiles(game.id)
        assertFailsWith<IllegalArgumentException> { store.create(game.copy(name = "新版"), listOf(MobileGameFile("other.js", "x")), overwrite = true) }
        assertEquals(before, store.exportFiles(game.id))
        failPath = "games/${game.id}/manifest.json"
        assertFailsWith<IllegalStateException> { store.create(game.copy(name = "新版"), files.map { MobileGameFile(it.path, it.content + "updated") }, overwrite = true) }
        assertEquals(before, store.exportFiles(game.id))
    }

    @Test
    fun `library and selected artwork survive small program installation and export`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        val directory = "drafts/clock"
        val three = "var THREE = { REVISION: '128' };".encodeToByteArray()
        val tools = mobileGameAssetTools(workspace, { three }) { image, maxBytes ->
            assertTrue(image)
            assertEquals(MobileWorkspaceLimits.ASSET_BYTES.toLong(), maxBytes)
            ForumUploadFile("art.gif", "image/gif", gif)
        }.associateBy { it.name }
        val library = buildJsonObject { put("source_dir", directory); put("library", "three") }
        val artwork = buildJsonObject { put("source_dir", directory); put("path", "assets/art.gif") }
        assertTrue(tools.getValue("lib_add").run(library).ok)
        assertTrue(tools.getValue("lib_add").run(library).ok)
        assertTrue(tools.getValue("asset_import").run(artwork).ok)
        workspace.write("$directory/index.html", "<script src='lib/three.min.js'></script>")
        workspace.write("$directory/icon.svg", svg)
        val result = mobileGameTools(store).single { it.name == "app_create" }.run(buildJsonObject {
            put("source_dir", directory)
            put("id", "my-clock")
            put("name", "专注时钟")
            put("description", "设置专注时间")
            put("kind", "app")
            put("cover", "assets/art.gif")
        })
        assertTrue(result.ok, result.output)
        val work = store.validate("my-clock")
        assertEquals("app", work.kind)
        assertEquals("tool", work.category)
        assertEquals("assets/art.gif", work.cover)
        assertContentEquals(gif, store.readFileBytes(work.id, work.cover))
        val exported = store.exportFiles(work.id).associateBy { it.path }
        assertContentEquals(three, exported.getValue("lib/three.min.js").bytes)
        assertContentEquals(gif, exported.getValue(work.cover).bytes)
        assertEquals(work, readMobileGameManifest(exported.getValue("manifest.json").content))
        val copyFile = mobileWorkspaceTools(workspace).single { it.name == "copy_file" }
        val nextDraftCover = "drafts/clock-revision/${work.cover}"
        assertTrue(copyFile.run(buildJsonObject {
            put("source", "games/${work.id}/${work.cover}")
            put("path", nextDraftCover)
        }).ok)
        assertContentEquals(gif, workspace.readBytes(nextDraftCover))
    }

    @Test
    fun `asset picker validates target before opening and never overwrites another file`() = runTest {
        val workspace = MemoryMobileWorkspace()
        var selections = 0
        var selected: ForumUploadFile? = null
        val importer = mobileGameAssetTools(workspace, null) { _, _ -> selections++; selected }.single()
        fun args(directory: String = "drafts/runner", path: String = "assets/sprite.gif") =
            buildJsonObject { put("source_dir", directory); put("path", path) }
        assertFalse(importer.run(args(directory = "games/runner")).ok)
        assertFalse(importer.run(args(path = "../sprite.gif")).ok)
        assertFalse(importer.run(args(path = "assets/script.js")).ok)
        assertEquals(0, selections)
        val cancelled = importer.run(args())
        assertTrue(Json.parseToJsonElement(cancelled.output).jsonObject.getValue("cancelled").jsonPrimitive.boolean)
        assertTrue(workspace.list().isEmpty())
        selected = ForumUploadFile("fake.gif", "image/gif", "not a GIF".encodeToByteArray())
        assertFalse(importer.run(args()).ok)
        assertTrue(workspace.list().isEmpty())
        selected = ForumUploadFile("sprite.gif", "image/gif", gif)
        assertTrue(importer.run(args()).ok)
        assertTrue(importer.run(args()).ok)
        selected = ForumUploadFile("other.gif", "image/gif", gif + byteArrayOf(0))
        assertFalse(importer.run(args()).ok)
        assertContentEquals(gif, workspace.readBytes("drafts/runner/assets/sprite.gif"))
    }

    @Test
    fun `tampered manifests and unsupported assets cannot be exported`() = runTest {
        val workspace = MemoryMobileWorkspace()
        val store = MobileGameStore(workspace)
        store.create(game, files)
        workspace.write("games/${game.id}/assets/hero.png", "fake binary")
        assertFailsWith<IllegalArgumentException> { store.exportFiles(game.id) }
        workspace.remove("games/${game.id}/assets", true)
        val original = workspace.read("games/${game.id}/manifest.json")
        val objectManifest = Json.parseToJsonElement(original).jsonObject
        fun withField(key: String, value: JsonElement) = JsonObject(objectManifest + (key to value)).toString()
        val wrongTypes = listOf("kind", "id", "name", "description", "category", "orientation").map { withField(it, JsonPrimitive(false)) } +
            listOf(withField("input", JsonPrimitive("touch")), withField("capabilities", JsonPrimitive("pointer")), withField("capabilities", buildJsonArray { add(JsonPrimitive(1)) }), "[]")
        for (corrupt in listOf(original.replace("\"schemaVersion\":3", "\"schemaVersion\":2"), original.replace("\"runtimeProtocol\":2", "\"runtimeProtocol\":1"), original.replace("\"schemaVersion\":3", "\"schemaVersion\":\"3\""), original.replace("\"${game.id}\"", "\"other-game\""), original.replace("\"icon\":\"icon.svg\"", "\"icon\":\"../icon.svg\""), original.replace("\"orientation\":\"portrait\"", "\"orientation\":false")) + wrongTypes) {
            workspace.write("games/${game.id}/manifest.json", corrupt)
            assertFailsWith<IllegalArgumentException> { store.validate(game.id) }
            assertEquals(emptyList(), store.list())
            assertEquals(1, store.scan().errors.size)
            assertTrue(store.scan().errors.single().startsWith("games/${game.id}"))
        }
    }
}
