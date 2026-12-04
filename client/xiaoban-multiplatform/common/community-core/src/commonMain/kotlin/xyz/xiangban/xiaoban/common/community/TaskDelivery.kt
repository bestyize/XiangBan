package xyz.xiangban.xiaoban.common.community

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/** Extra evidence only the local mobile turn can supply. Remote desktop cards keep
 * the original conservative classification instead of inferring their delivery. */
data class MobileTaskDelivery(
    val request: String,
    val records: List<ChatRecord> = emptyList(),
    val validatedWorkId: String? = null,
)

private fun String.objectOrNull() =
    runCatching { CommunityJson.parseToJsonElement(this) as? JsonObject }.getOrNull()

private fun JsonObject?.field(key: String) = (this?.get(key) as? JsonPrimitive)?.contentOrNull
private fun JsonObject?.bool(key: String) = (this?.get(key) as? JsonPrimitive)?.booleanOrNull == true

private fun verifiedPath(raw: String?): String? =
    raw?.takeIf { it.isNotBlank() }?.let { runCatching { MobileWorkspaceLimits.path(it) }.getOrNull() }

private val webAddress = Regex("""https?://[^\s`"'<>，。；、）】]+""", RegexOption.IGNORE_CASE)
private val filename = Regex(
    """[a-zA-Z0-9_./-]+\.(?:txt|md|mdx|json|jsonl|ya?ml|xml|csv|tsv|html?|css|jsx?|tsx?|py|rs|kt|kts|toml|sh|pdf|docx?|xlsx?|pptx?|zip|apk|svg|png|jpe?g|webp|wav|mp3|glb)(?![a-zA-Z0-9_])""",
    RegexOption.IGNORE_CASE,
)

private fun requestedPaths(request: String): Set<String> {
    val text = webAddress.replace(request, " ")
    // Backticks preserve spaces in explicit file names without changing plain-text extraction.
    val quoted = Regex("""[`](.*?)[`]""").findAll(text).map { it.groupValues[1].trim() }
        .filter { name -> filename.find(name)?.range?.last == name.lastIndex }
        .toList()
    val unquoted = Regex("""[`][^`]*[`]""").replace(text, " ")
    return (quoted.asSequence() + filename.findAll(unquoted).map { it.value }).toSet()
}

/** Read the host's write/edit acknowledgements, not the model's final message or
 * arbitrary shell output. A later deletion invalidates the affected paths. */
private fun savedPaths(calls: List<ToolCallInfo>): Set<String> {
    val paths = mutableSetOf<String>()
    for (call in calls) {
        if (call.status != ToolStatus.Done) continue
        if (call.name in setOf("shell", "bash", "process_start", "process_stop")) paths.clear()
        if (call.name !in setOf("write_file", "edit_file", "copy_file", "delete_file")) continue
        val args = call.arguments.objectOrNull()
        val receipt = call.output.objectOrNull()
        val path = verifiedPath(receipt.field("path")) ?: continue
        if (path != verifiedPath(args.field("path"))) continue
        when (call.name) {
            "write_file" -> if (receipt.bool("saved")) paths += path
            "edit_file" -> if (((receipt?.get("replacements") as? JsonPrimitive)?.intOrNull ?: 0) > 0) paths += path
            "copy_file" -> if (receipt.bool("copied")) paths += path
            "delete_file" -> if (receipt.bool("deleted")) paths.removeAll { it == path || it.startsWith("$path/") }
        }
    }
    return paths
}

private fun ToolCallInfo.discoveryTarget(): String? = when (name) {
    "list_dir" -> arguments.objectOrNull()?.let { args ->
        args.field("path")?.trim()?.ifEmpty { "." } ?: "."
    }
    "web_search" -> arguments.objectOrNull().field("query")
    "web_fetch" -> arguments.objectOrNull().field("url")
    else -> null
}?.trim()?.takeIf { it.isNotEmpty() }

private fun ToolCallInfo.hasDiscoveryResult(): Boolean {
    if (status != ToolStatus.Done) return false
    val lines = output.lineSequence().map(String::trim).filter(String::isNotEmpty).toList()
    return when (name) {
        "list_dir" -> runCatching {
            (CommunityJson.parseToJsonElement(output) as? JsonArray)?.any {
                (it as? JsonObject).field("path")?.isNotBlank() == true
            } == true
        }.getOrDefault(false)
        "web_search" -> lines.size >= 2 && lines.any(webAddress::matches)
        "web_fetch" -> lines.size >= 3 && webAddress.matches(lines[1])
        else -> false
    }
}

private val denial = Regex(
    """拒绝|未授权|未经授权|无权|权限不足|不允许|403|401|denied|deny|unauthori[sz]ed|forbidden|disallowed|not allowed|permission|rejected""",
    RegexOption.IGNORE_CASE,
)

internal fun MobileTaskDelivery.coversOptionalFailures(calls: List<ToolCallInfo>, failures: List<ToolCallInfo>): Boolean {
    if (request.isBlank() || failures.isEmpty() || records.any { it.kind == "approval" && (it.result == null || denial.containsMatchIn(it.result)) }) return false
    val saved = savedPaths(calls)
    val required = requestedPaths(request)
    if (required.any { name -> saved.none { path -> path == name || ('/' !in name && path.substringAfterLast('/') == name) } }) return false
    val creation = validatedWorkId?.let { id ->
        calls.any { call -> call.name == "app_validate" && call.status == ToolStatus.Done &&
            call.arguments.objectOrNull().field("id") == id && call.output.objectOrNull().field("id") == id }
    } == true
    if (saved.isEmpty() && !creation) return false

    return failures.all { failed ->
        val target = failed.discoveryTarget() ?: return@all false
        // An explicitly requested source stays required, even when similar material was found elsewhere.
        if (target == "." || request.contains(target.trimEnd('/'), ignoreCase = true) || denial.containsMatchIn(failed.output)) return@all false
        val index = calls.indexOf(failed)
        index >= 0 && calls.asSequence().drop(index + 1).any { later ->
            later.name == failed.name && later.discoveryTarget()?.let { it != target } == true && later.hasDiscoveryResult()
        }
    }
}
