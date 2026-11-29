package xyz.xiangban.xiaoban.apkexport

import xyz.xiangban.xiaoban.common.community.MobileGame
import xyz.xiangban.xiaoban.common.community.MobileGameFile
import xyz.xiangban.xiaoban.business.communitynative.ApkFinding
import java.net.URI

internal data class OfflineCheck(val blockers: List<ApkFinding>, val warnings: List<ApkFinding>)

/** Static preflight. The separate, permission-free runtime enforces the offline boundary on every request. */
internal object OfflineCompatibility {
    private val tag = Regex("""<(script|link|img|audio|video|source|iframe)\b[^>]*>""", RegexOption.IGNORE_CASE)
    private val source = Regex("""\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))""", RegexOption.IGNORE_CASE)
    private val networkCall = Regex("""(?:\bfetch\s*\(|\.open\s*\(\s*["'](?:GET|POST|PUT|DELETE|PATCH)["']\s*,|\bimport\s*\()\s*["'`]((?:https?:)?//[^"'` ]+|/api/[^"'` ]*)""", RegexOption.IGNORE_CASE)
    private val moduleSource = Regex("""\b(?:import|export)\s+(?:[^;'"()\n]*?\s+from\s*)?["']([^"']+)["']|\bimportScripts\s*\(\s*["']([^"']+)["']""")
    private val fetchFallback = Regex("""^[^;\n]{0,300}\.catch\s*\(""")
    private val styleUrl = Regex("""(?:url\(\s*|@import\s+(?=["']))["']?([^\s)"']+)""", RegexOption.IGNORE_CASE)
    private val hostApi = Regex("""\b(?:xb|xiaoban)\s*\.\s*(quickLaunch|remote|liveWallpapers|exportMbti|community|profile|clipboard|camera|microphone|contacts|files|notify|share|haptics|screen)\b""")
    private val socket = Regex("""\bnew\s+(?:WebSocket|EventSource)\s*\(""")
    private fun font(url: String) = url.contains("fonts.googleapis.com/") || url.contains("fonts.gstatic.com/") ||
        url.substringBefore('?').endsWith(".woff2", true)

    fun check(game: MobileGame, files: List<MobileGameFile>): OfflineCheck {
        val blocked = linkedSetOf<ApkFinding>()
        val warnings = linkedSetOf<ApkFinding>()
        if (game.capabilities.isNotEmpty()) blocked += ApkFinding("调用了独立壳不支持的能力", "作品声明了 ${game.capabilities.joinToString()}。", "移除对应声明，或改用本机能力。", game.capabilities.joinToString())
        val paths = files.mapTo(hashSetOf()) { it.path }
        val root = URI("https://work.xiaoban.invalid/")
        fun resource(file: String, ref: String) {
            if (ref.startsWith("data:", true) || ref.startsWith("blob:", true) || ref.startsWith("#")) return
            val uri = runCatching { root.resolve(file).resolve(ref).normalize() }.getOrNull()
            when {
                uri == null -> warnings += ApkFinding("资源地址需要确认", "$file 中的资源地址需要试装确认。", reference = file)
                uri.scheme != root.scheme || uri.authority != root.authority ->
                    if (font(ref) || ref.substringBefore('?').substringAfterLast('.').lowercase() in setOf("woff", "ttf", "otf"))
                        warnings += ApkFinding("字体依赖外部资源", "$file 引用了外链字体 ${ref.take(100)}，离线时使用后备字体。", reference = ref.take(100))
                    else blocked += ApkFinding("存在外部资源依赖", "$file 引用了外部资源 ${ref.take(100)}。", "将资源放入作品包，并更新引用。", ref.take(100))
                uri.path.removePrefix("/") !in paths -> blocked += ApkFinding("本地资源缺失", "$file 引用的 ${ref.take(100)} 不在作品包中。", "补齐文件或修正资源路径。", ref.take(100))
            }
        }
        for (file in files) {
            val ext = file.path.substringAfterLast('.').lowercase()
            if (ext in setOf("wav", "mp3", "ogg", "m4a") && file.bytes.size > 4 * 1024 * 1024) {
                warnings += ApkFinding("背景音频体积偏大", "${file.path} 较大，建议压缩音频以减小安装包体积。", reference = file.path)
            }
            if (ext !in setOf("html", "js", "mjs", "css")) continue
            val text = file.content
            if (ext == "html") for (match in tag.findAll(text)) {
                val element = match.groupValues[1].lowercase()
                if (element == "iframe") { blocked += ApkFinding("含独立壳不支持的内嵌网页", "${file.path} 使用了 iframe。", "改为作品内页面。", "iframe"); continue }
                val attr = source.find(match.value) ?: continue
                val ref = attr.groupValues.drop(1).first { it.isNotEmpty() }
                resource(file.path, ref)
            }
            if (ext in setOf("html", "mjs", "js")) {
                moduleSource.findAll(text).forEach { match ->
                    val ref = match.groupValues.drop(1).first { it.isNotEmpty() }
                    if (ref.startsWith(".") || ref.startsWith("/") || ref.contains("://")) resource(file.path, ref)
                }
                networkCall.findAll(text).forEach { match ->
                    val ref = match.groupValues[1].take(100)
                    val end = match.range.last + 1
                    if (fetchFallback.containsMatchIn(text.substring(end, minOf(text.length, end + 320))))
                        warnings += ApkFinding("联网请求含失败处理", "${file.path} 请求 $ref 并处理了失败，请试装确认离线结果。", reference = ref)
                    else blocked += ApkFinding("存在强联网依赖", "${file.path} 请求 $ref。", "改用包内数据，或补充离线默认数据。", ref)
                }
                if (socket.containsMatchIn(text)) blocked += ApkFinding("存在强联网依赖", "${file.path} 使用实时网络连接。", "提供离线版本。")
                hostApi.find(text)?.let { blocked += ApkFinding("调用了独立壳不支持的能力", "${file.path} 使用宿主接口 ${it.value}。", "移除这项调用或改用本机能力。", it.value) }
            }
            if (ext == "css") styleUrl.findAll(text).forEach { resource(file.path, it.groupValues[1]) }
        }
        return OfflineCheck(blocked.toList(), warnings.toList())
    }
}
