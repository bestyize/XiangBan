mod auth;
mod config;
mod db;
#[cfg(test)]
mod tests;

use auth::{ActorIdentity, JwksVerifier};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use config::AppConfig;
use db::{CreatePollInput, StoreError, VoteStore};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

pub struct AppState {
    pub config: AppConfig,
    pub store: VoteStore,
    pub verifier: JwksVerifier,
}

#[derive(Deserialize)]
struct ListPollsQuery {
    #[serde(default = "default_view")]
    view: String,
    #[serde(default)]
    q: String,
    #[serde(default = "default_sort")]
    sort: String,
}

fn default_view() -> String {
    "all".to_string()
}

fn default_sort() -> String {
    "featured".to_string()
}

#[derive(Deserialize)]
struct PollDetailQuery {
    #[serde(default = "default_comment_sort")]
    comment_sort: String,
}

fn default_comment_sort() -> String {
    "likes".to_string()
}

#[derive(Deserialize)]
struct CastVoteBody {
    choice: Value,
}

#[derive(Deserialize)]
struct AddOptionBody {
    label: String,
}

#[derive(Deserialize)]
struct AddCommentBody {
    text: String,
    quote: Option<String>,
}

#[derive(Deserialize)]
struct CreateProposalBody {
    title: String,
    #[serde(default)]
    desc: String,
}

fn map_err(err: StoreError) -> (StatusCode, Json<Value>) {
    match err {
        StoreError::BadRequest(msg) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": true, "code": "bad_request", "message": msg })),
        ),
        StoreError::Unauthorized(msg) => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": true, "code": "unauthorized", "message": msg })),
        ),
        StoreError::Forbidden(msg) => (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": true, "code": "forbidden", "message": msg })),
        ),
        StoreError::NotFound(msg) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": true, "code": "not_found", "message": msg })),
        ),
        StoreError::Internal(msg) => {
            tracing::error!(error = %msg, "store error");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": true, "code": "internal_error", "message": "服务暂时不可用，请稍后重试" })),
            )
        }
    }
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok", "service": "server-vote" }))
}

async fn api_config(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "public_base_url": state.config.public_base_url,
        "account_api_base": state.config.account_api_base,
        "account_client_id": state.config.account_client_id,
    }))
}

async fn list_polls(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Query(q): Query<ListPollsQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items = state
        .store
        .list_polls(&actor.voter_key, &q.view, &q.q, &q.sort)
        .map_err(map_err)?;
    Ok(Json(json!({ "items": items })))
}

async fn get_poll(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
    Query(q): Query<PollDetailQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let poll = state
        .store
        .get_poll_detail(&id, &actor.voter_key, &q.comment_sort)
        .map_err(map_err)?;
    Ok(Json(json!({ "poll": poll })))
}

async fn create_poll(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Json(body): Json<CreatePollInput>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let author = actor
        .display_name
        .as_deref()
        .unwrap_or(if actor.is_logged_in() { "相伴用户" } else { "社区成员" });
    let poll = state
        .store
        .create_poll(body, author, actor.uid, &actor.voter_key)
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "poll": poll }))))
}

async fn cast_vote(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
    Query(q): Query<PollDetailQuery>,
    Json(body): Json<CastVoteBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let poll = state
        .store
        .cast_vote(
            &id,
            &actor.voter_key,
            actor.is_logged_in(),
            body.choice,
            &q.comment_sort,
        )
        .map_err(map_err)?;
    Ok(Json(json!({ "poll": poll })))
}

async fn add_option(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
    Query(q): Query<PollDetailQuery>,
    Json(body): Json<AddOptionBody>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let poll = state
        .store
        .add_custom_option(
            &id,
            &actor.voter_key,
            actor.is_logged_in(),
            &body.label,
            &q.comment_sort,
        )
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "poll": poll }))))
}

async fn toggle_poll_like(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (likes, liked) = state
        .store
        .toggle_poll_like(&id, &actor.voter_key)
        .map_err(map_err)?;
    Ok(Json(json!({ "likes": likes, "liked": liked })))
}

async fn add_comment(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
    Json(body): Json<AddCommentBody>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let author = actor
        .display_name
        .as_deref()
        .unwrap_or(if actor.is_logged_in() { "相伴用户" } else { "访客" });
    let comment = state
        .store
        .add_comment(&id, author, actor.uid, body.quote, &body.text)
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "comment": comment }))))
}

async fn toggle_comment_like(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (likes, liked) = state
        .store
        .toggle_comment_like(&id, &actor.voter_key)
        .map_err(map_err)?;
    Ok(Json(json!({ "likes": likes, "liked": liked })))
}

async fn list_proposals(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items = state
        .store
        .list_proposals(&actor.voter_key)
        .map_err(map_err)?;
    Ok(Json(json!({ "items": items })))
}

async fn create_proposal(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Json(body): Json<CreateProposalBody>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let author = actor
        .display_name
        .as_deref()
        .unwrap_or(if actor.is_logged_in() { "相伴用户" } else { "社区投稿" });
    let proposal = state
        .store
        .create_proposal(&body.title, &body.desc, author, actor.uid, &actor.voter_key)
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "proposal": proposal }))))
}

async fn toggle_proposal_upvote(
    State(state): State<Arc<AppState>>,
    actor: ActorIdentity,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (votes, upvoted) = state
        .store
        .toggle_proposal_upvote(&id, &actor.voter_key)
        .map_err(map_err)?;
    Ok(Json(json!({ "votes": votes, "upvoted": upvoted })))
}

async fn api_not_found() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": true, "code": "not_found", "message": "接口不存在" })),
    )
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let api = Router::new()
        .route("/config", get(api_config))
        .route("/polls", get(list_polls).post(create_poll))
        .route("/polls/{id}", get(get_poll))
        .route("/polls/{id}/vote", post(cast_vote))
        .route("/polls/{id}/options", post(add_option))
        .route("/polls/{id}/like", post(toggle_poll_like))
        .route("/polls/{id}/comments", post(add_comment))
        .route("/comments/{id}/like", post(toggle_comment_like))
        .route("/proposals", get(list_proposals).post(create_proposal))
        .route("/proposals/{id}/upvote", post(toggle_proposal_upvote))
        .fallback(api_not_found);

    let index_file = state.config.web_dir.join("index.html");
    let static_service = ServeDir::new(&state.config.web_dir).fallback(ServeFile::new(index_file));

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::HeaderName::from_static("x-visitor-id"),
            header::HeaderName::from_static("x-user-name"),
        ]);

    Router::new()
        .route("/health", get(health))
        .nest("/api", api)
        .fallback_service(static_service)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "server_vote=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = AppConfig::from_env();
    let db_path = config.data_dir.join("vote.db");
    let store = VoteStore::open(&db_path).expect("初始化投票数据库失败");
    let verifier = JwksVerifier::new(
        config.account_issuer.clone(),
        config.account_jwks_url.clone(),
        config.account_client_id.clone(),
        &config.account_extra_clients,
    );

    let addr = config.listen_addr.clone();
    let state = Arc::new(AppState {
        config,
        store,
        verifier,
    });

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("绑定监听地址失败");
    tracing::info!(listen = %addr, db = %db_path.display(), "server-vote started");
    axum::serve(listener, app).await.expect("HTTP 服务运行异常");
}
