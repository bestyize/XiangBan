//! Desktop adapter for the built-in design tool. Preview content never receives IPC.
use open_claude_design::{Project, Store};
use serde_json::{json,Value};
use std::{collections::BTreeMap,fs,io::Read};
use tauri::{Emitter,Manager};
use tauri_plugin_dialog::DialogExt;

pub fn store(app:&tauri::AppHandle)->Result<Store,String>{Ok(Store::new(crate::storage::root(app)?.join("data-library/files")))}
fn guard(window:&tauri::WebviewWindow)->Result<(),String>{if window.label()=="control"||crate::design_window::project_id(window.label()).is_some(){Ok(())}else{Err("请在主窗口编辑设计稿".into())}}
pub fn saved(app:&tauri::AppHandle,p:&Project)->Result<(),String>{
    crate::data_library::upsert_design(app,p)?;
    let mut row=open_claude_design::summary(p);row["detached"]=json!(app.get_webview_window(&crate::design_window::label(&p.id)).is_some());let _=app.emit("design-changed",row);Ok(())
}
fn payload(p:Project)->Value{json!({"bindingIssues":open_claude_design::binding_issues(&p),"project":p,"origin":if cfg!(windows){"http://design-preview.localhost"}else{"design-preview://localhost"}})}
#[tauri::command]
pub fn design_list(app:tauri::AppHandle,window:tauri::WebviewWindow,session:String,query:Option<String>)->Result<Vec<Value>,String>{guard(&window)?;let s=store(&app)?;let active=s.active(&session);Ok(s.search(&session,query.as_deref().unwrap_or(""),None,None)?.iter().map(|p|{let mut row=open_claude_design::summary(p);row["active"]=json!(active.as_deref()==Some(p.id.as_str()));row["detached"]=json!(app.get_webview_window(&crate::design_window::label(&p.id)).is_some());row}).collect())}
#[tauri::command]
pub fn design_link(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,session:String)->Result<Value,String>{
    guard(&window)?;let p=store(&app)?.link(&id,&session)?;saved(&app,&p)?;Ok(payload(p))
}
#[tauri::command]
pub fn design_create(app:tauri::AppHandle,window:tauri::WebviewWindow,session:String)->Result<Value,String>{
    guard(&window)?;let s=store(&app)?;let p=s.create("未命名设计稿".into(),&session,json!({"v":3,"boards":{"Main.dc.html":{"title":"首页","w":390,"h":844,"x":0,"y":0}},"order":["Main.dc.html"]}),BTreeMap::from([("Main.dc.html".into(),"<x-dc><main>告诉小伴你的设计需求</main></x-dc>".into())]))?;
    let mut p=p;p.status=open_claude_design::ProjectStatus::Draft;let rev=p.revision;let p=s.save(p,rev)?;saved(&app,&p)?;Ok(payload(p))
}
#[tauri::command]
pub fn design_copy(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,session:String)->Result<Value,String>{
    crate::design_window::guard(&window,&id)?;let p=store(&app)?.copy(&id,&session,None)?;saved(&app,&p)?;
    if crate::design_window::project_id(window.label()).is_some(){crate::present_control(&app)?;let _=app.emit_to("control","design-open",json!({"id":p.id,"session":session}));}
    Ok(payload(p))
}
#[tauri::command]
pub fn design_read(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String)->Result<Value,String>{crate::design_window::guard(&window,&id)?;let s=store(&app)?;let p=s.load(&id)?;let mut result=payload(p.clone());
    match s.draft(&id) {
        Ok(Some(draft)) if draft.files!=p.files||draft.canvas!=p.canvas||draft.title!=p.title => {
            result["bindingIssues"]=json!(open_claude_design::binding_issues(&draft));
            result["draft"]=json!(draft);
        }
        Err(e) => result["draftError"]=json!(format!("恢复草稿损坏，已打开最后保存版本：{e}")),
        _ => ()
    }
    Ok(result)}
#[tauri::command]
pub fn design_draft_save(app:tauri::AppHandle,window:tauri::WebviewWindow,project:Project)->Result<(),String>{crate::design_window::guard(&window,&project.id)?;store(&app)?.save_draft(&project)}
#[tauri::command]
pub fn design_draft_clear(app:tauri::AppHandle,window:tauri::WebviewWindow,project:Project)->Result<(),String>{crate::design_window::guard(&window,&project.id)?;store(&app)?.clear_draft(&project)}
#[tauri::command]
pub fn design_save(app:tauri::AppHandle,window:tauri::WebviewWindow,project:Project,expected_revision:u64)->Result<Value,String>{
    crate::design_window::guard(&window,&project.id)?;if project.revision!=expected_revision{return Err("保存版本不匹配，请先刷新".into());}
    let p=store(&app)?.save(project,expected_revision)?;saved(&app,&p)?;Ok(payload(p))
}
#[tauri::command]
pub fn design_view_save(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,view:Value)->Result<(),String>{
    crate::design_window::guard(&window,&id)?;store(&app)?.save_view(&id,"view.json",&view)
}
#[tauri::command]
pub fn design_view_read(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String)->Result<Value,String>{
    crate::design_window::guard(&window,&id)?;Ok(store(&app)?.read_view(&id,"view.json")?.unwrap_or(Value::Null))
}
#[tauri::command]
pub fn design_play_review(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, revision: u64, step: Option<usize>, passed: Option<bool>) -> Result<open_claude_design::PlayReview, String> {
    crate::design_window::guard(&window, &id)?;
    let store = store(&app)?;
    match (step, passed) {
        (Some(step), Some(passed)) => {
            let review = store.mark_play_step(&id, revision, step, passed)?;
            let _ = app.emit("design-play-reviewed", &id);
            Ok(review)
        }
        (None, None) => store.play_review(&store.load(&id)?),
        _ => Err("验收操作缺少步骤或结果".into()),
    }
}
#[tauri::command]
pub fn design_history(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String)->Result<Vec<Value>,String>{crate::design_window::guard(&window,&id)?;Ok(store(&app)?.history(&id)?.iter().map(open_claude_design::summary).collect())}
#[tauri::command]
pub fn design_restore(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,revision:u64,expected_revision:u64)->Result<Value,String>{
    crate::design_window::guard(&window,&id)?;let s=store(&app)?;let p=s.history(&id)?.into_iter().find(|p|p.revision==revision).ok_or("这个版本已经不在了")?;
    let p=s.save(p,expected_revision)?;saved(&app,&p)?;Ok(payload(p))
}
#[tauri::command]
pub async fn design_export(window:tauri::WebviewWindow,id:String,format:String,project:Option<Project>,rendered:Option<open_claude_design::rendered_export::RenderedExport>)->Result<Option<String>,String>{
    crate::design_window::guard(&window,&id)?;let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{
        let export_revision=rendered.as_ref().map(|r|r.revision);
        let (title,ext,bytes)=if format=="original" {
            let (name,bytes)=store(&app)?.original(&id)?;
            let ext=if name.to_ascii_lowercase().ends_with(".zip"){"zip"}else{"html"};
            (name.rsplit_once('.').map(|(stem,_)|stem).unwrap_or(&name).to_string(),ext,bytes)
        }else{
        let saved=store(&app)?.load(&id)?;
        if rendered.as_ref().is_some_and(|r|r.revision!=saved.revision){return Err("设计稿已更新，请重新导出".into());}
        let p=project.unwrap_or(saved);if p.id!=id{return Err("设计稿编号不一致".into());}open_claude_design::validate(&p)?;
        let mut title=p.title.clone();
        let (ext,bytes)=match format.as_str(){"zip"=>("zip",open_claude_design::archive::to_zip(&p)?),"html"=>("html",open_claude_design::archive::standalone(&p)?.into_bytes()),"md"=>("md",open_claude_design::archive::markdown(&p)?.into_bytes()),"png"|"pdf"|"pptx"|"fig"=>{
            let rendered=rendered.ok_or("缺少渲染结果")?;
            if let Some(file)=&rendered.file {if !p.files.contains_key(file)||!file.ends_with(".dc.html"){return Err("导出画板不存在".into());}title=format!("{}-{}",p.title,file.rsplit('/').next().unwrap_or(file).trim_end_matches(".dc.html"));}
            (match format.as_str(){"png"=>"png","pdf"=>"pdf","pptx"=>"pptx",_=>"fig"},open_claude_design::rendered_export::decode(&format,&rendered.data)?)
        },_=>return Err("不支持的导出格式".into())};
        (title,ext,bytes)
        };
        let name=title.chars().filter(|c|!"/\\:*?\"<>|".contains(*c)&&!c.is_control()).collect::<String>();
        let Some(file)=app.dialog().file().set_parent(&window).set_title("导出设计稿").set_file_name(format!("{name}.{ext}")).add_filter("设计稿",&[ext]).blocking_save_file() else{return Ok(None)};
        if let Some(revision)=export_revision {if store(&app)?.load(&id)?.revision!=revision{return Err("设计稿已更新，请重新导出".into());}}
        let path=file.into_path().map_err(|_|"请选择本机文件")?;fs::write(&path,bytes).map_err(|e|e.to_string())?;Ok(Some(path.display().to_string()))
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub async fn design_import(window:tauri::WebviewWindow,session:String)->Result<Option<Value>,String>{
    guard(&window)?;let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().set_parent(&window).set_title("导入设计稿").add_filter("设计源包或画板",&["zip","html"]).blocking_pick_file()else{return Ok(None)};
        let path=file.into_path().map_err(|_|"请选择本机文件")?;
        let mut bytes=Vec::new();fs::File::open(&path).map_err(|e|e.to_string())?.read_to_end(&mut bytes).map_err(|e|e.to_string())?;
        let (canvas,files)=if path.extension().and_then(|e|e.to_str()).is_some_and(|e|e.eq_ignore_ascii_case("zip")) {open_claude_design::archive::from_zip(&bytes)?}else{
            let source=std::str::from_utf8(&bytes).map_err(|_|"HTML 需要使用 UTF-8 编码")?;
            open_claude_design::html_import::from_html(source)?
        };
        let title=path.file_stem().and_then(|s|s.to_str()).unwrap_or("导入设计稿").chars().take(120).collect();
        let filename=path.file_name().and_then(|s|s.to_str()).unwrap_or("import.html");
        let p=store(&app)?.import(title,&session,canvas,files,&bytes,filename)?;saved(&app,&p)?;Ok(Some(payload(p)))
    }).await.map_err(|e|e.to_string())?
}
fn decode(s:&str)->Option<String>{let b=s.as_bytes();let(mut i,mut out)=(0,Vec::new());while i<b.len(){if b[i]==b'%'{out.push(u8::from_str_radix(std::str::from_utf8(b.get(i+1..i+3)?).ok()?,16).ok()?);i+=3;}else{out.push(b[i]);i+=1;}}String::from_utf8(out).ok()}
/// This CSP applies only to the opaque preview origin, never the privileged control UI.
pub fn csp(asset_root:Option<&str>)->String{
    let assets=asset_root.unwrap_or("");let connect=asset_root.unwrap_or("'none'");
    format!("default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data: blob: {assets}; font-src data: https://fonts.gstatic.com {assets}; media-src data: blob: {assets}; connect-src {connect}; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
}
pub fn serve(app:&tauri::AppHandle,request:tauri::http::Request<Vec<u8>>)->tauri::http::Response<Vec<u8>>{
    let mut preview_assets=None;
    let result=(||->Result<(Vec<u8>,String),String>{
        let path=decode(request.uri().path()).ok_or("路径编码无效")?;let mut parts=path.trim_start_matches('/').splitn(3,'/');
        let id=parts.next().ok_or("缺少 id")?;let revision=parts.next().ok_or("缺少版本")?.parse::<u64>().map_err(|_|"版本无效")?;let name=parts.next().ok_or("缺少画板")?;
        if let Some(asset)=name.strip_prefix("_asset/"){
            let bytes=store(app)?.read_asset(id,revision,asset)?;
            let mime=open_claude_design::assets::mime(&bytes).ok_or("预览资源类型无效")?.to_string();
            return Ok((bytes,mime));
        }
        let origin=if cfg!(windows){"http://design-preview.localhost"}else{"design-preview://localhost"};
        let asset_root=format!("{origin}/{id}/{revision}/_asset/");
        let p=store(app)?.preview_project(id,revision,&asset_root)?;
        preview_assets=Some(asset_root);
        if !p.files.contains_key(name){return Err("设计文件不存在".into());}if !name.ends_with(".dc.html"){return Err("此预览仅允许画板".into());}
        Ok((open_claude_design::archive::preview_in_project(&p,name)?.into_bytes(),"text/html; charset=utf-8".into()))
    })();
    let (status,body,mime)=match result{Ok((b,mime))=>(200,b,mime),Err(e)=>(400,format!("<!doctype html><meta charset=utf-8><p>预览未就绪：{}</p>",e.replace('&',"&amp;").replace('<',"&lt;")).into_bytes(),"text/html; charset=utf-8".into())};
    tauri::http::Response::builder().status(status).header("Content-Type",mime).header("Access-Control-Allow-Origin","*").header("Content-Security-Policy",csp(preview_assets.as_deref())).header("X-Content-Type-Options","nosniff").header("Referrer-Policy","no-referrer").header("Cache-Control","no-store").body(body).unwrap_or_default()
}

pub fn removed(app:&tauri::AppHandle,id:&str)->Result<(),String>{crate::data_library::forget_design(app,id)?;let _=app.emit("design-deleted",json!({"id":id}));Ok(())}
