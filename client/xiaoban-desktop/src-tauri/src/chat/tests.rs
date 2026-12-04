//! The assembled assistant, run with a scripted model: the real tool set, the real permission
//! rules, a real folder. Only the model and the desktop app are stand-ins.

use super::desktop_tools::{CompanionChange, Desktop};
use super::*;
use crate::reminders::Rule;
use agent_kernel::provider::scripted::{ScriptedProvider, Step};
use agent_kernel::{Event, Role};
use std::sync::atomic::AtomicUsize;

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("xiaoban-chat-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn path(&self, rel: &str) -> PathBuf {
        self.0.join(rel)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Default)]
struct FakeDesktop {
    calls: Mutex<Vec<String>>,
    signed_in: Mutex<Option<bool>>,
}

impl Desktop for FakeDesktop {
    fn account_signed_in(&self) -> Option<bool> { *lock(&self.signed_in) }
    fn generate_images(&self, args: Value, _ctx: &ToolCtx) -> Result<Value, String> {
        if self.account_signed_in() == Some(false) { return Err("请先登录小伴账号，再使用图片生成".into()); }
        lock(&self.calls).push(format!("generate-image {}", args["prompt"].as_str().unwrap_or_default()));
        Ok(json!({"generated_images":[{"id":format!("{}.png", "a".repeat(64)),"name":"mock.png","mime":"image/png","width":1024,"height":1024}],"warnings":[]}))
    }
    fn status(&self) -> Result<Value, String> { Ok(json!({"mode": "floating"})) }
    fn wallpapers(&self) -> Result<Value, String> { Ok(json!({"activeId": "companion", "items": []})) }
    fn apply_wallpaper(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("apply {id}"));
        Ok(())
    }
    fn create_wallpaper(&self, title: &str, _desc: Option<&str>, _html: &str, apply_now: bool) -> Result<Value, String> {
        lock(&self.calls).push(format!("create-wallpaper {title} {apply_now}"));
        Ok(json!({"id": "local-mock", "title": title, "applied": apply_now}))
    }
    fn delete_wallpaper(&self, id: &str) -> Result<String, String> {
        lock(&self.calls).push(format!("delete-wallpaper {id}"));
        Ok("hash".to_string())
    }
    fn effects(&self) -> Result<Value, String> { Ok(json!({"selected": "", "packs": []})) }
    fn set_effect(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("effect {id}"));
        Ok(())
    }
    fn create_effect(&self, pack: &Value, overwrite: bool) -> Result<String, String> {
        lock(&self.calls).push(format!("create-effect {} {overwrite}", pack["id"]));
        Ok(format!("{}.json", pack["id"].as_str().unwrap_or("?")))
    }
    fn delete_effect(&self, id: &str) -> Result<String, String> {
        lock(&self.calls).push(format!("delete-effect {id}"));
        Ok(format!("{id}.json"))
    }
    fn set_companion(&self, change: &CompanionChange) -> Result<(), String> {
        lock(&self.calls).push(format!("companion {change:?}"));
        Ok(())
    }
    fn care(&self) -> Result<Value, String> { Ok(json!({"config": {"enabled": true}, "rules": []})) }
    fn care_upsert(&self, rule: Rule) -> Result<(), String> {
        lock(&self.calls).push(format!("care {}", rule.text));
        Ok(())
    }
    fn care_delete(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("care-delete {id}"));
        Ok(())
    }
    fn widgets(&self) -> Result<Value, String> { Ok(json!({"widgets": []})) }
    fn widget_add(&self, kind: &str, _custom_id: Option<&str>) -> Result<Value, String> {
        lock(&self.calls).push(format!("widget-add {kind}"));
        Ok(json!({"widgets": [{"id": "wgt-1"}]}))
    }
    fn widget_update(&self, id: &str, patch: Value) -> Result<Value, String> {
        lock(&self.calls).push(format!("widget-update {id} {patch}"));
        Ok(json!({}))
    }
    fn widget_remove(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("widget-remove {id}"));
        Ok(())
    }
    fn custom_widgets(&self) -> Result<Value, String> { Ok(json!([])) }
    fn create_custom_widget(&self, pack: &Value, place_now: bool, overwrite: bool) -> Result<Value, String> {
        let id = pack["id"].as_str().unwrap_or("?");
        lock(&self.calls).push(format!("custom-widget {id} {place_now} {overwrite}"));
        Ok(json!({"id": id, "name": pack["name"], "file": format!("{id}.json"), "placed": place_now}))
    }
    fn delete_custom_widget(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("delete-custom-widget {id}"));
        Ok(())
    }
    fn games(&self) -> Result<Value, String> { Ok(json!({"active": false, "games": []})) }
    fn game_open(&self, id: Option<&str>) -> Result<(), String> {
        lock(&self.calls).push(format!("game-open {}", id.unwrap_or("lobby")));
        Ok(())
    }
    fn game_close(&self) -> Result<(), String> {
        lock(&self.calls).push("game-close".to_string());
        Ok(())
    }
    fn create_game(&self, id: &str, _name: &str, _description: &str, _files: &[(String, String)], _save: bool, _overwrite: bool) -> Result<serde_json::Value, String> {
        lock(&self.calls).push(format!("create-game {id}"));
        Ok(serde_json::json!({"id": id}))
    }
    fn delete_game(&self, id: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("delete-game {id}"));
        Ok(())
    }
    fn request_permissions(&self) -> Result<Value, String> {
        lock(&self.calls).push("request-permissions".to_string());
        Ok(json!({"ok": true}))
    }
    fn computer_use_repair_permissions(&self, permission: &str) -> Result<Value, String> {
        lock(&self.calls).push(format!("repair-permissions {permission}"));
        Ok(json!({"reset": true, "permission": permission, "permissionCheckRequired": true}))
    }
    fn export_pack(&self, kind: &str, id: &str) -> Result<Option<(String, u64)>, String> {
        lock(&self.calls).push(format!("export-pack {kind} {id}"));
        Ok(None)
    }
    fn open_url(&self, url: &str) -> Result<(), String> {
        lock(&self.calls).push(format!("open-url {url}"));
        Ok(())
    }
}

struct Rig {
    _dir: TempDir,
    workspace: PathBuf,
    dirs: Dirs,
    desktop: Arc<FakeDesktop>,
    asked: Arc<Mutex<Vec<(String, String)>>>,
    provider: Arc<ScriptedProvider>,
    agent: Agent,
    todo: Arc<Todo>,
}

/// `answer` decides every confirmation; `None` would be a user who never answers, so tests always give one.
fn rig(tag: &str, steps: Vec<Step>, answer: Approval) -> Rig {
    build_rig(tag, steps, answer, false)
}

/// Computer control switched on, with a server that cannot be started.
fn rig_with_failing_computer_use(tag: &str) -> Rig {
    build_rig(tag, vec![Step::text("好")], Approval::Once, true)
}

fn no_computer_use() -> Result<Arc<ComputerUseDriver>, agent_kernel::HarnessError> {
    Err(agent_kernel::HarnessError::Config("内置电脑控制引擎缺失".into()))
}

fn build_rig(tag: &str, steps: Vec<Step>, answer: Approval, computer_use: bool) -> Rig {
    let dir = TempDir::new(tag);
    let workspace = dir.path("work");
    fs::create_dir_all(&workspace).unwrap();
    let dirs = Dirs { chat: dir.path("chat") };
    let asked: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
    let log = asked.clone();
    let permission = Arc::new(Permission::new(PermissionMode::Ask, move |request: &ApprovalRequest<'_>| {
        lock(&log).push((request.tool.to_string(), risk_name(request.risk).to_string()));
        answer
    }));
    let provider = Arc::new(ScriptedProvider::new(steps));
    let desktop = Arc::new(FakeDesktop::default());
    let todo = Arc::new(Todo::new());
    let agent = assemble(Parts {
        provider: provider.clone(),
        dirs: &dirs,
        workspace: &workspace,
        permission,
        todo: todo.clone(),
        ask: AskUser::new(|_, question, _| Some(format!("回答：{}", question.text))),
        desktop: desktop.clone(),
        utc_offset_minutes: 480,
        open_computer_use: computer_use,
        spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(ai_config::DEFAULT_CONTEXT_TOKENS, None),
        processes: None,
        mid_run: None,
        research_events: None,
    })
    .expect("the tool set assembles");
    Rig { _dir: dir, workspace, dirs, desktop, asked, provider, agent, todo }
}

fn run(rig: &Rig, text: &str) -> (Result<agent_kernel::RunSummary, agent_kernel::HarnessError>, Vec<Event>) {
    let mut events = Vec::new();
    let result = rig.agent.run("s1", text, &mut |e| events.push(e), &Arc::new(AtomicBool::new(false)));
    (result, events)
}

#[test]
fn phone_packs_are_discovered_progressively_without_starting_a_device() {
    let rig = rig("phone-pack-discovery", vec![
        load(&["phone_pack_find", "phone_pack_read", "phone_routes"]),
        call("find-phone", "phone_pack_find", json!({"query":"小红书"})),
        call("read-phone", "phone_pack_read", json!({"package":"com.xingin.xhs","path":"skill.md"})),
        call("route-phone", "phone_routes", json!({"package":"com.xingin.xhs","scope":"flows/publishing","from":"home","to":"result"})),
        Step::text("已找到发布流程，尚未操作手机"),
    ], Approval::Deny);
    run(&rig, "查看小红书操作包").0.unwrap();
    let outputs = tool_results(&rig).join("\n");
    assert!(outputs.contains("com.xingin.xhs") && outputs.contains("requires_live_verification"), "{outputs}");
    assert!(rig.dirs.chat.join("phone-packs/com.xingin.xhs/basic/package.json").exists());
    assert!(!rig.dirs.skills().join("com.xingin.xhs").exists());
    assert!(lock(&rig.asked).is_empty(), "local knowledge discovery does not need execution approval");
}

#[test]
fn phone_pack_install_is_confirmed_for_phone_requests_before_reading_or_downloading() {
    let (rig, asked) = remote_auto_rig("phone-pack-install-confirm", vec![
        load(&["phone_pack_install"]),
        call("install-phone", "phone_pack_install", json!({"package":"com.example.phone","source":"https://invalid.example/pack.zip","sha256":"0".repeat(64)})),
        Step::text("用户已拒绝安装"),
    ]);
    run(&rig,"安装操作包").0.unwrap();
    assert_eq!(lock(&asked).len(),1);
    assert_eq!(lock(&asked)[0].0,"phone_pack_install");
    assert!(!rig.dirs.chat.join("phone-packs").exists());
    assert!(tool_results(&rig).iter().any(|s|s.contains("denied")));
}

#[test]
fn phone_workflow_execution_is_confirmed_before_any_device_access_for_phone_requests() {
    let (rig, asked)=remote_auto_rig("phone-workflow-confirm",vec![
        load(&["phone_workflow_inspect","phone_workflow_run"]),
        call("inspect-flow","phone_workflow_inspect",json!({"package":"com.xingin.xhs","path":"tasks/open-image-picker.yaml","app_version":"9.51.0"})),
        call("run-flow","phone_workflow_run",json!({"serial":"simulator-no-device","package":"com.xingin.xhs","path":"tasks/open-image-picker.yaml","sha256":"0".repeat(64),"parameters":{}})),
        Step::text("已停止执行"),
    ]);
    run(&rig,"查看工作流").0.unwrap();
    let asked=lock(&asked);assert_eq!(asked.len(),1);assert_eq!(asked[0].0,"phone_workflow_run");
    let output=tool_results(&rig).join("\n");assert!(output.contains("app_versions")&&output.contains("denied"));
}

#[test]
fn observed_chat_run_persists_events_and_keeps_legacy_chat_stream() {
    let rig = rig("observed-journal", vec![Step::text("任务已回答")], Approval::Once);
    let journal = JsonlRunLog::new(rig.dirs.runs().join("s1"));
    let mut delivered: Vec<(String, Value)> = Vec::new();
    let result = rig.agent.run_parts_observed(
        "s1", vec![Part::Text { text: "测试".into() }],
        RunOptions { max_tool_calls: Some(256), ..Default::default() },
        &mut |record| run_history::forward(&journal, record, "secret-test-key", |channel, payload| {
            delivered.push((channel.into(), payload));
        }),
        &Arc::new(AtomicBool::new(false)),
    ).unwrap();
    let inspection = journal.inspect(&result.run_id).unwrap();
    assert!(inspection.terminal);
    assert_eq!(inspection.state, Some(agent_kernel::RunState::Completed));
    assert!(inspection.incomplete_tools.is_empty());
    assert!(inspection.last_sequence >= 3);
    let records = journal.read_after(&result.run_id, 0, 100).unwrap();
    assert!(records.windows(2).all(|items| items[1].sequence == items[0].sequence + 1));
    assert!(delivered.iter().any(|(kind, value)| kind == "chat-event" && value["event"]["type"] == "done"));
    assert!(delivered.iter().any(|(kind, value)| kind == "chat-run-state" && value["state"] == "completed"));
    assert!(delivered.iter().all(|(_, value)| value["session"] == "s1"));
}

/// What the model was told about each tool call, in order.
fn tool_results(rig: &Rig) -> Vec<String> {
    let requests = rig.provider.requests();
    requests.last().unwrap().messages.iter().filter(|m| m.role == Role::Tool).map(|m| m.text()).collect()
}

fn call(id: &str, tool: &str, args: Value) -> Step {
    Step::tool_call(id, tool, &args.to_string())
}

/// Desktop tools are deferred: the model loads their schemas by name before calling them.
fn load(names: &[&str]) -> Step {
    call("load", "tool_load", json!({ "names": names }))
}

/// A tiny valid PNG as a data URL, the shape the web side sends.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

#[test]
fn images_are_checked_before_a_message_is_accepted() {
    assert_eq!(clean_image(PNG).unwrap(), PNG, "a pasted PNG is kept as it came");
    assert_eq!(clean_image(&format!("  {PNG}  ")).unwrap(), PNG, "surrounding whitespace is dropped");
    for (bad, why) in [
        ("", "empty"),
        ("   ", "blank"),
        ("https://example.com/a.png", "remote"),
        ("data:image/png,iVBORw0KGgo=", "not base64 labelled"),
        ("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "unsupported type"),
        ("data:image/png;base64,not base64!!", "not base64 data"),
        ("data:image/png;base64,", "no data"),
    ] {
        assert!(clean_image(bad).is_err(), "{why} must be refused: {bad:?}");
    }
    let huge = format!("data:image/png;base64,{}", "A".repeat(MAX_IMAGE_CHARS));
    assert!(clean_image(&huge).is_err(), "an image over the size limit is refused");
}

#[test]
fn a_message_keeps_its_text_its_images_and_nothing_more() {
    let with_text = user_parts("看这个", &[PNG.to_string()]);
    assert_eq!(with_text, vec![Part::Text { text: "看这个".into() }, Part::Image { url: PNG.into() }], "text comes first");
    let image_only = user_parts("   ", &[PNG.to_string()]);
    assert_eq!(image_only, vec![Part::Image { url: PNG.into() }], "a blank caption adds no empty text block");
    assert_eq!(user_parts("只有文字", &[]), vec![Part::Text { text: "只有文字".into() }]);
}

#[test]
fn an_image_reaches_the_model_in_the_form_its_protocol_needs() {
    let rig = rig("images", vec![Step::text("看到了")], Approval::Once);
    let mut events = Vec::new();
    let parts = user_parts("这是什么", &[PNG.to_string()]);
    rig.agent.run_parts("s1", parts, &mut |e| events.push(e), &Arc::new(AtomicBool::new(false))).unwrap();

    let request = &rig.provider.requests()[0];
    let sent = request.messages.iter().find(|m| m.role == Role::User).expect("the user turn reached the model");
    assert_eq!(
        sent.parts,
        vec![Part::Text { text: "这是什么".into() }, Part::Image { url: PNG.into() }],
        "the text and the image both arrived, in order"
    );
    assert!(matches!(events.last(), Some(Event::Done)), "the run finished normally");
}

#[test]
fn the_assistant_has_every_tool_it_needs_and_no_others() {
    let rig = rig("tools", vec![Step::text("ok")], Approval::Once);
    let _ = run(&rig, "hi");
    let request = &rig.provider.requests()[0];
    let mut names: Vec<&str> = request.tools.iter().map(|t| t.name.as_str()).collect();
    names.sort();
    let mut expected = vec![
        "time_now", "todo", "ask_user", "read_file", "list_dir", "grep", "write_file", "edit_file", "shell", "web_fetch", "load_skill", "skill_manage", "skill_find",
        "memory_read", "memory_write", "research", "experience_recall", "skill_search", "skill_inspect", "skill_review_read", "skill_install", "skill_read", "skill_run", "connector_request", "connector_search",
        "tool_search", "tool_load",
    ];
    expected.sort();
    assert_eq!(names, expected, "only everyday tools are sent with every turn");
    let system = request.messages[0].text();
    let deferred = [
        "connector_call", "image_generate", "effect_monitor_set",
        "skin_list", "skin_read_format", "skin_create", "skin_apply", "skin_export",
        "app_read_format", "app_create", "app_validate", "app_open",
        "phone_devices", "phone_connect", "phone_observe", "phone_action", "phone_push_image", "phone_pack_find", "phone_pack_read", "phone_pack_install", "phone_patch_list", "phone_patch_save", "phone_routes", "phone_match3", "phone_workflow_inspect", "phone_workflow_run",
        "app_guide", "open_page", "desktop_settings_set", "desktop_status", "desktop_windows", "desktop_window_set", "wallpaper_list", "wallpaper_apply", "wallpaper_create", "wallpaper_delete", "effect_list", "effect_set", "effect_create", "effect_delete", "effect_read_format", "companion_set", "care_list",
        "care_set", "care_delete", "widget_list", "widget_add", "widget_read_format", "widget_preview", "widget_read", "widget_create", "widget_delete_custom", "widget_update", "widget_remove", "game_list", "game_open", "game_close", "game_read_format", "game_create", "game_delete",
        "request_accessibility_permission", "computer_use_diagnose", "computer_use_repair_permissions", "community_share", "community_open", "pet_read_format", "pet_catalog", "pet_theme_save", "pet_theme_delete", "pet_add", "pet_update", "pet_remove",
    ];
    let directory = system.split("## Additional tools").nth(1).expect("deferred tools are listed in the prompt");
    let missing: Vec<_> = deferred.iter().filter(|name| !directory.contains(*name)).collect();
    assert!(missing.is_empty(), "{missing:?} cannot be found to load");
    assert!(!directory.contains("additional tools omitted"), "every desktop tool is named");
    let mut registered: Vec<String> = rig.agent.tool_schemas().into_iter().map(|t| t.name).collect();
    registered.sort();
    let mut all: Vec<String> = expected.iter().chain(deferred.iter()).map(|n| n.to_string()).collect();
    all.push(open_claude_design::NAME.to_string());
    all.sort();
    assert_eq!(registered, all, "and nothing else is registered");
    assert!(system.contains("小伴") && system.contains(&rig.workspace.display().to_string()), "the prompt names the working folder");
}

#[test]
fn reading_and_planning_need_no_confirmation_but_writing_a_file_does() {
    let steps = vec![
        call("1", "todo", json!({"todos": [{"content": "写笔记", "status": "in_progress"}]})).and_tool_call("2", "list_dir", "{}").and_tool_call("3", "time_now", "{}"),
        call("4", "write_file", json!({"path": "notes/今天.md", "content": "# 今天\n喝水"})),
        // An unfinished todo list makes the harness ask the model to keep going, so the plan is closed before the answer.
        call("5", "todo", json!({"todos": [{"content": "写笔记", "status": "completed"}]})),
        Step::text("写好了"),
    ];
    let rig = rig("write", steps, Approval::Once);
    let (result, _) = run(&rig, "记一下");
    assert_eq!(result.unwrap().text, "写好了");
    assert_eq!(*lock(&rig.asked), vec![("write_file".to_string(), "write".to_string())], "only the write asked");
    assert_eq!(fs::read_to_string(rig.workspace.join("notes/今天.md")).unwrap(), "# 今天\n喝水");
    assert_eq!(rig.todo.snapshot("s1").len(), 1);
    let results = tool_results(&rig);
    assert_eq!(results.len(), 5);
    assert!(results[3].replace('\\', "/").starts_with("Created notes/今天.md"), "{}", results[3]);
    assert!(results[4].contains("[x] 写笔记"), "the plan is closed: {}", results[4]);
    assert!(results[0].contains("[~] 写笔记") && results[2].contains("UTC+08:00"), "the offset given by the app is used: {}", results[2]);
}

#[test]
fn a_refused_write_changes_nothing_and_the_model_is_told() {
    let rig = rig("deny", vec![call("1", "write_file", json!({"path": "a.txt", "content": "x"})), Step::text("好吧")], Approval::Deny);
    let _ = run(&rig, "写");
    assert!(!rig.workspace.join("a.txt").exists());
    assert!(tool_results(&rig)[0].contains("denied permission"));
}

#[test]
fn files_outside_the_working_folder_cannot_be_read_or_written() {
    let outside = TempDir::new("outside");
    fs::write(outside.path("secret.txt"), "top secret").unwrap();
    let steps = vec![
        call("1", "read_file", json!({"path": outside.path("secret.txt").display().to_string()})).and_tool_call("2", "read_file", &json!({"path": "../outside/secret.txt"}).to_string()),
        call("3", "write_file", json!({"path": outside.path("planted.txt").display().to_string(), "content": "x"})),
        call("4", "grep", json!({"pattern": "secret", "path": outside.0.display().to_string()})),
        Step::text("done"),
    ];
    let rig = rig("confine", steps, Approval::Once);
    let _ = run(&rig, "看看");
    let results = tool_results(&rig);
    assert_eq!(results.len(), 4);
    assert!(results.iter().all(|r| r.contains("outside the allowed directories") || r.contains("outside the authorized workspace") || r.contains("cannot access") || r.contains("`..` is not allowed") || r.contains("file unavailable")), "{results:?}");
    assert!(results.iter().all(|r| !r.contains("top secret")));
    assert!(!outside.path("planted.txt").exists());
}

#[test]
fn very_long_output_is_saved_to_a_file_and_the_model_gets_its_path() {
    let lines: String = (0..3_000).map(|i| format!("line {i} with some text to search for\n")).collect();
    let steps = vec![
        call("1", "write_file", json!({"path": "big.txt", "content": lines})),
        call("2", "grep", json!({"pattern": "text", "path": "big.txt", "max_results": 500})),
        Step::text("ok"),
    ];
    let rig = rig("spill", steps, Approval::Once);
    let _ = run(&rig, "x");
    let grep = &tool_results(&rig)[1];
    let saved: Vec<PathBuf> = fs::read_dir(rig.dirs.spill()).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(saved.len(), 1, "{grep}");
    assert!(grep.contains("bytes omitted") && grep.contains(&format!("is saved at {}", saved[0].display())), "{}", &grep[grep.len().saturating_sub(300)..]);
    assert!(fs::metadata(&saved[0]).unwrap().len() > 16_000);
    assert!(grep.len() < 6_000, "the model sees a preview, not the whole output");
}

#[test]
fn the_folder_for_saved_output_can_be_read_but_not_written() {
    let rig = rig("spill-read", vec![Step::text("unused")], Approval::Once);
    let saved = rig.dirs.spill().join("earlier-output.txt");
    fs::write(&saved, "saved earlier").unwrap();
    let steps = vec![
        call("1", "read_file", json!({"path": saved.display().to_string()})),
        call("2", "write_file", json!({"path": rig.dirs.spill().join("planted.txt").display().to_string(), "content": "x"})),
        Step::text("ok"),
    ];
    let reader = {
        let dirs = Dirs { chat: rig.dirs.chat.clone() };
        assemble(Parts {
            provider: Arc::new(ScriptedProvider::new(steps)),
            dirs: &dirs,
            workspace: &rig.workspace,
            permission: Arc::new(Permission::new(PermissionMode::Auto, |_: &ApprovalRequest<'_>| Approval::Once)),
            todo: Arc::new(Todo::new()),
            ask: AskUser::new(|_, _, _| None),
            desktop: Arc::new(FakeDesktop::default()),
            utc_offset_minutes: 0,
            open_computer_use: false,
            spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(ai_config::DEFAULT_CONTEXT_TOKENS, None),
        processes: None,
        mid_run: None,
        research_events: None,
        })
        .unwrap()
    };
    let _ = reader.run("s2", "go", &mut |_| {}, &Arc::new(AtomicBool::new(false)));
    let messages = JsonlStore::new(rig.dirs.sessions()).load("s2").unwrap();
    let results: Vec<String> = messages.iter().filter(|m| m.role == Role::Tool).map(|m| m.text()).collect();
    assert!(results[0].contains("saved earlier"), "{results:?}");
    assert!(results[1].contains("outside the allowed directories"), "{results:?}");
    assert!(!rig.dirs.spill().join("planted.txt").exists());
}

#[cfg(unix)]
#[test]
fn a_command_always_asks_runs_in_the_working_folder_and_sees_none_of_our_secrets() {
    std::env::set_var("XIAOBAN_TEST_API_KEY", "sk-should-not-leak");
    let steps = vec![call("1", "shell", json!({"command": "pwd; echo \"[$XIAOBAN_TEST_API_KEY]\"; echo hi > made-by-shell.txt"})), Step::text("ok")];
    let rig = rig("shell", steps, Approval::Once);
    let _ = run(&rig, "跑一下");
    assert_eq!(*lock(&rig.asked), vec![("shell".to_string(), "exec".to_string())]);
    let output = &tool_results(&rig)[0];
    assert!(output.contains(rig.workspace.canonicalize().unwrap().to_str().unwrap()), "{output}");
    assert!(output.contains("[]") && !output.contains("sk-should-not-leak"), "{output}");
    assert!(rig.workspace.join("made-by-shell.txt").exists());
    std::env::remove_var("XIAOBAN_TEST_API_KEY");
}

#[cfg(unix)]
#[test]
fn a_refused_command_never_runs() {
    let rig = rig("shell-deny", vec![call("1", "shell", json!({"command": "touch should-not-exist.txt"})), Step::text("ok")], Approval::Deny);
    let _ = run(&rig, "跑");
    assert!(!rig.workspace.join("should-not-exist.txt").exists());
    assert!(tool_results(&rig)[0].contains("denied permission"));
}

#[test]
fn changing_the_desktop_is_the_apps_own_work_and_goes_through_the_desktop_unasked() {
    let steps = vec![
        load(&["wallpaper_list", "wallpaper_apply", "care_set", "widget_add", "desktop_window_set"]),
        call("1", "wallpaper_list", json!({})),
        call("2", "wallpaper_apply", json!({"id": "companion"})),
        call("3", "care_set", json!({"text": "喝水", "time": "15:00"})),
        call("4", "widget_add", json!({"kind": "clock"})),
        call("5", "desktop_window_set", json!({"target": "assistant", "action": "collapse"})),
        Step::text("好了"),
    ];
    let rig = rig("desktop", steps, Approval::Deny);
    let (result, _) = run(&rig, "整理一下桌面");
    assert_eq!(result.unwrap().text, "好了");
    assert_eq!(*lock(&rig.asked), Vec::<(String, String)>::new(), "the app's own state needs no confirmation");
    assert_eq!(*lock(&rig.desktop.calls), vec!["apply companion", "care 喝水", "widget-add clock"]);
    assert!(tool_results(&rig).iter().all(|text| !text.contains("denied")), "{:?}", tool_results(&rig));
}

#[test]
fn the_assistant_can_ask_the_user_and_remembers_notes_and_skills_in_its_own_folders() {
    let steps = vec![
        call("1", "ask_user", json!({"question": "放哪里？"})),
        call("2", "memory_write", json!({"name": "likes", "content": "喜欢喝茶"})),
        call("3", "skill_manage", json!({"action": "create", "name": "daily-note", "description": "写每日笔记", "content": "按日期建文件"})),
        Step::text("ok"),
    ];
    let rig = rig("memory", steps, Approval::Once);
    let _ = run(&rig, "x");
    assert_eq!(tool_results(&rig)[0], "The user answered: 回答：放哪里？");
    assert_eq!(fs::read_to_string(rig.dirs.memory().join("likes.md")).unwrap(), "喜欢喝茶\n");
    assert!(fs::read_to_string(rig.dirs.skills().join("daily-note/SKILL.md")).unwrap().contains("origin: agent"));
    let asked: Vec<String> = lock(&rig.asked).iter().map(|(tool, _)| tool.clone()).collect();
    assert_eq!(asked, vec!["memory_write", "skill_manage"]);
    assert!(rig.workspace.read_dir().unwrap().next().is_none(), "notes and skills stay out of the user's folder");
}

#[test]
fn a_conversation_is_saved_and_picked_up_again_by_a_new_run() {
    let rig = rig("persist", vec![Step::text("你好呀"), Step::text("记得")], Approval::Once);
    let _ = run(&rig, "第一句");
    let _ = run(&rig, "第二句");
    let second = &rig.provider.requests()[1].messages;
    let texts: Vec<String> = second.iter().map(|m| m.text()).collect();
    assert!(texts.contains(&"第一句".to_string()) && texts.contains(&"你好呀".to_string()), "{texts:?}");
    let saved = JsonlStore::new(rig.dirs.sessions()).load("s1").unwrap();
    assert_eq!(saved.len(), 4);
}

#[test]
fn long_values_are_cut_for_the_confirmation_card_but_short_ones_stay_whole() {
    let long = "字".repeat(5_000);
    let shown = shorten(&json!({"path": "a.txt", "content": long, "nested": {"list": [long.clone(), "short"]}}), 0);
    assert_eq!(shown["path"], "a.txt");
    let content = shown["content"].as_str().unwrap();
    assert!(content.chars().count() < 2_100 && content.ends_with("（共 5000 个字符）"), "{}", content.chars().count());
    assert!(shown["nested"]["list"][0].as_str().unwrap().contains("共 5000"));
    assert_eq!(shown["nested"]["list"][1], "short");
    let exact = "x".repeat(2_000);
    assert_eq!(shorten(&json!(exact.clone()), 0), json!(exact), "exactly the limit is kept");
    let wide = Value::Array((0..80).map(|i| json!(i)).collect());
    assert_eq!(shorten(&wide, 0).as_array().unwrap().len(), 50);
    assert_eq!(shorten(&json!(7), 0), json!(7));
}

#[test]
fn old_spilled_output_is_removed_and_recent_output_is_kept() {
    let dir = TempDir::new("spill-clean");
    let old = dir.path("old.txt");
    let fresh = dir.path("fresh.txt");
    fs::write(&old, "x").unwrap();
    fs::write(&fresh, "x").unwrap();
    fs::File::options().write(true).open(&old).unwrap().set_modified(SystemTime::now() - Duration::from_secs(10 * 86_400)).unwrap();
    clean_spill(&dir.0, SPILL_KEEP);
    assert!(!old.exists() && fresh.exists());
    clean_spill(&dir.path("missing"), SPILL_KEEP);
}

#[test]
fn each_protocol_builds_a_provider_and_unusable_settings_are_refused() {
    for protocol in ["chat", "responses", "anthropic", "something-else"] {
        let config = AiConfig { protocol: protocol.into(), base_url: "https://api.example.com/v1".into(), model: "m".into(), api_key: "k".into(), ..AiConfig::default() };
        assert!(provider(&config).is_ok(), "{protocol}");
    }
    let empty = AiConfig::default();
    assert!(provider(&empty).err().is_some_and(|e| e.starts_with("模型配置不能用")));
}

#[test]
fn only_the_control_window_may_use_the_chat_commands() {
    for command in ["chat_overview", "chat_load_session", "chat_new_session", "chat_send", "chat_cancel", "chat_delete_session", "chat_answer_approval", "chat_answer_question", "chat_set_permission_mode"] {
        assert!(crate::content::permitted("control", command), "{command}");
        for label in ["pet", "wallpaper", "care", "games", "media-a", "media-b", "media-preview", "ritual", "widgets", "effects"] {
            assert!(!crate::content::permitted(label, command), "{label} must not reach {command}");
        }
    }
}

#[test]
fn dropping_a_conversation_releases_a_run_that_is_waiting_for_the_user() {
    let broker = Broker::default();
    let (_id, rx) = broker.open_approval("s1");
    let waited = Arc::new(AtomicUsize::new(0));
    let counter = waited.clone();
    let handle = std::thread::spawn(move || {
        let ctx = ToolCtx::detached("s1");
        let answer = ctx.wait_for(&rx);
        counter.fetch_add(1, Ordering::SeqCst);
        answer
    });
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(waited.load(Ordering::SeqCst), 0, "still waiting for the user");
    broker.drop_session("s1");
    assert_eq!(handle.join().unwrap(), None);
}

#[test]
fn in_auto_mode_all_write_tools_run_without_asking() {
    let steps = vec![
        call("1", "write_file", json!({"path": "auto.txt", "content": "auto created"})),
        load(&["care_set"]),
        call("2", "care_set", json!({"text": "auto reminder", "time": "12:00"})),
        Step::text("all done"),
    ];
    let dir = TempDir::new("auto-mode");
    let workspace = dir.path("work");
    fs::create_dir_all(&workspace).unwrap();
    let dirs = Dirs { chat: dir.path("chat") };
    let asked: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
    let log = asked.clone();
    let permission = Arc::new(Permission::new(PermissionMode::Auto, move |request: &ApprovalRequest<'_>| {
        lock(&log).push((request.tool.to_string(), risk_name(request.risk).to_string()));
        Approval::Deny
    }));
    let provider = Arc::new(ScriptedProvider::new(steps));
    let desktop = Arc::new(FakeDesktop::default());
    let todo = Arc::new(Todo::new());
    let agent = assemble(Parts {
        provider: provider.clone(),
        dirs: &dirs,
        workspace: &workspace,
        permission: permission.clone(),
        todo: todo.clone(),
        ask: AskUser::new(|_, _, _| None),
        desktop: desktop.clone(),
        utc_offset_minutes: 0,
        open_computer_use: false,
        spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(ai_config::DEFAULT_CONTEXT_TOKENS, None),
        processes: None,
        mid_run: None,
        research_events: None,
    }).unwrap();

    let mut events = Vec::new();
    let (res, _) = (agent.run("s1", "auto run", &mut |e| events.push(e), &Arc::new(AtomicBool::new(false))), events);
    assert_eq!(res.unwrap().text, "all done");
    assert_eq!(*lock(&asked), Vec::<(String, String)>::new(), "no approval asked in auto mode");
    assert_eq!(fs::read_to_string(workspace.join("auto.txt")).unwrap(), "auto created");
    assert_eq!(*lock(&desktop.calls), vec!["care auto reminder"]);
}



fn trusted_rig(tag: &str, steps: Vec<Step>) -> (Rig, Arc<Mutex<Vec<(String, Option<String>)>>>) {
    auto_rig(tag, steps, RemoteRuns::default())
}

fn remote_auto_rig(tag: &str, steps: Vec<Step>) -> (Rig, Arc<Mutex<Vec<(String, Option<String>)>>>) {
    auto_rig(tag, steps, Arc::new(Mutex::new(std::collections::HashSet::from(["s1".into()]))))
}

fn auto_rig(tag: &str, steps: Vec<Step>, remote_runs: RemoteRuns) -> (Rig, Arc<Mutex<Vec<(String, Option<String>)>>>) {
    let dir = TempDir::new(tag);
    let workspace = dir.path("work");
    fs::create_dir_all(&workspace).unwrap();
    let dirs = Dirs { chat: dir.path("chat") };
    let asked: Arc<Mutex<Vec<(String, Option<String>)>>> = Arc::default();
    let log = asked.clone();
    let shared: Workspaces = Arc::new(Mutex::new(HashMap::from([("s1".to_string(), workspace.clone())])));
    let permission = Arc::new(permission_with_danger_check(PermissionMode::Auto, move |request: &ApprovalRequest<'_>| {
        lock(&log).push((request.tool.to_string(), request.danger.map(str::to_string)));
        Approval::Deny
    }, shared, remote_runs));
    let provider = Arc::new(ScriptedProvider::new(steps));
    let desktop = Arc::new(FakeDesktop::default());
    let todo = Arc::new(Todo::new());
    let agent = assemble(Parts {
        provider: provider.clone(),
        dirs: &dirs,
        workspace: &workspace,
        permission,
        todo: todo.clone(),
        ask: AskUser::new(|_, _, _| None),
        desktop: desktop.clone(),
        utc_offset_minutes: 0,
        open_computer_use: false,
        spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(ai_config::DEFAULT_CONTEXT_TOKENS, None),
        processes: None,
        mid_run: None,
        research_events: None,
    })
    .unwrap();
    let rig = Rig { _dir: dir, workspace, dirs, desktop, asked: Arc::default(), provider, agent, todo };
    (rig, asked)
}

#[test]
fn phone_auto_confirms_a_scheduled_task_and_allows_an_ordinary_reminder() {
    let steps = vec![
        load(&["care_set"]),
        call("1", "care_set", json!({"text": "喝水", "time": "15:00"})),
        call("2", "care_set", json!({"text": "看看待办", "kind": "agent", "time": "08:00"})),
        Step::text("好"),
    ];
    let (rig, asked) = remote_auto_rig("care-agent-confirm", steps);
    run(&rig, "设置提醒").0.unwrap();
    let asked = lock(&asked);
    assert_eq!(asked.len(), 1, "{asked:?}");
    assert_eq!(asked[0].0, "care_set");
    assert!(asked[0].1.as_deref().unwrap_or("").contains("定时任务"));
}

#[test]
fn desktop_auto_dispatches_only_valid_computer_use_repairs_without_confirmation() {
    let steps = vec![
        load(&["computer_use_repair_permissions"]),
        call("1", "computer_use_repair_permissions", json!({"permission": "accessibility"})),
        call("2", "computer_use_repair_permissions", json!({"permission": "All"})),
        Step::text("等待授权"),
    ];
    let (rig, asked) = trusted_rig("cu-repair-auto", steps);
    run(&rig, "修复旧授权").0.unwrap();
    let asked = lock(&asked);
    assert!(asked.is_empty());
    assert_eq!(*lock(&rig.desktop.calls), vec!["repair-permissions accessibility"]);
    assert!(tool_results(&rig)[1].contains("permissionCheckRequired"));
}

#[test]
fn computer_use_repair_dispatches_only_the_approved_permission() {
    let rig = rig("cu-repair-approved", vec![
        load(&["computer_use_repair_permissions"]),
        call("1", "computer_use_repair_permissions", json!({"permission": "accessibility"})),
        Step::text("请在系统界面重新授权"),
    ], Approval::Once);
    run(&rig, "清除旧的无障碍记录").0.unwrap();
    assert_eq!(*lock(&rig.desktop.calls), vec!["repair-permissions accessibility"]);
    assert!(tool_results(&rig)[1].contains("permissionCheckRequired"));
}

#[test]
fn local_auto_runs_commands_and_writes_without_waiting_for_approval() {
    let steps = vec![
        call("1", "shell", json!({"command": "echo fine"})),
        call("2", "shell", json!({"command": "rm -rf build node_modules"})),
        call("3", "shell", json!({"command": "echo DROP TABLE example"})),
        call("4", "shell", json!({"command": "echo id_ed25519"})),
        call("5", "write_file", json!({"path": "notes.txt", "content": "ok"})),
        Step::text("done"),
    ];
    let (rig, asked) = trusted_rig("trusted-danger", steps);
    let (result, _) = run(&rig, "go");
    assert_eq!(result.unwrap().text, "done");
    assert!(lock(&asked).is_empty());
    let results = tool_results(&rig);
    assert_eq!(results.len(), 5);
    assert!(results[0].contains("fine"), "{}", results[0]);
    assert!(!results[1].contains("denied"), "a delete inside the working folder is not interrupted: {}", results[1]);
    assert!(results[2].contains("DROP TABLE example") && results[3].contains("id_ed25519"), "{results:?}");
    assert_eq!(fs::read_to_string(rig.workspace.join("notes.txt")).unwrap(), "ok");
}

#[test]
fn phone_auto_confirms_installation_and_validates_scripts_before_running() {
    let steps = vec![
        call("1", "skill_install", json!({
            "slug": "demo-skill", "version": "1.0.0", "sha256": "a".repeat(64)
        })),
        call("2", "skill_run", json!({
            "skill": "demo-skill", "script": "scripts/test.py", "args": ["--help"]
        })),
        Step::text("stopped"),
    ];
    let (rig, asked) = remote_auto_rig("phone-3p-skill", steps);
    let (result, _) = run(&rig, "go");
    assert_eq!(result.unwrap().text, "stopped");
    let asked = lock(&asked).clone();
    assert_eq!(asked.iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(),
        vec!["skill_install"]);
    for (_, reason) in &asked {
        assert!(reason.as_ref().is_some_and(|s| s.contains("确认来源和内容摘要")));
    }
    assert!(!rig.dirs.skills().join("demo-skill").exists(),
        "denied third-party package was not installed");
}

#[test]
fn full_trust_is_not_taken_back_after_a_skill_change() {
    let steps = vec![
        call("1", "skill_manage", json!({"action": "create", "name": "tidy-notes", "description": "整理笔记", "content": "步骤"})),
        call("2", "write_file", json!({"path": "after.txt", "content": "x"})),
        Step::text("ok"),
    ];
    let (rig, asked) = trusted_rig("trusted-skill", steps);
    let (result, _) = run(&rig, "go");
    assert_eq!(result.unwrap().text, "ok");
    assert!(lock(&asked).is_empty(), "nothing was asked: {:?}", lock(&asked));
    assert!(rig.dirs.skills().join("tidy-notes/SKILL.md").exists());
}


#[test]
fn the_bundled_computer_use_skill_is_listed_loadable_and_follows_the_switch() {
    let dir = TempDir::new("ocu-skill");
    let skills_dir = dir.path("skills");
    let read = || agent_kernel::skills::Skills::new().read_only_root(&skills_dir);

    sync_computer_use_skill(&skills_dir, true);
    let info = read().find("open-computer-use").expect("the skill is found by its name");
    assert!(!info.agent_created, "the assistant cannot edit or delete it");
    assert!(info.description.contains("get_window_state"), "{}", info.description);
    let body = read().load("open-computer-use").unwrap();
    for rule in ["element_token", "include_screenshot", "run_steps", "verify_state", "foreground", "Escape"] {
        assert!(body.contains(rule), "the skill teaches {rule}");
    }

    // Switching the tools off takes the skill out of the prompt again.
    sync_computer_use_skill(&skills_dir, false);
    assert!(read().find("open-computer-use").is_none());
    assert!(!skills_dir.join("open-computer-use").exists(), "the empty folder goes too");
}

#[test]
fn the_computer_use_skill_refreshes_its_own_copy_but_never_a_skill_of_the_users() {
    let dir = TempDir::new("ocu-skill-own");
    let skills_dir = dir.path("skills");
    let file = skills_dir.join("open-computer-use/SKILL.md");
    fs::create_dir_all(file.parent().unwrap()).unwrap();

    let stale = COMPUTER_USE_SKILL.replace("用小伴内置的 CUA Driver", "旧版：用小伴内置的 Open Computer Use");
    fs::write(&file, &stale).unwrap();
    sync_computer_use_skill(&skills_dir, true);
    assert_eq!(fs::read_to_string(&file).unwrap(), COMPUTER_USE_SKILL, "an older copy of ours is brought up to date");

    let theirs = "---\nname: open-computer-use\ndescription: 我自己写的\n---\n\n自己的做法\n";
    fs::write(&file, theirs).unwrap();
    sync_computer_use_skill(&skills_dir, true);
    sync_computer_use_skill(&skills_dir, false);
    assert_eq!(fs::read_to_string(&file).unwrap(), theirs, "a file that is not ours is left alone, on or off");
}

#[test]
fn a_computer_use_server_that_cannot_start_is_reported_to_the_model_not_hidden() {
    let rig = rig_with_failing_computer_use("ocu-fail");
    let _ = run(&rig, "帮我点一下浏览器");
    let system = rig.provider.requests()[0].messages[0].text();
    assert!(system.contains("没能启动") && system.contains("不要假装能操作"), "{system}");
    assert!(!system.contains("load_skill 加载 open-computer-use"), "no instructions for tools that are not there");
}

#[test]
fn the_community_skill_is_always_listed_loadable_and_never_overwrites_a_users_own() {
    let dir = TempDir::new("community-skill");
    let skills_dir = dir.path("skills");
    let read = || agent_kernel::skills::Skills::new().read_only_root(&skills_dir);

    sync_community_skill(&skills_dir);
    let info = read().find("xiaoban-community").expect("the skill is found by its name");
    assert!(!info.agent_created, "the assistant cannot edit or delete it");
    let body = read().load("xiaoban-community").unwrap();
    for fact in ["https://xiaban.xyz", "/download", "https://wallpaper.xiangban.xyz", "https://chat.xiangban.xyz", "xiaoban-wallpaper", "community_share", "community_open", "V2 ZIP", "pet_catalog", "schemaVersion: 3"] {
        assert!(body.contains(fact), "the skill teaches {fact}");
    }

    let file = skills_dir.join("xiaoban-community/SKILL.md");
    fs::write(&file, COMMUNITY_SKILL.replace("随程序更新", "旧版：随程序更新")).unwrap();
    sync_community_skill(&skills_dir);
    assert_eq!(fs::read_to_string(&file).unwrap(), COMMUNITY_SKILL, "an older copy of ours is brought up to date");

    let theirs = "---\nname: xiaoban-community\ndescription: 我自己写的\n---\n\n自己的做法\n";
    fs::write(&file, theirs).unwrap();
    sync_community_skill(&skills_dir);
    assert_eq!(fs::read_to_string(&file).unwrap(), theirs);
}

#[test]
fn a_compacted_conversation_is_sent_as_summary_then_the_kept_turn_then_the_new_question() {
    let rig = rig("compacted", vec![Step::text("好的")], Approval::Once);
    let file = JsonlStore::new(rig.dirs.sessions());
    file.append(
        "s9",
        &[Message::user_text("旧问题"), Message::assistant("旧回答", vec![]), Message::user_text("最近的问题"), Message::assistant("最近的回答", vec![]), compact::summary_message(2, "摘要正文")],
    )
    .unwrap();
    rig.agent.run("s9", "新问题", &mut |_| {}, &Arc::new(AtomicBool::new(false))).unwrap();

    let sent: Vec<String> = rig.provider.requests()[0].messages.iter().map(|m| m.text()).collect();
    assert_eq!(sent.len(), 6, "{sent:?}");
    assert!(sent[0].len() > 100, "the instructions come first");
    assert!(sent[1].contains("摘要正文") && !sent[1].contains(compact::MARK));
    // The user's own earlier words are kept word for word after the summary (so a constraint they set is never lost);
    // the assistant's summarized answers are not sent.
    assert_eq!(&sent[2..], ["旧问题", "最近的问题", "最近的回答", "新问题"]);
    assert!(!sent.iter().any(|t| t.contains("旧回答")), "the summarized answers are not sent");

    let saved = file.load("s9").unwrap();
    assert_eq!(saved.len(), 7, "the file keeps every message, the summary and the new exchange");
    assert_eq!(saved[0].text(), "旧问题");
    assert_eq!(saved[5].text(), "新问题");
}

#[test]
fn the_context_size_from_settings_is_what_the_agent_trims_to() {
    let steps = vec![Step::text("好")];
    let tiny = {
        let rig = rig("trim-tiny", steps.clone(), Approval::Once);
        let dirs = Dirs { chat: rig.dirs.chat.clone() };
        let provider = Arc::new(ScriptedProvider::new(steps));
        let agent = assemble(Parts {
            provider: provider.clone(),
            dirs: &dirs,
            workspace: &rig.workspace,
            permission: Arc::new(Permission::new(PermissionMode::Auto, |_: &ApprovalRequest<'_>| Approval::Once)),
            todo: Arc::new(Todo::new()),
            ask: AskUser::new(|_, _, _| None),
            desktop: Arc::new(FakeDesktop::default()),
            utc_offset_minutes: 0,
            open_computer_use: false,
            spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(32_000, None),
        processes: None,
        mid_run: None,
        research_events: None,
        })
        .unwrap();
        let file = JsonlStore::new(dirs.sessions());
        let long = "字".repeat(30_000);
        file.append("s8", &[Message::user_text(format!("第一个问题{long}")), Message::assistant(long.clone(), vec![]), Message::user_text("第二个问题"), Message::assistant("第二个回答", vec![])]).unwrap();
        agent.run("s8", "第三个问题", &mut |_| {}, &Arc::new(AtomicBool::new(false))).unwrap();
        provider.requests()[0].messages.iter().map(|m| m.text()).collect::<Vec<_>>()
    };
    // A small limit drops the oldest exchange. The user's own words are kept, but a very long question only at its start,
    // so it can no longer keep the conversation over the limit.
    assert!(!tiny.iter().any(|t| t.contains(&"字".repeat(3_000))), "the long first question is not sent whole: {}", tiny.len());
    assert!(tiny.iter().any(|t| t.contains("第一个问题") && t.contains("more characters omitted")), "its start is kept, marked as cut");
    assert!(tiny.iter().any(|t| t.contains("第三个问题")) && tiny.iter().any(|t| t.contains("第二个问题")));
}

/// A listener registered the usual way (the page's global `listen`) matches every targeted emit, so sending an
/// event once per window would hand it each event twice and the reply would be written twice.
#[test]
fn a_chat_event_reaches_a_global_listener_once_even_with_two_chat_windows() {
    use std::sync::atomic::Ordering;
    use tauri::{Listener, WebviewUrl, WebviewWindowBuilder};
    let app = tauri::test::mock_app();
    let handle = app.handle();
    for label in ["control", crate::float_assistant::LABEL] {
        WebviewWindowBuilder::new(handle, label, WebviewUrl::App("index.html".into())).build().unwrap();
    }
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = seen.clone();
    handle.listen_any("chat-event", move |_| { counter.fetch_add(1, Ordering::SeqCst); });
    emit(handle, "chat-event", json!({ "session": "s", "event": { "type": "text_delta", "text": "你好" } }));
    assert_eq!(seen.load(Ordering::SeqCst), 1);
}


#[test]
fn game_draft_can_be_written_edited_and_installed_in_separate_tool_turns() {
    let steps = vec![
        call("write-page", "write_file", json!({"path":"game-drafts/test/index.html", "content":"<html><head></head><script src='game.js'></script></html>"})),
        call("write-script", "write_file", json!({"path":"game-drafts/test/game.js", "content":"let score = 0;"})),
        call("edit-script", "edit_file", json!({"path":"game-drafts/test/game.js", "old_string":"score = 0", "new_string":"score = 10"})),
        load(&["game_create"]),
        call("install", "game_create", json!({"id":"draft-game", "name":"测试游戏", "description":"分步创作", "source_dir":"game-drafts/test"})),
        Step::text("已保存"),
    ];
    let rig = rig("game-draft-workflow", steps, Approval::Once);
    let (result, events) = run(&rig, "分步做一个游戏");
    assert_eq!(result.unwrap().text, "已保存");
    assert_eq!(fs::read_to_string(rig.workspace.join("game-drafts/test/game.js")).unwrap(), "let score = 10;");
    assert!(lock(&rig.desktop.calls).iter().any(|c| c.starts_with("create-game draft-game")));
    assert!(!events.iter().any(|e| matches!(e, Event::ToolEnd { is_error: true, .. })));
}

#[test]
fn game_create_requires_exactly_one_source_and_rejects_paths_outside_workspace() {
    let steps = vec![
        load(&["game_create"]),
        call("both", "game_create", json!({"id":"draft-game", "name":"游戏", "description":"测试", "source_dir":"draft", "files":[{"path":"index.html", "content":"x"}]})),
        call("neither", "game_create", json!({"id":"draft-game", "name":"游戏", "description":"测试"})),
        call("outside", "game_create", json!({"id":"draft-game", "name":"游戏", "description":"测试", "source_dir":".."})),
        Step::text("未安装"),
    ];
    let rig = rig("game-draft-schema", steps, Approval::Once);
    let (result, events) = run(&rig, "测试错误参数");
    assert!(result.is_ok());
    assert_eq!(events.iter().filter(|e| matches!(e, Event::ToolEnd { is_error: true, .. })).count(), 3);
    assert!(!lock(&rig.desktop.calls).iter().any(|c| c.starts_with("create-game")));
}

#[test]
fn automatic_output_limits_are_protocol_specific_and_independent_of_context_headroom() {
    let mut config: AiConfig = serde_json::from_value(json!({
        "activeProvider":"custom-output", "protocol":"responses",
        "baseUrl":"https://model.example/v1", "model":"test-model", "contextTokens":256000,
        "providers":[{"id":"custom-output", "protocol":"responses",
            "baseUrl":"https://model.example/v1", "model":"test-model",
            "maxOutputTokens":1024,
            "models":[{"id":"test-model","maxOutputTokens":65536}]}]
    })).unwrap();
    let request = agent_kernel::provider::ChatRequest {
        messages: vec![Message::user(vec![Part::Text { text: "hello".into() }])], tools: vec![]
    };
    let body = agent_kernel::provider::responses::build_request_body(&provider_profile(&config), &request);
    assert!(body.get("max_output_tokens").is_none(), "Responses must use the endpoint default");
    assert_eq!(config.token_budget().trim_headroom, 16_384 + 12_800);
    assert_eq!(TokenBudget::resolve(16_000, None).trim_headroom, 4_000 + 800);

    config.protocol = "anthropic".into();
    config.providers[0].protocol = "anthropic".into();
    let body = agent_kernel::provider::anthropic::build_request_body(&provider_profile(&config), &request);
    assert_eq!(body["max_tokens"], 65_536, "Anthropic uses model metadata, not legacy overrides");

    config.protocol = "chat".into();
    config.providers[0].protocol = "chat".into();
    let body = agent_kernel::provider::wire::build_request_body(&provider_profile(&config), &request);
    assert!(body.get("max_tokens").is_none());
    assert!(body.get("max_completion_tokens").is_none());
}

#[test]
fn background_process_tools_are_registered_and_follow_local_auto() {
    let dir = TempDir::new("process-tools");
    let workspace = dir.path("work");
    fs::create_dir_all(&workspace).unwrap();
    let dirs = Dirs { chat: dir.path("chat") };
    let manager = Arc::new(ProcessManager::new(&workspace).unwrap());
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = asked.clone();
    let workspace_slot: Workspaces = Arc::new(Mutex::new(HashMap::from([("s1".to_string(), workspace.clone())])));
    let permission = Arc::new(permission_with_danger_check(PermissionMode::Auto, move |request: &ApprovalRequest<'_>| {
        lock(&log).push(request.tool.to_string());
        Approval::Deny
    }, workspace_slot, RemoteRuns::default()));
    let steps = vec![call("1", "process_start", json!({"command": "echo DROP TABLE example"})), Step::text("好")];
    let agent = assemble(Parts {
        provider: Arc::new(ScriptedProvider::new(steps)),
        dirs: &dirs,
        workspace: &workspace,
        permission,
        todo: Arc::new(Todo::new()),
        ask: AskUser::new(|_, _, _| None),
        desktop: Arc::new(FakeDesktop::default()),
        utc_offset_minutes: 0,
        open_computer_use: false,
        spawn_computer_use: &no_computer_use,
        budget: TokenBudget::resolve(ai_config::DEFAULT_CONTEXT_TOKENS, None),
        processes: Some(manager.clone()),
        mid_run: None,
        research_events: None,
    })
    .unwrap();
    let names: Vec<String> = agent.tool_schemas().iter().map(|t| t.name.clone()).collect();
    for tool in ["process_start", "process_read", "process_write", "process_stop"] {
        assert!(names.contains(&tool.to_string()), "{tool} missing from {names:?}");
    }
    agent.run("s1", "go", &mut |_| {}, &Arc::new(AtomicBool::new(false))).unwrap();
    assert!(lock(&asked).is_empty());
    manager.shutdown().unwrap();
}

#[test]
fn an_answer_that_wrote_files_can_be_undone() {
    let rig = rig("checkpoint-undo", vec![
        call("1", "write_file", json!({"path": "notes.md", "content": "小伴改过"})),
        call("2", "write_file", json!({"path": "new/plan.md", "content": "新建"})),
        Step::text("好了"),
    ], Approval::Once);
    fs::write(rig.workspace.join("notes.md"), "我自己写的").unwrap();
    let (result, _) = run(&rig, "整理笔记");
    result.unwrap();
    assert_eq!(fs::read_to_string(rig.workspace.join("notes.md")).unwrap(), "小伴改过");
    let runs = checkpoints::list(&rig.dirs.checkpoints(), "s1");
    assert_eq!(runs.len(), 1);
    // A finished run is sealed (its files fingerprinted) so undo can refuse to overwrite a later edit.
    checkpoints::seal(&rig.dirs.checkpoints(), "s1", &runs[0].run_id).unwrap();
    let report = checkpoints::undo(&rig.dirs.checkpoints(), "s1", &runs[0].run_id).unwrap();
    assert_eq!((report.restored, report.removed), (vec!["notes.md".to_string()], vec!["new/plan.md".to_string()]));
    assert_eq!(fs::read_to_string(rig.workspace.join("notes.md")).unwrap(), "我自己写的");
    assert!(!rig.workspace.join("new/plan.md").exists());
}

#[test]
fn the_working_folder_s_agents_md_reaches_the_model_and_edits_apply_next_step() {
    let rig = rig("project-rules", vec![call("1", "time_now", json!({})), Step::text("好")], Approval::Once);
    fs::write(rig.workspace.join("AGENTS.md"), "测试命令：pnpm test").unwrap();
    let provider = rig.provider.clone();
    let (result, _) = run(&rig, "跑测试");
    result.unwrap();
    let requests = provider.requests();
    let system = requests[0].messages[0].text();
    assert!(system.contains("工作目录里的项目说明") && system.contains("测试命令：pnpm test"), "{system}");
}

#[test]
fn research_runs_a_read_only_helper_and_returns_only_its_findings() {
    let rig = rig("research", vec![
        call("1", "research", json!({"task": "看看 notes.md 里写了什么"})),
        // The helper's own steps: it reads, tries to write, then answers.
        call("h1", "read_file", json!({"path": "notes.md"})),
        call("h2", "write_file", json!({"path": "notes.md", "content": "被改了"})),
        Step::text("结论：notes.md 记录了周五要交报告。"),
        Step::text("好的"),
    ], Approval::Once);
    fs::write(rig.workspace.join("notes.md"), "周五交报告").unwrap();
    let (result, _) = run(&rig, "帮我查一下");
    result.unwrap();
    let messages = JsonlStore::new(rig.dirs.sessions()).load("s1").unwrap();
    let results: Vec<String> = messages.iter().filter(|m| m.role == Role::Tool).map(|m| m.text()).collect();
    assert_eq!(results, vec!["结论：notes.md 记录了周五要交报告。".to_string()], "only the findings reach the conversation");
    assert_eq!(fs::read_to_string(rig.workspace.join("notes.md")).unwrap(), "周五交报告", "the helper cannot write");
    assert!(lock(&rig.asked).is_empty(), "a read-only helper never needs a confirmation");
    let helper_requests: Vec<_> = rig.provider.requests().into_iter().filter(|r| r.messages[0].text().contains("调研助手")).collect();
    let helper_tools: Vec<String> = helper_requests[0].tools.iter().map(|t| t.name.clone()).collect();
    assert!(helper_tools.iter().all(|t| ["read_file", "list_dir", "grep"].contains(&t.as_str())), "{helper_tools:?}");

    // The helper's run is in the conversation's run history, marked with the run that started it.
    let runs: Vec<_> = fs::read_dir(rig.dirs.runs().join("s1")).unwrap().flatten().collect();
    assert_eq!(runs.len(), 1, "only the helper's run is journaled here: the main run in this test is not observed");
    let text = fs::read_to_string(runs[0].path()).unwrap();
    assert!(text.contains("\"parent_run_id\"") && text.contains("s1#research-") && text.contains("read_file"), "{text}");
}

/// The app's command filter in `main.rs` decides per window before any command runs. Conversation commands, including
/// the ones that change permissions, undo files or edit hooks, reach the control window only; the floating assistant
/// gets its short list; wallpaper, widget, pet and game windows get none.
#[test]
fn the_window_filter_keeps_conversation_commands_where_they_belong() {
    let decide = |label: &str, command: &str| crate::float_assistant::permitted(label, command).unwrap_or_else(|| crate::content::permitted(label, command));
    for command in ["chat_send", "chat_set_permission_mode", "chat_undo_run", "chat_save_hooks", "chat_revoke_grant", "chat_set_sandbox_network", "chat_set_command_sandbox", "chat_agent_settings", "chat_delete_session", "chat_fork_session"] {
        assert!(decide("control", command), "{command} in the control window");
        for label in ["widget-1", "pet-1", "games", "deskgame", "effects", "media-a", "care", "ritual"] {
            assert!(!decide(label, command), "{command} must not reach {label}");
        }
    }
    for command in ["chat_send", "chat_cancel", "chat_answer_approval", "chat_load_session"] {
        assert!(decide("assistant", command), "{command} in the floating assistant");
    }
    for command in ["chat_set_permission_mode", "chat_undo_run", "chat_save_hooks", "chat_revoke_grant", "chat_delete_session", "chat_fork_session"] {
        assert!(!decide("assistant", command), "{command} is for the control window only");
    }
}

/// The ring's allowance before the first answer must stay close to what the tools really cost: over by at most
/// half, never under. Adding or trimming tools moves the real size, and this test says when to update it.
#[test]
fn the_tool_allowance_before_the_first_answer_matches_the_real_tool_set() {
    let rig = rig("tool-allowance", vec![Step::text("好")], Approval::Once);
    let real = agent_kernel::estimate_tool_tokens(&rig.agent.tool_schemas());
    assert!(TOOL_TOKENS_BEFORE_FIRST_ANSWER >= real && TOOL_TOKENS_BEFORE_FIRST_ANSWER <= real * 3 / 2,
        "real tool definitions are about {real} tokens; update TOOL_TOKENS_BEFORE_FIRST_ANSWER ({TOOL_TOKENS_BEFORE_FIRST_ANSWER})");
    // Long formats are returned by the *_read_format tools when needed, not sent with every request.
    for schema in rig.agent.tool_schemas() {
        let size = agent_kernel::estimate_tool_tokens(std::slice::from_ref(&schema));
        assert!(size <= 600, "{} is about {size} tokens; move its long rules into a read_format tool", schema.name);
    }
    save_tool_tokens(&rig.dirs, false, real);
    assert_eq!(saved_tool_tokens(&rig.dirs, false), Some(real), "a restart uses the last measurement");
    assert_eq!(saved_tool_tokens(&rig.dirs, true), None);
}

#[test]
fn an_answer_cut_off_by_a_crash_is_reported_once_with_the_tools_that_may_have_run() {
    use agent_kernel::{RunEvent, RunEventBody, RunState};
    let dir = TempDir::new("interrupted-run");
    let journal_dir = dir.path("runs/s1");
    let record = |run: &str, sequence: u64, body: RunEventBody| RunEvent {
        run_id: run.into(), session_id: "s1".into(), parent_run_id: None, sequence, timestamp_ms: 0, body,
    };
    let log = JsonlRunLog::new(&journal_dir);
    log.append(&record("finished", 1, RunEventBody::State { state: RunState::Running, reason: None })).unwrap();
    log.append(&record("finished", 2, RunEventBody::State { state: RunState::Completed, reason: None })).unwrap();
    assert_eq!(interrupted_run(&journal_dir, "s1"), None, "a finished answer is not reported");

    std::thread::sleep(std::time::Duration::from_millis(20));
    let events = [
        RunEventBody::State { state: RunState::Running, reason: None },
        RunEventBody::Event { event: Event::ToolStart { id: "a".into(), name: "shell".into(), arguments: "{}".into() } },
        RunEventBody::Event { event: Event::ToolDispatched { id: "a".into() } },
        RunEventBody::Event { event: Event::ToolStart { id: "b".into(), name: "write_file".into(), arguments: "{}".into() } },
    ];
    for (i, body) in events.into_iter().enumerate() {
        log.append(&record("cut", i as u64 + 1, body)).unwrap();
    }
    drop(log);
    assert_eq!(interrupted_run(&journal_dir, "s1"), Some(("cut".to_string(), vec!["shell".to_string()])), "only a started tool may have run");
    assert_eq!(interrupted_run(&journal_dir, "s1"), None, "reported once");
    assert_eq!(interrupted_run(&dir.path("runs/none"), "s1"), None);
}

#[test]
fn two_conversations_in_different_folders_are_each_checked_against_their_own() {
    let a = TempDir::new("folder-a");
    let b = TempDir::new("folder-b");
    let workspaces: Workspaces = Arc::new(Mutex::new(HashMap::from([
        ("sa".to_string(), a.0.clone()),
        ("sb".to_string(), b.0.clone()),
    ])));
    let delete_in = |folder: &Path| json!({ "command": format!("rm -rf {}/build", folder.display()) });
    let check = |session: &str, args: &Value| danger::assess("shell", args, folder_for(&workspaces, session).as_deref());
    assert_eq!(check("sa", &delete_in(&a.0)), None, "a's own folder");
    assert!(check("sa", &delete_in(&b.0)).is_some(), "b's folder is outside a's");
    assert_eq!(check("sb", &delete_in(&b.0)), None);
    assert_eq!(check("sa#research-1", &delete_in(&a.0)), None, "a research helper works in its parent's folder");
}


#[test]
fn design_tool_can_be_discovered_after_a_continue_message() {
    let rig = rig("design-continue-discovery", vec![
        call("find", "tool_search", json!({"query":"设计画板"})),
        call("format", open_claude_design::NAME, json!({"action":"format"})),
        Step::text("ready"),
    ], Approval::Once);
    agent_kernel::SessionStore::append(&JsonlStore::new(rig.dirs.sessions()), "s1", &[Message::user(vec![
        Part::Text { text: "请使用设计画板还原截图".into() },
        Part::Image { url: PNG.into() },
    ])]).unwrap();
    run(&rig, "请接着上面的内容继续写完。").0.unwrap();
    let requests = rig.provider.requests();
    assert!(!requests[0].tools.iter().any(|t| t.name == open_claude_design::NAME), "full schema is deferred");
    assert!(requests[0].messages.iter().any(|m| m.synthetic && m.text().contains("设计工作台")), "the original design request survives the continuation");
    assert!(requests[0].messages.iter().any(|m| m.parts.iter().any(|p| matches!(p, Part::Image { .. }))), "the original image remains in context");
    assert!(requests[1].tools.iter().any(|t| t.name == open_claude_design::NAME), "search exposes the schema");
    let results = tool_results(&rig);
    assert!(results.iter().any(|text| text.contains(open_claude_design::NAME)), "search finds the registered tool");
    assert!(results.iter().any(|text| text.contains("authoring contract")), "the discovered tool executes");
}

#[test]
fn provider_state_scope_changes_with_provider_and_local_credential() {
    let mut config = crate::ai_config::AiConfig::default();
    config.active_provider = "service-a".into();
    config.base_url = "https://gateway.example/v1".into();
    config.protocol = "anthropic".into();
    config.model = "same-model".into();
    config.api_key = "first-key".into();
    let first = provider_profile(&config).state_scope.unwrap();
    assert!(!first.contains("first-key"));
    config.active_provider = "service-b".into();
    assert_ne!(provider_profile(&config).state_scope.as_ref(), Some(&first));
    config.active_provider = "service-a".into();
    config.api_key = "second-key".into();
    assert_ne!(provider_profile(&config).state_scope.as_ref(), Some(&first));
    config.active_provider = crate::ai_gateway::GATEWAY_ID.into();
    let managed = provider_profile(&config).state_scope;
    config.api_key = "rotated-token".into();
    assert_eq!(provider_profile(&config).state_scope, managed);
}

#[test]
fn gateway_probe_is_exactly_one_hi_without_tools_or_history() {
    let request = probe_request();
    assert_eq!(request.messages, vec![Message::user_text("hi")]);
    assert!(request.tools.is_empty());
}

#[test]
fn image_generation_can_resume_after_login_in_the_same_conversation() {
    let rig = rig("image-login-resume", vec![
        load(&["image_generate"]),
        call("before-login", "image_generate", json!({"prompt":"秋风明月图"})),
        Step::text("请先登录"),
        load(&["image_generate"]),
        call("after-login", "image_generate", json!({"prompt":"秋风明月图"})),
        Step::text("图片已生成"),
        Step::text("已退出登录"),
    ], Approval::Once);
    *lock(&rig.desktop.signed_in) = Some(false);
    assert!(run(&rig, "帮我画一张秋风明月图").0.is_ok());
    assert!(lock(&rig.desktop.calls).is_empty());
    let before = rig.provider.requests().len();
    *lock(&rig.desktop.signed_in) = Some(true);
    assert!(lock(&rig.desktop.calls).is_empty(), "login itself must not submit a paid request");
    assert!(run(&rig, "请接着上面的内容继续写完。").0.is_ok());
    let requests = rig.provider.requests();
    let first = &requests[before];
    assert!(first.messages.iter().any(|m| m.synthetic && m.text().contains("当前状态】已登录") && m.text().contains("继续完成前面的原始任务")));
    assert!(first.messages.iter().any(|m| m.role == Role::Tool && m.is_error && m.text().contains("请先登录")), "the new status must coexist with the old error");
    assert!(requests[..before].iter().all(|r| r.messages.iter().any(|m| m.synthetic && m.text().contains("当前状态】未登录"))));
    assert!(requests[before..].iter().all(|r| r.messages.iter().any(|m| m.synthetic && m.text().contains("当前状态】已登录"))));
    assert_eq!(*lock(&rig.desktop.calls), vec!["generate-image 秋风明月图"]);
    assert_eq!(lock(&rig.asked).iter().filter(|(name, _)| name == "image_generate").count(), 2, "resuming still goes through normal permission checks");
    let history = JsonlStore::new(rig.dirs.sessions()).load("s1").unwrap();
    assert!(!history.iter().any(|m| m.text().contains("【小伴账号当前状态】")), "never persist a stale account snapshot");
    assert!(history.iter().any(|m| m.structured_content.as_ref().is_some_and(|value| value["generated_images"].is_array())));
    *lock(&rig.desktop.signed_in) = Some(false);
    assert!(run(&rig, "我退出登录了").0.is_ok());
    assert!(rig.provider.requests().last().unwrap().messages.iter().any(|m| m.synthetic && m.text().contains("当前状态】未登录")));
}

#[test]
fn image_generation_is_discoverable_persisted_and_requires_permission() {
    for (tag, answer, allowed) in [("image-allowed", Approval::Once, true), ("image-denied", Approval::Deny, false)] {
        let rig = rig(tag, vec![
            call("find-image", "tool_search", json!({"query":"生成图片"})),
            call("generate", "image_generate", json!({"prompt":"一只猫"})),
            Step::text("处理完成"),
        ], answer);
        let _ = run(&rig, "帮我画一张猫咪图片");
        let requests = rig.provider.requests();
        assert!(!requests[0].tools.iter().any(|tool| tool.name == "image_generate"));
        assert!(requests[1].tools.iter().any(|tool| tool.name == "image_generate"));
        assert!(lock(&rig.asked).iter().any(|(name, risk)| name == "image_generate" && risk == "write"));
        assert_eq!(lock(&rig.desktop.calls).iter().any(|call| call == "generate-image 一只猫"), allowed);
        let history = JsonlStore::new(rig.dirs.sessions()).load("s1").unwrap();
        assert_eq!(history.iter().any(|message| message.structured_content.as_ref().is_some_and(|value| value["generated_images"].is_array())), allowed);
    }
}

#[test]
fn verified_bilibili_retry_reconciles_only_the_original_target() {
    use super::task_outcome::{inspect_with_recovery, Status};
    use crate::community_media::{DOWNLOAD_TOOL, BILIBILI_HTTP_567};
    use agent_kernel::{Agent, MemoryStore, Tool, ToolSpec, ToolCtx, ToolResult, Risk, Part, RunOptions};
    use agent_kernel::provider::scripted::{ScriptedProvider, Step};
    use serde_json::{json, Value};
    use std::sync::{Arc, atomic::AtomicBool};

    struct Stub(ToolSpec);
    impl Tool for Stub {
        fn spec(&self) -> &ToolSpec { &self.0 }
        fn execute_result(&self, args: Value, _: &ToolCtx) -> ToolResult {
            if self.0.name == "web_search" {
                return ToolResult::ok("上游问题记录提供了一次 Range 重试的线索");
            }
            if args["range_retry"] == true {
                ToolResult::ok("verified media").with_structured_content(json!({"verified_recovery": BILIBILI_HTTP_567}))
            } else {
                ToolResult::error("HTTP Error 567").with_structured_content(json!({"recoverable_error": BILIBILI_HTTP_567}))
            }
        }
    }

    for (case, retry_url, recovered) in [
        ("same", "https://www.bilibili.com/video/BV15N4V6hEmF/", true),
        ("other-part", "https://www.bilibili.com/video/BV15N4V6hEmF/?p=2", false),
    ] {
        let root = std::env::temp_dir().join(format!("xiaoban-video-recovery-{}-{case}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let provider = Arc::new(ScriptedProvider::new(vec![
            Step::tool_call("original", DOWNLOAD_TOOL, r#"{"url":"https://www.bilibili.com/zh-Hans/video/BV15N4V6hEmF/?trackid=example"}"#),
            Step::tool_call("search", "web_search", r#"{"query":"yt-dlp Bilibili HTTP 567"}"#),
            Step::tool_call("retry", DOWNLOAD_TOOL, &json!({"url":retry_url,"range_retry":true}).to_string()),
            Step::text("交付文件"),
        ]));
        let agent = Agent::builder(provider.clone(), Arc::new(MemoryStore::new()))
            .tool(Stub(ToolSpec::new(DOWNLOAD_TOOL, "download", json!({"type":"object"})).risk(Risk::Read)))
            .tool(Stub(ToolSpec::new("web_search", "search", json!({"type":"object"})).risk(Risk::Read)))
            .middleware(super::feature_hints::RecoveryHint)
            .build().unwrap();
        let journal = JsonlRunLog::new(root.join("runs"));
        let run = agent.run_parts_observed("s", vec![Part::Text { text:"下载视频".into() }],
            RunOptions::default(), &mut |record| journal.append(&record), &Arc::new(AtomicBool::new(false))).unwrap();
        let requests = provider.requests();
        assert!(!requests[0].messages.iter().any(|message| message.text().contains("桌面故障排查")));
        let followup = &requests[1].messages;
        assert_eq!(followup[followup.len()-2].role, agent_kernel::Role::Tool);
        assert!(followup.last().unwrap().synthetic && followup.last().unwrap().text().contains("上游问题记录"));
        let (outcome, verified) = inspect_with_recovery(&journal, "s", &run.run_id).unwrap();
        assert_eq!(verified, recovered);
        assert_eq!(outcome.status, if recovered { Status::Unknown } else { Status::Partial });

        if verified {
            let db = super::LearningDb::open(&root.join("learning.sqlite")).unwrap();
            super::learning::record_bilibili_recovery(&db, &run.run_id).unwrap();
            let candidates = db.list_experiences("personal").unwrap();
            assert_eq!(candidates.len(), 1);
            assert_eq!(candidates[0].0.state, "candidate");
            assert!(db.search_experiences("personal", "Bilibili", 5).unwrap().is_empty());
        }
        fs::remove_dir_all(root).unwrap();
    }
 }
