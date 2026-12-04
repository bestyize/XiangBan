package xyz.xiangban.xiaoban.common.community

import kotlin.test.Test
import kotlin.test.assertEquals

class TaskDeliveryTest {
    private fun tool(id: String, name: String, args: String, output: String, status: ToolStatus = ToolStatus.Done) =
        ToolCallInfo(id, name, args, output, status)
    private val missing = tool("probe", "list_dir", """{"path":"cache"}""", "没有找到目录", ToolStatus.Error)
    private val replacement = tool("fallback", "list_dir", """{"path":"input"}""",
        """[{"path":"input/source.txt","directory":false,"size":14}]""")
    private val write = tool("write", "write_file", """{"path":"out/report.md","content":"ok"}""",
        """{"path":"out/report.md","saved":true}""")
    private val done = tool("todo", "todo", """{"todos":[{"content":"写报告","status":"completed"}]}""", "Todo list updated:")
    private val calls = listOf(missing, replacement, write, done)
    private val request = MobileTaskDelivery("请生成report.md")
    private fun state(calls: List<ToolCallInfo>, evidence: MobileTaskDelivery? = request) =
        taskProgress(calls, running = false, delivery = evidence)?.state

    @Test
    fun completesAfterAlternateLookupAndAcknowledgedWrite() {
        assertEquals(TaskState.Completed, state(calls))
        assertEquals(TaskState.Blocked, state(calls, null)) // old or remote context has no mobile evidence
        assertEquals(listOf(missing), unresolvedCalls(calls)) // the trace still contains the error
    }

    @Test
    fun emptyFallbackOrFallbackBeforeFailureDoesNotCount() {
        assertEquals(TaskState.Blocked, state(listOf(missing, replacement.copy(output = "[]"), write, done)))
        assertEquals(TaskState.Blocked, state(listOf(replacement, missing, write, done)))
        assertEquals(TaskState.Blocked, state(listOf(missing, replacement.copy(arguments = """{"path":"cache","recursive":true}"""), write, done)))
    }

    @Test
    fun preservesMissingRequestedOutputsAndExplicitSources() {
        assertEquals(TaskState.Blocked, state(calls, MobileTaskDelivery("请查 cache 目录后生成 report.md")))
        assertEquals(TaskState.Blocked, state(calls, MobileTaskDelivery("请生成report.md和summary.md")))
        assertEquals(TaskState.Blocked, state(calls, MobileTaskDelivery("请生成 `Final report.md`")))
        assertEquals(TaskState.Blocked, state(calls, MobileTaskDelivery("请把报告写到 archive/report.md")))
        assertEquals(TaskState.Blocked, state(listOf(missing, replacement, write.copy(output = "写完了"), done)))
        assertEquals(TaskState.Blocked, state(listOf(missing, replacement, write.copy(output = """{"path":"out/other.md","saved":true}"""), done)))
    }

    @Test
    fun verifiesFileExtensionsOutsideTheOriginalList() {
        val sql = tool("sql", "write_file", """{"path":"db/schema.sql","content":"ok"}""",
            """{"path":"db/schema.sql","saved":true}""")
        val ini = tool("ini", "write_file", """{"path":"config.ini","content":"ok"}""",
            """{"path":"config.ini","saved":true}""")
        val evidence = MobileTaskDelivery("请生成 report.md、db/schema.sql 和 `config.ini`。")
        assertEquals(TaskState.Blocked, state(calls, evidence))
        assertEquals(TaskState.Blocked, state(calls + sql, evidence))
        assertEquals(TaskState.Completed, state(calls + sql + ini, evidence))
    }

    @Test
    fun urlsAndNumericVersionsAreNotDeliveryFiles() {
        val evidence = MobileTaskDelivery("按 https://example.com/template.ini 的 v3.1.13 版示例生成 report.md.")
        assertEquals(TaskState.Completed, state(calls, evidence))
    }

    @Test
    fun laterDeletionAndOpaqueCommandsInvalidateFileEvidence() {
        val delete = tool("delete", "delete_file", """{"path":"out","recursive":true}""", """{"path":"out","deleted":true}""")
        assertEquals(TaskState.Blocked, state(calls + delete))
        assertEquals(TaskState.Blocked, state(calls + tool("shell", "shell", "{}", "ok")))
    }

    @Test
    fun onlyCurrentValidatedWorkCanReplaceFileEvidence() {
        val validation = tool("verify", "app_validate", """{"id":"work"}""", """{"id":"work"}""")
        val evidence = MobileTaskDelivery("做一个小游戏", validatedWorkId = "work")
        val creation = listOf(missing, replacement, validation, done)
        assertEquals(TaskState.Completed, state(creation, evidence))
        assertEquals(TaskState.Blocked, state(creation, evidence.copy(validatedWorkId = "other")))
        assertEquals(TaskState.Blocked, state(creation - validation, evidence))
    }

    @Test
    fun hardFailureDenialOrInterruptedTurnIsNeverPromoted() {
        val buildError = tool("build", "shell", """{"command":"npm test"}""", "test failed", ToolStatus.Error)
        assertEquals(TaskState.Blocked, state(calls + buildError))
        assertEquals(TaskState.Blocked, state(calls, request.copy(records = listOf(ChatRecord("approval", "获取网页", "拒绝")))))
        assertEquals(TaskState.Blocked, state(calls, request.copy(records = listOf(ChatRecord("approval", "获取网页", null)))))
        assertEquals(TaskState.Blocked, state(listOf(missing.copy(output = "permission denied"), replacement, write, done)))
        assertEquals(TaskState.Blocked, taskProgress(calls, false, error = "模型断线", delivery = request)?.state)
        assertEquals(TaskState.Paused, taskProgress(calls, false, stopped = true, delivery = request)?.state)
        assertEquals(TaskState.Paused, taskProgress(calls, false, truncated = true, delivery = request)?.state)
        assertEquals(TaskState.Running, taskProgress(calls, true, delivery = request)?.state)
        val incomplete = done.copy(arguments = """{"todos":[{"content":"写报告","status":"pending"}]}""")
        assertEquals(TaskState.Blocked, state(calls - done + incomplete))
    }

    @Test
    fun webSearchAlternateMustReturnARealResult() {
        val network = tool("search", "web_search", """{"query":"版本记录"}""", "timeout", ToolStatus.Error)
        val alternate = tool("search2", "web_search", """{"query":"官方版本说明"}""", "版本说明\nhttps://example.com/news")
        assertEquals(TaskState.Completed, state(listOf(network, alternate, write, done)))
        assertEquals(TaskState.Blocked, state(listOf(network, alternate.copy(output = "没有找到相关网页。"), write, done)))
        assertEquals(TaskState.Blocked, state(listOf(network, alternate, write, done), MobileTaskDelivery("请用版本记录搜索并写 report.md")))
    }
}
