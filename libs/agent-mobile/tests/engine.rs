//! Plays the part of the app: answers the engine's model and tool requests and checks a whole run.

use agent_mobile::{Engine, Polled};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn temp_dir(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("agent-mobile-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.to_string_lossy().into_owned()
}

fn config(dir: &str) -> String {
    json!({
        "model": "standard",
        "sessions_dir": dir,
        "system_prompt": "你是小伴",
        "tools": [{
            "name": "set_reminder",
            "description": "设一个提醒",
            "parameters": { "type": "object", "properties": { "title": { "type": "string" }, "minutes": { "type": "integer" } }, "required": ["title", "minutes"] },
            "risk": "write"
        }]
    })
    .to_string()
}

fn next(engine: &Engine, within: Duration) -> Value {
    let deadline = Instant::now() + within;
    loop {
        match engine.poll(Duration::from_millis(200)) {
            Polled::Line(line) => return serde_json::from_str(&line).unwrap(),
            Polled::Closed => panic!("the engine closed"),
            Polled::Timeout => assert!(Instant::now() < deadline, "no output in time"),
        }
    }
}

fn next_of(engine: &Engine, kind: &str) -> Value {
    for _ in 0..200 {
        let line = next(engine, Duration::from_secs(10));
        if line["type"] == kind {
            return line;
        }
    }
    panic!("never saw {kind}");
}

fn reply_with(engine: &Engine, id: &str, sse: &[String]) {
    for line in sse {
        engine.send(&json!({ "type": "model_line", "id": id, "line": line }).to_string()).unwrap();
    }
    engine.send(&json!({ "type": "model_end", "id": id, "status": 200 }).to_string()).unwrap();
}

fn data(chunk: Value) -> Vec<String> {
    vec![format!("data: {chunk}"), String::new()]
}

fn answer_text(engine: &Engine, request: &Value, text: &str) {
    let mut sse = data(json!({ "choices": [{ "index": 0, "delta": { "content": text }, "finish_reason": "stop" }] }));
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(engine, request["id"].as_str().unwrap(), &sse);
}

fn ask_tool(engine: &Engine, request: &Value, name: &str, arguments: Value, call_id: &str) {
    let mut sse = data(json!({ "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "id": call_id, "type": "function",
        "function": { "name": name, "arguments": arguments.to_string() } }] }, "finish_reason": "tool_calls" }] }));
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(engine, request["id"].as_str().unwrap(), &sse);
}

#[test]
fn responses_and_anthropic_run_tools_with_their_native_wire_formats() {
    for protocol in ["responses", "anthropic"] {
        let engine = Engine::start(&config(&temp_dir(&format!("native-{protocol}")))).unwrap();
        engine.send(&json!({"type":"configure_session","session":"s1","settings":{
            "model":"__xiaoban_custom_model__","protocol":protocol,"model_source":"https://example.test|model","permission":"ask"
        }}).to_string()).unwrap();
        engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"提醒我"}).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert!(body["tools"].to_string().contains("set_reminder"));
        assert!(if protocol == "responses" { body["input"].is_array() } else { body["messages"].is_array() && body["max_tokens"] == 8192 });
        let events = if protocol == "responses" {
            data(json!({"type":"response.completed","response":{"output":[{"type":"function_call","call_id":"c1","name":"set_reminder","arguments":"{\"title\":\"喝水\",\"minutes\":10}"}]}}))
        } else {
            let mut events = data(json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"c1","name":"set_reminder","input":{"title":"喝水","minutes":10}}}));
            events.extend(data(json!({"type":"message_delta","delta":{"stop_reason":"tool_use"}})));
            events.extend(data(json!({"type":"message_stop"})));
            events
        };
        reply_with(&engine, request["id"].as_str().unwrap(), &events);
        let approval = next_of(&engine, "approval_request");
        engine.send(&json!({"type":"approval","id":approval["id"],"decision":"once"}).to_string()).unwrap();
        let tool = next_of(&engine, "tool_request");
        assert_eq!(tool["arguments"]["title"], "喝水");
        engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":"已设置"}).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert!(body.to_string().contains("已设置"));
        let events = if protocol == "responses" {
            data(json!({"type":"response.completed","response":{"output":[{"type":"message","content":[{"type":"output_text","text":"好了"}]}]}}))
        } else {
            let mut events = data(json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":"好了"}}));
            events.extend(data(json!({"type":"message_delta","delta":{"stop_reason":"end_turn"}})));
            events.extend(data(json!({"type":"message_stop"})));
            events
        };
        reply_with(&engine, request["id"].as_str().unwrap(), &events);
        let end = next_of(&engine, "run_end");
        assert_eq!(end["ok"], true, "{protocol}: {end}");
        assert_eq!(end["text"], "好了");
        engine.stop();
    }
}

#[test]
fn incomplete_alternative_stream_never_runs_tools() {
    for protocol in ["responses", "anthropic"] {
        let engine = Engine::start(&config(&temp_dir(&format!("incomplete-{protocol}")))).unwrap();
        engine.send(&json!({"type":"configure_session","session":"s1","settings":{"model":"m","protocol":protocol,"permission":"auto"}}).to_string()).unwrap();
        engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"提醒我"}).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let event = if protocol == "responses" {
            json!({"type":"response.output_item.added","output_index":0,"item":{"type":"function_call","call_id":"c1","name":"set_reminder","arguments":"{}"}})
        } else {
            json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"c1","name":"set_reminder","input":{}}})
        };
        reply_with(&engine, request["id"].as_str().unwrap(), &data(event));
        loop {
            let event = next(&engine, Duration::from_secs(5));
            assert_ne!(event["type"], "tool_request");
            assert_ne!(event["type"], "approval_request");
            if event["type"] == "run_end" { assert_eq!(event["ok"], false); break; }
        }
        engine.stop();
    }
}

#[test]
fn a_run_calls_a_host_tool_after_the_user_agrees_and_answers_in_text() {
    let dir = temp_dir("tool");
    let engine = Engine::start(&config(&dir)).unwrap();
    assert_eq!(next(&engine, Duration::from_secs(5))["type"], "hello");

    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "十分钟后提醒我喝水" }).to_string()).unwrap();

    // 1st model call: the model asks for the tool.
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert_eq!(body["model"], "standard");
    assert_eq!(body["stream"], true);
    assert!(body["tools"].to_string().contains("set_reminder"), "the host tool is offered to the model: {body}");
    let call = json!({ "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "id": "c1", "type": "function",
        "function": { "name": "set_reminder", "arguments": "{\"title\":\"喝水\",\"minutes\":10}" } }] }, "finish_reason": "tool_calls" }] });
    let mut sse = data(call);
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(&engine, request["id"].as_str().unwrap(), &sse);

    // The tool changes something, so the user is asked first.
    let approval = next_of(&engine, "approval_request");
    assert_eq!(approval["tool"], "set_reminder");
    engine.send(&json!({ "type": "approval", "id": approval["id"], "decision": "once" }).to_string()).unwrap();

    let tool = next_of(&engine, "tool_request");
    assert_eq!(tool["name"], "set_reminder");
    assert_eq!(tool["arguments"]["title"], "喝水");
    engine.send(&json!({ "type": "tool_result", "id": tool["id"], "ok": true, "output": "已设置：10 分钟后提醒“喝水”" }).to_string()).unwrap();

    // 2nd model call sees the tool result and answers.
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert!(body["messages"].to_string().contains("已设置"), "the tool result goes back to the model");
    let mut sse = data(json!({ "choices": [{ "index": 0, "delta": { "content": "好的，" } }] }));
    sse.extend(data(json!({ "choices": [{ "index": 0, "delta": { "content": "10 分钟后叫你。" }, "finish_reason": "stop" }] })));
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(&engine, request["id"].as_str().unwrap(), &sse);

    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], true, "{end}");
    assert_eq!(end["text"], "好的，10 分钟后叫你。");

    engine.stop();
    // The conversation was written to disk for the next time.
    assert!(std::fs::read_dir(&dir).unwrap().count() > 0);
}

#[test]
fn a_denied_tool_is_not_run_and_the_model_is_told() {
    let dir = temp_dir("deny");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "提醒我" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let call = json!({ "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "id": "c1", "type": "function",
        "function": { "name": "set_reminder", "arguments": "{\"title\":\"x\",\"minutes\":1}" } }] }, "finish_reason": "tool_calls" }] });
    let mut sse = data(call);
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(&engine, request["id"].as_str().unwrap(), &sse);
    let approval = next_of(&engine, "approval_request");
    engine.send(&json!({ "type": "approval", "id": approval["id"], "decision": "deny" }).to_string()).unwrap();

    // No tool_request follows: the next thing is another model call that carries the refusal.
    let line = loop {
        let line = next(&engine, Duration::from_secs(10));
        assert_ne!(line["type"], "tool_request", "a denied tool must not run");
        if line["type"] == "model_request" {
            break line;
        }
    };
    let mut sse = data(json!({ "choices": [{ "index": 0, "delta": { "content": "好的，不设了。" }, "finish_reason": "stop" }] }));
    sse.extend(["data: [DONE]".to_string(), String::new()]);
    reply_with(&engine, line["id"].as_str().unwrap(), &sse);
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn a_failing_model_ends_the_run_with_the_servers_message() {
    let dir = temp_dir("fail");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "你好" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    engine
        .send(&json!({ "type": "model_end", "id": request["id"], "status": 402, "body": "{\"error\":{\"message\":\"额度不足\"}}" }).to_string())
        .unwrap();
    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], false);
    assert!(end["error"].as_str().unwrap().contains("额度不足"), "{end}");
    engine.stop();
}

#[test]
fn cancelling_a_run_stops_the_model_request() {
    let dir = temp_dir("cancel");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "写一篇长文" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    engine.send(&json!({ "type": "cancel", "id": "r1" }).to_string()).unwrap();
    let cancel = next_of(&engine, "model_cancel");
    assert_eq!(cancel["id"], request["id"]);
    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], false);
    engine.stop();
}

#[test]
fn a_followup_after_cancelling_reasoning_keeps_the_completed_tool_exchange() {
    let dir = temp_dir("cancel-reasoning");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "做一个记账小程序" }).to_string()).unwrap();
    let first = next_of(&engine, "model_request");
    ask_tool(&engine, &first, "time_now", json!({}), "time");
    let second = next_of(&engine, "model_request");
    let reasoning = data(json!({ "choices": [{ "index": 0, "delta": { "reasoning_content": "继续制作。" } }] }));
    for line in reasoning {
        engine.send(&json!({ "type": "model_line", "id": second["id"], "line": line }).to_string()).unwrap();
    }
    assert_eq!(next_of(&engine, "event")["event"]["type"], "reasoning_delta");
    engine.send(&json!({ "type": "cancel", "id": "r1" }).to_string()).unwrap();
    assert_eq!(next_of(&engine, "run_end")["ok"], false);

    let stored = std::fs::read_to_string(std::path::Path::new(&dir).join("s-s1.jsonl")).unwrap();
    assert!(stored.contains("继续制作。"));
    engine.send(&json!({ "type": "run", "id": "r2", "session": "s1", "input": "做好了吗" }).to_string()).unwrap();
    let followup = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(followup["body"].as_str().unwrap()).unwrap();
    let messages = body["messages"].as_array().unwrap();
    let call = messages.iter().position(|message| message["tool_calls"][0]["id"] == "time").unwrap();
    assert_eq!(messages[call + 1]["tool_call_id"], "time");
    assert_eq!(messages[call + 2], json!({ "role": "user", "content": "做好了吗" }));
    assert_eq!(messages.len(), call + 3);
    answer_text(&engine, &followup, "草稿已保留，接下来安装和校验。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn bad_config_and_bad_lines_are_refused_without_crashing() {
    assert!(Engine::start("not json").is_err());
    assert!(Engine::start(&json!({ "model": "m", "sessions_dir": "x", "tools": [{ "name": "t", "description": "d", "parameters": {}, "risk": "wild" }] }).to_string()).is_err());

    let dir = temp_dir("bad");
    let engine: Arc<Engine> = Engine::start(&config(&dir)).unwrap();
    assert!(engine.send("not json").is_err());
    engine.send(&json!({ "type": "set_model", "model": "fast" }).to_string()).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "hi" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert_eq!(body["model"], "fast", "set_model applies from the next request");
    engine.stop();
    // After stopping: one closed line, then nothing.
    let mut saw_closed = false;
    for _ in 0..50 {
        match engine.poll(Duration::from_millis(100)) {
            Polled::Line(line) if line.contains("closed") => saw_closed = true,
            Polled::Closed if saw_closed => return,
            _ => {}
        }
    }
    assert!(saw_closed, "a stopped engine says so once");
}

#[test]
fn without_a_model_the_request_leaves_the_field_out() {
    let dir = temp_dir("nomodel");
    let engine = Engine::start(&json!({ "sessions_dir": dir }).to_string()).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "hi" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert!(body.get("model").is_none(), "{body}");
    engine.stop();
}

#[test]
fn todo_progress_and_handoff_are_restored_after_restarting_the_engine() {
    let dir = temp_dir("progress");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "game", "input": "做一个小游戏" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "todo", json!({
        "todos": [{ "content": "实现触控", "status": "in_progress", "evidence": "index.html 已创建" }],
        "handoff": "下一步检查双指触控"
    }), "plan");
    let request = next_of(&engine, "model_request");
    answer_text(&engine, &request, "需要你确认触控方式吗？");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();

    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r2", "session": "game", "input": "继续" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    let checkpoint = body["messages"].as_array().unwrap().iter().find(|m| m["content"].as_str().is_some_and(|s| s.starts_with("任务进度记录"))).expect("the independent progress checkpoint is injected");
    assert!(checkpoint["content"].as_str().unwrap().contains("下一步检查双指触控"));
    assert!(checkpoint["content"].as_str().unwrap().contains("index.html 已创建"));
    answer_text(&engine, &request, "已恢复进度。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);

    engine.send(&json!({ "type": "run", "id": "r3", "session": "other", "input": "你好" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert!(!body["messages"].to_string().contains("双指触控"), "progress is isolated by session");
    answer_text(&engine, &request, "你好。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn repeated_identical_host_calls_are_warned_about_and_then_blocked() {
    let dir = temp_dir("repeat");
    let mut settings: Value = serde_json::from_str(&config(&dir)).unwrap();
    settings["tools"][0]["risk"] = json!("read");
    let engine = Engine::start(&settings.to_string()).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "检查提醒状态" }).to_string()).unwrap();
    let mut request = next_of(&engine, "model_request");
    for count in 1..=6 {
        ask_tool(&engine, &request, "set_reminder", json!({ "title": "相同", "minutes": 1 }), &format!("c{count}"));
        if count <= 5 {
            let tool = next_of(&engine, "tool_request");
            engine.send(&json!({ "type": "tool_result", "id": tool["id"], "ok": true, "output": "same state" }).to_string()).unwrap();
        }
        loop {
            let line = next(&engine, Duration::from_secs(10));
            assert_ne!(line["type"], "tool_request", "the sixth identical call must be blocked");
            if line["type"] == "model_request" {
                request = line;
                break;
            }
        }
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        if count == 3 {
            assert!(body["messages"].to_string().contains("same result 3 times"));
        }
        if count == 6 {
            assert!(body["messages"].to_string().contains("Not run:"));
        }
    }
    answer_text(&engine, &request, "状态没有变化，已停止重复检查。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn alternating_unchanged_reads_pause_instead_of_looping() {
    let dir = temp_dir("alternating-reads");
    let mut settings: Value = serde_json::from_str(&config(&dir)).unwrap();
    settings["tools"][0]["risk"] = json!("read");
    let engine = Engine::start(&settings.to_string()).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"Check the same two files"}).to_string()).unwrap();
    let mut reads = 0;
    loop {
        let event = next(&engine, Duration::from_secs(2));
        match event["type"].as_str() {
            Some("model_request") => {
                assert!(reads < 12, "the run kept repeating reads");
                let target = if reads % 2 == 0 { "first" } else { "second" };
                ask_tool(&engine, &event, "set_reminder", json!({"title":target,"minutes":1}), &format!("read-{reads}"));
                reads += 1;
            }
            Some("tool_request") => {
                engine.send(&json!({"type":"tool_result","id":event["id"],"ok":true,"output":"unchanged"}).to_string()).unwrap();
            }
            Some("run_end") => {
                assert_eq!(event["ok"], false, "{event}");
                assert!(event["error"].as_str().unwrap().contains("no_progress_tool_rounds"), "{event}");
                break;
            }
            _ => {}
        }
    }
    engine.stop();
}

#[test]
fn empty_answers_pause_after_three_continuations_instead_of_finishing_successfully() {
    let dir = temp_dir("no-progress");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "继续制作" }).to_string()).unwrap();
    for _ in 0..4 {
        let request = next_of(&engine, "model_request");
        answer_text(&engine, &request, "");
    }
    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], false);
    assert!(end["error"].as_str().unwrap().contains("no_progress"), "{end}");
    // A real new user message may resume the same session after the pause.
    engine.send(&json!({ "type": "run", "id": "r2", "session": "s1", "input": "先给我当前结果" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    answer_text(&engine, &request, "当前没有生成作品。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn authorized_mobile_task_continues_after_an_unnecessary_go_ahead_question() {
    let engine = Engine::start(&config(&temp_dir("authorized-task"))).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"请直接执行提醒任务，无需再确认。"}).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "todo", json!({"todos":[{"content":"查询当前时间","status":"in_progress"}]}), "plan");
    let request = next_of(&engine, "model_request");
    answer_text(&engine, &request, "是否继续执行？");
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "time_now", json!({}), "clock");
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "todo", json!({"todos":[{"content":"查询当前时间","status":"completed"}]}), "done");
    let request = next_of(&engine, "model_request");
    answer_text(&engine, &request, "已查询。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn ask_user_accepts_answers_and_dismissal_through_the_existing_stdio_protocol() {
    let dir = temp_dir("question");
    let engine = Engine::start(&config(&dir)).unwrap();
    for (id, answer, expected) in [("r1", Some("竖屏"), "The user answered: 竖屏"), ("r2", None, "dismissed the question")] {
        engine.send(&json!({ "type": "run", "id": id, "session": "s1", "input": "设计游戏" }).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        ask_tool(&engine, &request, "ask_user", json!({ "question": "使用什么方向？", "options": ["竖屏", "横屏"] }), id);
        let question = next_of(&engine, "question");
        assert_eq!(question["session"], "s1");
        assert_eq!(question["question"], "使用什么方向？");
        assert_eq!(question["options"], json!(["竖屏", "横屏"]));
        engine.send(&json!({ "type": "answer", "id": question["id"], "answer": answer }).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert!(body["messages"].to_string().contains(expected), "{body}");
        answer_text(&engine, &request, "已收到。");
        assert_eq!(next_of(&engine, "run_end")["ok"], true);
    }
    engine.stop();
}

#[test]
fn cancelling_while_waiting_for_an_answer_releases_the_question_and_session() {
    let dir = temp_dir("question-cancel");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "设计游戏" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "ask_user", json!({ "question": "选哪种玩法？" }), "q1");
    let question = next_of(&engine, "question");
    engine.send(&json!({ "type": "cancel", "id": "r1" }).to_string()).unwrap();
    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], false);
    assert!(end["error"].as_str().unwrap().contains("cancel"), "{end}");
    engine.send(&json!({ "type": "answer", "id": question["id"], "answer": "迟到的回答" }).to_string()).unwrap();
    assert!(next_of(&engine, "error")["message"].as_str().unwrap().contains("no open question"));
    engine.send(&json!({ "type": "run", "id": "r2", "session": "s1", "input": "先不用做了" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    answer_text(&engine, &request, "好的。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

#[test]
fn transient_model_failures_stop_after_three_retries() {
    let dir = temp_dir("retry");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "你好" }).to_string()).unwrap();
    for _ in 0..4 {
        let request = next_of(&engine, "model_request");
        engine.send(&json!({ "type": "model_end", "id": request["id"], "status": 503, "body": "temporarily unavailable" }).to_string()).unwrap();
    }
    let end = next_of(&engine, "run_end");
    assert_eq!(end["ok"], false);
    assert!(end["error"].as_str().unwrap().contains("HTTP 503"), "{end}");
    engine.stop();
}

#[test]
fn text_and_image_parts_reach_the_host_model_request_without_changing_jni() {
    let dir = temp_dir("image");
    let engine = Engine::start(&config(&dir)).unwrap();
    let image_url = "data:image/png;base64,iVBORw0KGgo=";
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "parts": [
        { "type": "text", "text": "参考这个画面" }, { "type": "image", "url": image_url }
    ] }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    let user = body["messages"].as_array().unwrap().iter().find(|m| m["role"] == "user").unwrap();
    assert_eq!(user["content"][0], json!({ "type": "text", "text": "参考这个画面" }));
    assert_eq!(user["content"][1], json!({ "type": "image_url", "image_url": { "url": image_url } }));
    answer_text(&engine, &request, "参考图已收到。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();

    let stored = std::fs::read_to_string(std::path::Path::new(&dir).join("s-s1.jsonl")).unwrap();
    assert!(!stored.contains(image_url));
    assert!(stored.contains("xiaoban-attachment:"));
    let restarted = Engine::start(&config(&dir)).unwrap();
    restarted.send(&json!({ "type": "run", "id": "r2", "session": "s1", "input": "继续" }).to_string()).unwrap();
    let request = next_of(&restarted, "model_request");
    assert!(request["body"].as_str().unwrap().contains(image_url));
    assert!(!request["body"].as_str().unwrap().contains("xiaoban-attachment:"));
    restarted.stop();
}

#[test]
fn host_tool_images_reach_the_next_model_request_and_survive_restart() {
    let dir = temp_dir("host-tool-image");
    let mut settings: Value = serde_json::from_str(&config(&dir)).unwrap();
    settings["tools"] = json!([{"name":"read_image","description":"read an existing image",
        "parameters":{"type":"object"},"risk":"read"}]);
    let engine = Engine::start(&settings.to_string()).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"查看图片"}).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "read_image", json!({}), "image");
    let tool = next_of(&engine, "tool_request");
    let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":"原始图片已读取",
        "parts":[{"type":"image","url":image}]}).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body = request["body"].as_str().unwrap();
    assert!(body.contains(image) && body.contains("原始图片已读取"));
    answer_text(&engine, &request, "图片已查看。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
    let stored = std::fs::read_to_string(std::path::Path::new(&dir).join("s-s1.jsonl")).unwrap();
    assert!(stored.contains("xiaoban-attachment:") && !stored.contains(image));

    let restarted = Engine::start(&settings.to_string()).unwrap();
    restarted.send(&json!({"type":"run","id":"r2","session":"s1","input":"继续检查同一图片"}).to_string()).unwrap();
    let request = next_of(&restarted, "model_request");
    assert!(request["body"].as_str().unwrap().contains(image));
    answer_text(&restarted, &request, "检查完成。");
    assert_eq!(next_of(&restarted, "run_end")["ok"], true);
    restarted.stop();
}

#[test]
fn host_413_in_body_or_error_shrinks_only_the_outbound_history() {
    for error_field in [false, true] {
        let dir = temp_dir(&format!("http-413-{error_field}"));
        let engine = Engine::start(&config(&dir)).unwrap();
        engine.send(&json!({"type":"run","id":"old","session":"s1","input":"a".repeat(20_000)}).to_string()).unwrap();
        let old = next_of(&engine, "model_request");
        answer_text(&engine, &old, "Recorded.");
        assert_eq!(next_of(&engine, "run_end")["ok"], true);
        engine.send(&json!({"type":"run","id":"current","session":"s1","input":"current request"}).to_string()).unwrap();
        let rejected = next_of(&engine, "model_request");
        let mut failure = json!({"type":"model_end","id":rejected["id"],"status":413});
        if error_field { failure["error"] = "HTTP 413: proxy body limit".into(); }
        else { failure["body"] = r#"{"error":{"message":"proxy body limit"}}"#.into(); }
        engine.send(&failure.to_string()).unwrap();
        let retried = next_of(&engine, "model_request");
        assert!(retried["body"].as_str().unwrap().len() < rejected["body"].as_str().unwrap().len());
        assert!(retried["body"].as_str().unwrap().contains("current request"));
        answer_text(&engine, &retried, "Recovered.");
        assert_eq!(next_of(&engine, "run_end")["ok"], true);
        engine.stop();
        let stored = std::fs::read_to_string(std::path::Path::new(&dir).join("s-s1.jsonl")).unwrap();
        assert!(stored.contains(&"a".repeat(20_000)), "raw history remains recoverable");
    }
}

#[test]
fn time_now_uses_the_phones_optional_utc_offset() {
    let dir = temp_dir("timezone");
    let engine = Engine::start(&json!({ "sessions_dir": dir, "utc_offset_minutes": 480 }).to_string()).unwrap();
    engine.send(&json!({ "type": "run", "id": "r1", "session": "s1", "input": "现在几点" }).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    ask_tool(&engine, &request, "time_now", json!({}), "time");
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert!(body["messages"].to_string().contains("UTC+08:00"), "{body}");
    answer_text(&engine, &request, "这是本地时间。");
    assert_eq!(next_of(&engine, "run_end")["ok"], true);
    engine.stop();
}

fn configure(engine: &Engine, session: &str, settings: Value) {
    engine.send(&json!({"type":"configure_session","session":session,"settings":settings}).to_string()).unwrap();
}

#[test]
fn productive_runs_pass_twenty_five_turns_and_explicit_budgets_still_stop() {
    let dir = temp_dir("long-mobile");
    let mut cfg: Value = serde_json::from_str(&config(&dir)).unwrap();
    cfg["tools"][0]["risk"] = json!("read");
    let engine = Engine::start(&cfg.to_string()).unwrap();
    configure(&engine,"s1",json!({"model":"chosen","max_turns":null}));
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"完成三十个不同的步骤"}).to_string()).unwrap();
    for i in 0..30 {
        let model = next_of(&engine,"model_request");
        assert_eq!(model["session"],"s1");
        let body: Value = serde_json::from_str(model["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["model"],"chosen");
        ask_tool(&engine,&model,"set_reminder",json!({"title":format!("step {i}"),"minutes":i+1}),&format!("c{i}"));
        let tool = next_of(&engine,"tool_request");
        engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":format!("step {i} done")}).to_string()).unwrap();
    }
    let model = next_of(&engine,"model_request");
    answer_text(&engine,&model,"三十步已完成。");
    assert_eq!(next_of(&engine,"run_end")["ok"],true);
    configure(&engine,"s1",json!({"model":"chosen","max_turns":1}));
    engine.send(&json!({"type":"run","id":"r2","session":"s1","input":"再执行两个步骤"}).to_string()).unwrap();
    let model = next_of(&engine,"model_request");
    ask_tool(&engine,&model,"set_reminder",json!({"title":"budget","minutes":100}),"limited");
    let tool = next_of(&engine,"tool_request");
    engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":"done"}).to_string()).unwrap();
    let end = next_of(&engine,"run_end");
    assert!(end["error"].as_str().unwrap().contains("turn limit (1)"),"{end}");
    engine.stop();
}

#[test]
fn cancellation_reaches_the_host_and_requires_acknowledgement() {
    let dir = temp_dir("host-cancel-ack");
    let engine = Engine::start(&config(&dir)).unwrap();
    configure(&engine,"s1",json!({"permission":"auto"}));
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"设置提醒"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    ask_tool(&engine,&model,"set_reminder",json!({"title":"cancel","minutes":1}),"c1");
    let tool=next_of(&engine,"tool_request");
    engine.send(&json!({"type":"cancel","id":"r1"}).to_string()).unwrap();
    let cancelled=next_of(&engine,"tool_cancel");
    assert_eq!(cancelled["id"],tool["id"]);
    engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":false,"cancelled":true,"outcome_unknown":true,"output":"write may have committed"}).to_string()).unwrap();
    let end=next_of(&engine,"run_end");
    assert!(end["error"].as_str().unwrap().contains("tool_outcome_needs_review"),"{end}");
    // Review persists even if the host configures full trust again.
    configure(&engine,"s1",json!({"permission":"auto"}));
    engine.send(&json!({"type":"run","id":"r2","session":"s1","input":"核对之后再做"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    ask_tool(&engine,&model,"set_reminder",json!({"title":"review","minutes":2}),"c2");
    let approval=next_of(&engine,"approval_request");
    assert_eq!(approval["can_remember"],false);
    engine.send(&json!({"type":"approval","id":approval["id"],"decision":"deny"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request"); answer_text(&engine,&model,"未执行。");
    next_of(&engine,"run_end");
    engine.stop();
}

#[test]
fn full_trust_still_confirms_deletion_and_grants_are_session_scoped() {
    let dir=temp_dir("mobile-risk");
    let mut cfg: Value=serde_json::from_str(&config(&dir)).unwrap();
    cfg["tools"]=json!([{"name":"delete_file","description":"delete","risk":"write","parameters":{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}}]);
    let engine=Engine::start(&cfg.to_string()).unwrap();
    configure(&engine,"s1",json!({"permission":"auto","grants":["delete_file"]}));
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"删除草稿"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    ask_tool(&engine,&model,"delete_file",json!({"path":"drafts/game"}),"c1");
    let approval=next_of(&engine,"approval_request");
    assert!(approval["danger"].as_str().unwrap().contains("删除"));
    assert_eq!(approval["can_remember"],false);
    engine.send(&json!({"type":"approval","id":approval["id"],"decision":"deny"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");answer_text(&engine,&model,"没有删除。");next_of(&engine,"run_end");
    engine.stop();
}

#[test]
fn safe_retry_reuses_the_unanswered_user_message() {
    let dir=temp_dir("mobile-safe-retry");
    let engine=Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"只问一次"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    engine.send(&json!({"type":"model_end","id":model["id"],"status":400,"body":"bad request"}).to_string()).unwrap();
    assert_eq!(next_of(&engine,"run_end")["ok"],false);
    engine.send(&json!({"type":"run","id":"r2","session":"s1","retry":true}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    let body: Value=serde_json::from_str(model["body"].as_str().unwrap()).unwrap();
    assert_eq!(body["messages"].as_array().unwrap().iter().filter(|m|m["role"]=="user").count(),1);
    answer_text(&engine,&model,"成功。");next_of(&engine,"run_end");
    engine.send(&json!({"type":"run","id":"r3","session":"s1","retry":true}).to_string()).unwrap();
    assert_eq!(next_of(&engine,"run_end")["ok"],false,"a completed reply cannot be silently replayed");
    engine.stop();
}

#[test]
fn switching_to_full_trust_resolves_an_ordinary_pending_approval() {
    let dir=temp_dir("mobile-live-permission");
    let engine=Engine::start(&config(&dir)).unwrap();
    configure(&engine,"s1",json!({"permission":"ask"}));
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"设置提醒"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");
    ask_tool(&engine,&model,"set_reminder",json!({"title":"live","minutes":1}),"c1");
    let approval=next_of(&engine,"approval_request");
    configure(&engine,"s1",json!({"permission":"auto"}));
    assert_eq!(next_of(&engine,"approval_resolved")["id"],approval["id"]);
    let tool=next_of(&engine,"tool_request");
    engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":"set"}).to_string()).unwrap();
    let model=next_of(&engine,"model_request");answer_text(&engine,&model,"已设置。");
    assert_eq!(next_of(&engine,"run_end")["ok"],true);
    engine.stop();
}

#[test]
fn productive_continuations_are_not_stopped_after_eight_nudges() {
    let dir=temp_dir("mobile-continuations");
    let mut cfg: Value=serde_json::from_str(&config(&dir)).unwrap();
    cfg["tools"][0]["risk"]=json!("read");
    let engine=Engine::start(&cfg.to_string()).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"继续完成十个步骤"}).to_string()).unwrap();
    for i in 0..10 {
        let model=next_of(&engine,"model_request");
        ask_tool(&engine,&model,"set_reminder",json!({"title":format!("step {i}"),"minutes":i+1}),&format!("c{i}"));
        let tool=next_of(&engine,"tool_request");
        engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":format!("done {i}")}).to_string()).unwrap();
        let model=next_of(&engine,"model_request");answer_text(&engine,&model,"接下来我继续执行下一步。");
    }
    let model=next_of(&engine,"model_request");answer_text(&engine,&model,"十个步骤已完成。");
    assert_eq!(next_of(&engine,"run_end")["ok"],true);
    engine.stop();
}

#[test]
fn completed_parameterless_calls_accept_an_omitted_empty_object() {
    for (name, done, dispatched) in [
        ("app_read_format", true, true),
        ("app_read_format", false, false),
        ("set_reminder", true, false),
    ] {
        let dir = temp_dir(&format!("empty-arguments-{name}-{done}"));
        let mut settings: Value = serde_json::from_str(&config(&dir)).unwrap();
        settings["tools"].as_array_mut().unwrap().push(json!({
            "name": "app_read_format", "description": "Read work format", "risk": "read",
            "parameters": { "type": "object", "properties": {}, "additionalProperties": false },
        }));
        let engine = Engine::start(&settings.to_string()).unwrap();
        engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"Inspect"}).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let mut sse = data(json!({"choices":[{"index":0,"delta":{"tool_calls":[
            {"index":0,"id":"call_1","type":"function","function":{"name":name,"arguments":""}}
        ]},"finish_reason":"tool_calls"}]}));
        if done { sse.extend(["data: [DONE]".to_string(), String::new()]); }
        reply_with(&engine, request["id"].as_str().unwrap(), &sse);
        if dispatched {
            let tool = next_of(&engine, "tool_request");
            assert_eq!(tool["name"], name);
            assert_eq!(tool["arguments"], json!({}));
            engine.send(&json!({"type":"tool_result","id":tool["id"],"ok":true,"output":"Read"}).to_string()).unwrap();
            let request = next_of(&engine, "model_request");
            answer_text(&engine, &request, "Done.");
        }
        loop {
            let event = next(&engine, Duration::from_secs(2));
            assert_ne!(event["type"], "approval_request", "{event}");
            assert_ne!(event["type"], "tool_request", "{event}");
            if event["type"] == "run_end" {
                assert_eq!(event["ok"], dispatched, "{event}");
                break;
            }
        }
        engine.stop();
    }
}

#[test]
fn incomplete_or_unverified_model_stream_never_dispatches_write_tools() {
    for (index, (reason, marker, verified)) in [
        (Value::Null, false, true),
        (Value::Null, true, true),
        (json!("length"), true, true),
        (json!("tool_calls"), true, false),
    ].into_iter().enumerate() {
        let engine = Engine::start(&config(&temp_dir(&format!("unsafe-terminal-{index}")))).unwrap();
        engine.send(&json!({"type":"configure_session","session":"s1","settings":{"permission":"auto"}}).to_string()).unwrap();
        engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"Set a reminder"}).to_string()).unwrap();
        let request = next_of(&engine, "model_request");
        let mut lines = data(json!({"choices":[{"delta":{"tool_calls":[{
            "index":0,"id":"c1","function":{"name":"set_reminder","arguments":"{\"title\":\"x\",\"minutes\":1}"}
        }]},"finish_reason":reason}]}));
        if marker { lines.extend(["data: [DONE]".into(), String::new()]); }
        for line in lines {
            engine.send(&json!({"type":"model_line","id":request["id"],"line":line}).to_string()).unwrap();
        }
        engine.send(&json!({"type":"model_end","id":request["id"],"status":200,"verified_tool_terminal":verified}).to_string()).unwrap();
        loop {
            let event = next(&engine, Duration::from_secs(2));
            assert_ne!(event["type"], "tool_request", "{event}");
            assert_ne!(event["type"], "approval_request", "{event}");
            if event["type"] == "run_end" {
                assert_eq!(event["ok"], false, "{event}");
                break;
            }
        }
        engine.stop();
    }
}

#[test]
fn a_deleted_session_rejects_late_writes_and_cannot_be_reopened() {
    let dir = temp_dir("deleted");
    let engine = Engine::start(&config(&dir)).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"Hello"}).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    std::fs::create_dir(format!("{dir}/deleted")).unwrap();
    std::fs::write(format!("{dir}/deleted/s1"), "owner").unwrap();
    std::fs::remove_file(format!("{dir}/s-s1.jsonl")).unwrap();
    answer_text(&engine, &request, "late");
    assert_eq!(next_of(&engine, "run_end")["ok"], false);
    assert!(!std::path::Path::new(&format!("{dir}/s-s1.jsonl")).exists());
    assert!(engine.send(&json!({"type":"run","id":"r2","session":"s1","input":"Open"}).to_string()).is_err());
    engine.stop();
}

#[test]
fn budget_stops_unmetered_model_calls_and_prevents_tool_dispatch() {
    let engine = Engine::start(&config(&temp_dir("unmetered-budget"))).unwrap();
    engine.send(&json!({"type":"run","id":"r1","session":"s1","input":"hello","max_tokens":1}).to_string()).unwrap();
    loop {
        let event = next(&engine, Duration::from_secs(2));
        assert_ne!(event["type"], "model_request");
        if event["type"] == "run_end" {
            assert_eq!(event["ok"], false);
            break;
        }
    }
    engine.send(&json!({"type":"configure_session","session":"s2","settings":{
        "permission":"auto","max_output_tokens":2048
    }}).to_string()).unwrap();
    engine.send(&json!({"type":"run","id":"r2","session":"s2","input":"write","max_tokens":2048}).to_string()).unwrap();
    let request = next_of(&engine, "model_request");
    let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
    assert!(body["max_tokens"].as_u64().is_some_and(|cap| cap < 2048));
    let lines = data(json!({"choices":[{"delta":{"content":"x".repeat(6500),"tool_calls":[{
        "index":0,"id":"c1","function":{"name":"set_reminder","arguments":"{\"title\":\"test\",\"minutes\":1}"}
    }]},"finish_reason":"tool_calls"}]}));
    reply_with(&engine, request["id"].as_str().unwrap(), &lines);
    loop {
        let event = next(&engine, Duration::from_secs(2));
        assert_ne!(event["type"], "tool_request");
        assert_ne!(event["type"], "model_request");
        if event["type"] == "run_end" {
            assert_eq!(event["ok"], false);
            break;
        }
    }
    engine.stop();
}
