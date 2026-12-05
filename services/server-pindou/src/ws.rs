//! 多人拼豆实时 WebSocket 房间中继与持久化快照。

use crate::{
    db::{AppendRoomOp, RoomStateUpdate},
    AppState,
};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::{broadcast, Mutex, RwLock};
use uuid::Uuid;

const CHANNEL_CAPACITY: usize = 256;

#[derive(Debug, Clone)]
struct RelayEnvelope {
    conn_id: Uuid,
    payload: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedBoardState {
    #[serde(default)]
    cells: HashMap<String, String>,
    #[serde(default)]
    cell_actors: HashMap<String, String>,
}

#[derive(Debug, Clone)]
struct RoomMemoryState {
    host_id: String,
    board_mode: String,
    pattern_id: Option<String>,
    title: String,
    require_approval: bool,
    locked: bool,
    rev: i64,
    board: PersistedBoardState,
}

impl Default for RoomMemoryState {
    fn default() -> Self {
        Self {
            host_id: String::new(),
            board_mode: "official".to_string(),
            pattern_id: None,
            title: "多人拼豆房间".to_string(),
            require_approval: true,
            locked: false,
            rev: 0,
            board: PersistedBoardState::default(),
        }
    }
}

pub struct RoomHub {
    tx: broadcast::Sender<RelayEnvelope>,
    state: Mutex<RoomMemoryState>,
}

#[derive(Default)]
pub struct RoomHubManager {
    rooms: RwLock<HashMap<String, Arc<RoomHub>>>,
}

impl RoomHubManager {
    pub fn new() -> Self {
        Self::default()
    }

    async fn get_or_load(&self, room_code: &str, app: &AppState) -> Arc<RoomHub> {
        {
            let guard = self.rooms.read().await;
            if let Some(hub) = guard.get(room_code) {
                return hub.clone();
            }
        }

        let mut initial = RoomMemoryState {
            title: format!("拼豆房间 {room_code}"),
            ..Default::default()
        };
        if let Ok(Some(record)) = app.store.load_room(room_code) {
            initial.host_id = record.host_id;
            initial.board_mode = record.board_mode;
            initial.pattern_id = record.pattern_id;
            initial.title = record.title;
            initial.require_approval = record.require_approval;
            initial.locked = record.locked;
            initial.rev = record.rev;
            if let Ok(board) = serde_json::from_str::<PersistedBoardState>(&record.state_json) {
                initial.board = board;
            }
        }

        let mut guard = self.rooms.write().await;
        guard
            .entry(room_code.to_string())
            .or_insert_with(|| {
                let (tx, _) = broadcast::channel(CHANNEL_CAPACITY);
                Arc::new(RoomHub {
                    tx,
                    state: Mutex::new(initial),
                })
            })
            .clone()
    }

    async fn cleanup_if_empty(&self, room_code: &str) {
        let mut guard = self.rooms.write().await;
        if let Some(hub) = guard.get(room_code) {
            if hub.tx.receiver_count() == 0 {
                guard.remove(room_code);
            }
        }
    }
}

pub async fn ws_room_handler(
    ws: WebSocketUpgrade,
    Path(room_code): Path<String>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let code = room_code.trim().to_string();
    if code.is_empty()
        || code.len() > 32
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": true, "code": "bad_request", "message": "房间号格式无效" })),
        ));
    }

    Ok(ws.on_upgrade(move |socket| handle_socket(socket, code, state)))
}

async fn handle_socket(socket: WebSocket, room_code: String, state: Arc<AppState>) {
    let conn_id = Uuid::new_v4();
    let hub = state.rooms.get_or_load(&room_code, &state).await;
    let mut rx = hub.tx.subscribe();

    let (mut sender, mut receiver) = socket.split();

    let send_task = tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(env) => {
                    if env.conn_id == conn_id {
                        continue;
                    }
                    if sender.send(Message::Text(env.payload.into())).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        match msg {
            Message::Text(text) => {
                let text_str = text.as_str();
                if let Some(out_payload) = process_packet(&room_code, text_str, &hub, &state).await
                {
                    let _ = hub.tx.send(RelayEnvelope {
                        conn_id,
                        payload: out_payload,
                    });
                }
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) => {}
        }
    }

    send_task.abort();
    drop(hub);
    state.rooms.cleanup_if_empty(&room_code).await;
}

async fn process_packet(
    room_code: &str,
    raw_text: &str,
    hub: &RoomHub,
    app: &AppState,
) -> Option<String> {
    let mut packet: Value = serde_json::from_str(raw_text).ok()?;
    let obj = packet.as_object_mut()?;
    let msg_type = obj.get("type").and_then(Value::as_str)?.to_string();

    if !matches!(
        msg_type.as_str(),
        "hello"
            | "join-request"
            | "join-pending"
            | "join-approved"
            | "join-rejected"
            | "place"
            | "erase"
            | "cursor"
            | "sticker"
            | "iron-start"
            | "clear-board"
            | "revert-actor"
            | "room-policy"
            | "peer-kicked"
            | "sync-snapshot"
            | "bye"
    ) {
        return None;
    }

    let sender_id = obj
        .get("senderId")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();

    match msg_type.as_str() {
        "place" => {
            if let (Some(col), Some(row), Some(color_key)) = (
                obj.get("col").and_then(Value::as_i64),
                obj.get("row").and_then(Value::as_i64),
                obj.get("colorKey").and_then(Value::as_str),
            ) {
                let mut st = hub.state.lock().await;
                let cell_key = format!("{col},{row}");
                st.board.cells.insert(cell_key.clone(), color_key.to_string());
                st.board.cell_actors.insert(cell_key, sender_id.clone());
                let state_json =
                    serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
                let op = AppendRoomOp {
                    room_code: room_code.to_string(),
                    host_id: st.host_id.clone(),
                    board_mode: st.board_mode.clone(),
                    pattern_id: st.pattern_id.clone(),
                    title: st.title.clone(),
                    require_approval: st.require_approval,
                    locked: st.locked,
                    actor_id: sender_id,
                    op_type: "place".to_string(),
                    col: Some(col),
                    row: Some(row),
                    color_key: Some(color_key.to_string()),
                    state_json,
                };
                if let Ok(rev) = app.store.append_room_op(&op) {
                    st.rev = rev;
                    obj.insert("rev".to_string(), json!(rev));
                }
            }
        }
        "erase" => {
            if let (Some(col), Some(row)) = (
                obj.get("col").and_then(Value::as_i64),
                obj.get("row").and_then(Value::as_i64),
            ) {
                let mut st = hub.state.lock().await;
                let cell_key = format!("{col},{row}");
                st.board.cells.remove(&cell_key);
                st.board.cell_actors.remove(&cell_key);
                let state_json =
                    serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
                let op = AppendRoomOp {
                    room_code: room_code.to_string(),
                    host_id: st.host_id.clone(),
                    board_mode: st.board_mode.clone(),
                    pattern_id: st.pattern_id.clone(),
                    title: st.title.clone(),
                    require_approval: st.require_approval,
                    locked: st.locked,
                    actor_id: sender_id,
                    op_type: "erase".to_string(),
                    col: Some(col),
                    row: Some(row),
                    color_key: None,
                    state_json,
                };
                if let Ok(rev) = app.store.append_room_op(&op) {
                    st.rev = rev;
                    obj.insert("rev".to_string(), json!(rev));
                }
            }
        }
        "clear-board" => {
            let mut st = hub.state.lock().await;
            st.board.cells.clear();
            st.board.cell_actors.clear();
            let state_json = serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
            let op = AppendRoomOp {
                room_code: room_code.to_string(),
                host_id: st.host_id.clone(),
                board_mode: st.board_mode.clone(),
                pattern_id: st.pattern_id.clone(),
                title: st.title.clone(),
                require_approval: st.require_approval,
                locked: st.locked,
                actor_id: sender_id,
                op_type: "clear-board".to_string(),
                col: None,
                row: None,
                color_key: None,
                state_json,
            };
            if let Ok(rev) = app.store.append_room_op(&op) {
                st.rev = rev;
                obj.insert("rev".to_string(), json!(rev));
            }
        }
        "revert-actor" => {
            if let Some(target_actor) = obj
                .get("actorId")
                .or_else(|| obj.get("targetId"))
                .and_then(Value::as_str)
            {
                let mut st = hub.state.lock().await;
                let keys_to_remove: Vec<String> = st
                    .board
                    .cell_actors
                    .iter()
                    .filter(|(_, owner)| owner.as_str() == target_actor)
                    .map(|(k, _)| k.clone())
                    .collect();
                for k in keys_to_remove {
                    st.board.cell_actors.remove(&k);
                    st.board.cells.remove(&k);
                }
                let state_json =
                    serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
                let op = AppendRoomOp {
                    room_code: room_code.to_string(),
                    host_id: st.host_id.clone(),
                    board_mode: st.board_mode.clone(),
                    pattern_id: st.pattern_id.clone(),
                    title: st.title.clone(),
                    require_approval: st.require_approval,
                    locked: st.locked,
                    actor_id: sender_id,
                    op_type: "revert-actor".to_string(),
                    col: None,
                    row: None,
                    color_key: Some(target_actor.to_string()),
                    state_json,
                };
                if let Ok(rev) = app.store.append_room_op(&op) {
                    st.rev = rev;
                    obj.insert("rev".to_string(), json!(rev));
                }
            }
        }
        "sync-snapshot" => {
            let mut st = hub.state.lock().await;
            apply_room_meta_from_packet(&mut st, obj, &sender_id);
            if let Some(cells_obj) = obj.get("cells").and_then(Value::as_object) {
                st.board.cells.clear();
                for (k, v) in cells_obj {
                    if let Some(color_key) = v.as_str() {
                        st.board.cells.insert(k.clone(), color_key.to_string());
                    }
                }
            }
            let state_json = serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
            let op = AppendRoomOp {
                room_code: room_code.to_string(),
                host_id: st.host_id.clone(),
                board_mode: st.board_mode.clone(),
                pattern_id: st.pattern_id.clone(),
                title: st.title.clone(),
                require_approval: st.require_approval,
                locked: st.locked,
                actor_id: sender_id,
                op_type: "sync-snapshot".to_string(),
                col: None,
                row: None,
                color_key: None,
                state_json,
            };
            if let Ok(rev) = app.store.append_room_op(&op) {
                st.rev = rev;
                obj.insert("rev".to_string(), json!(rev));
            }
        }
        "hello" | "room-policy" | "join-approved" => {
            let mut st = hub.state.lock().await;
            apply_room_meta_from_packet(&mut st, obj, &sender_id);
            let pattern_token = obj
                .get("patternToken")
                .and_then(Value::as_str)
                .map(str::to_string);
            let state_json = serde_json::to_string(&st.board).unwrap_or_else(|_| "{}".to_string());
            let update = RoomStateUpdate {
                room_code: room_code.to_string(),
                host_id: st.host_id.clone(),
                board_mode: st.board_mode.clone(),
                pattern_id: st.pattern_id.clone(),
                pattern_token,
                title: st.title.clone(),
                require_approval: st.require_approval,
                locked: st.locked,
                state_json,
            };
            if let Ok(saved) = app.store.save_room_state(&update) {
                st.rev = saved.rev;
                obj.insert("rev".to_string(), json!(saved.rev));
            }
        }
        _ => {}
    }

    serde_json::to_string(&packet).ok()
}

fn apply_room_meta_from_packet(
    st: &mut RoomMemoryState,
    obj: &serde_json::Map<String, Value>,
    sender_id: &str,
) {
    if obj.get("role").and_then(Value::as_str) == Some("host") && !sender_id.is_empty() {
        st.host_id = sender_id.to_string();
    }
    if let Some(bm) = obj.get("boardMode").and_then(Value::as_str) {
        if matches!(bm, "official" | "free" | "photo") {
            st.board_mode = bm.to_string();
        }
    }
    if let Some(pid) = obj.get("patternId") {
        st.pattern_id = pid.as_str().map(str::to_string);
    }
    if let Some(req_appr) = obj.get("requireApproval").and_then(Value::as_bool) {
        st.require_approval = req_appr;
    }
    if let Some(locked) = obj.get("locked").and_then(Value::as_bool) {
        st.locked = locked;
    }
}
