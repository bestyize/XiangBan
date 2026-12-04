// 豆豆工坊 - 双人联机协作与本地搭子体验模块（纯 ES Module，零外部依赖）

export const COOP_STICKERS = [
  '👏 太稳了！',
  '🎨 我拼右半边',
  '✨ 这颗放这里',
  '🔥 准备熨烫！',
  '💛 合作愉快',
  '👀 等我一下',
];

const CURSOR_THROTTLE_MS = 60;
const MAX_MESSAGES = 20;
const DEMO_MIN_INTERVAL_MS = 850;
const DEMO_MAX_INTERVAL_MS = 1350;
const DEMO_STICKER_INTERVAL = 6;
const CHANNEL_PREFIX = 'xb-perler-coop-';

function createPeerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `peer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export class CoopSession {
  constructor({
    roomCode,
    role = 'host',
    selfName = '我',
    selfColor = '#E66858',
    wsUrl = '',
    onEvent = () => {},
  } = {}) {
    this.roomCode = roomCode ? String(roomCode) : generateRoomCode();
    this.role = role;
    this.selfId = createPeerId();
    this.selfName = selfName;
    this.selfColor = selfColor;
    this.wsUrl = typeof wsUrl === 'string' ? wsUrl : '';
    this._onEvent = typeof onEvent === 'function' ? onEvent : () => {};

    this.connected = false;
    this.transport = 'local';
    this.peerOnline = false;
    this.peerName = '等待搭子加入';
    this.peerColor = '#4B8FD9';
    this.peerCursor = null;
    this.myBeads = 0;
    this.peerBeads = 0;
    this.demoActive = false;
    this.messages = [];

    this._channel = null;
    this._ws = null;
    this._lastCursorSentAt = 0;
    this._cursorThrottleTimer = null;
    this._pendingCursor = null;
    this._demoTimer = null;
    this._demoPlacements = 0;
    this._demoStickerIndex = 0;
  }

  _emit(type, payload) {
    try {
      this._onEvent(type, payload);
    } catch {
      // 忽略外部回调异常，保持会话稳定
    }
  }

  _getStatusPayload() {
    return {
      roomCode: this.roomCode,
      role: this.role,
      connected: this.connected,
      transport: this.transport,
      peerOnline: this.peerOnline,
      peerName: this.peerName,
      peerColor: this.peerColor,
    };
  }

  _pushMessage(entry) {
    this.messages.push(entry);
    if (this.messages.length > MAX_MESSAGES) {
      this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    }
  }

  _makePacket(payload) {
    return {
      ...payload,
      roomCode: this.roomCode,
      senderId: this.selfId,
      name: this.selfName,
      color: this.selfColor,
      role: this.role,
      sentAt: Date.now(),
    };
  }

  _broadcast(payload) {
    const packet = this._makePacket(payload);

    if (this._channel) {
      try {
        this._channel.postMessage(packet);
      } catch {
        // 通道已关闭时忽略
      }
    }

    if (this._ws && this._ws.readyState === 1) {
      try {
        this._ws.send(JSON.stringify(packet));
      } catch {
        // WebSocket 发送失败时忽略
      }
    }
  }

  _updateTransportState() {
    const wsOpen = Boolean(this._ws && this._ws.readyState === 1);
    if (wsOpen) {
      this.transport = 'websocket';
      this.connected = true;
    } else if (this._channel) {
      this.transport = 'broadcast';
      this.connected = true;
    } else {
      this.transport = 'local';
      this.connected = false;
    }
    this._emit('status', this._getStatusPayload());
  }

  _handleIncoming(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.senderId === this.selfId) return;
    if (raw.roomCode && String(raw.roomCode) !== this.roomCode) return;

    const senderName = raw.name || this.peerName;
    const senderColor = raw.color || this.peerColor;

    switch (raw.type) {
      case 'hello': {
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        this._broadcast({ type: 'hello-ack' });
        this._emit('peer-join', {
          id: raw.senderId,
          name: this.peerName,
          color: this.peerColor,
          role: raw.role || 'guest',
        });
        if (this.role === 'host') {
          this._emit('sync-request', {
            id: raw.senderId,
            name: this.peerName,
            color: this.peerColor,
          });
        }
        break;
      }

      case 'hello-ack': {
        const wasOnline = this.peerOnline;
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        if (!wasOnline) {
          this._emit('peer-join', {
            id: raw.senderId,
            name: this.peerName,
            color: this.peerColor,
            role: raw.role || 'host',
          });
        }
        if (this.role !== 'host') {
          this._broadcast({ type: 'sync-request' });
        }
        break;
      }

      case 'bye': {
        this.peerOnline = false;
        this.peerCursor = null;
        this._emit('peer-leave', {
          id: raw.senderId,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'place': {
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        this.peerBeads += 1;
        this._emit('place', {
          col: raw.col,
          row: raw.row,
          colorKey: raw.colorKey,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'erase': {
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        this._emit('erase', {
          col: raw.col,
          row: raw.row,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'cursor': {
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        this.peerCursor = {
          col: raw.col,
          row: raw.row,
          name: senderName,
          color: senderColor,
          colorKey: raw.colorKey ?? null,
          updatedAt: nowMs(),
        };
        this._emit('cursor', this.peerCursor);
        break;
      }

      case 'sticker': {
        this.peerOnline = true;
        this.peerName = senderName;
        this.peerColor = senderColor;
        const entry = {
          fromSelf: false,
          name: senderName,
          color: senderColor,
          text: String(raw.text || ''),
          timestamp: Date.now(),
        };
        this._pushMessage(entry);
        this._emit('sticker', {
          fromSelf: false,
          name: entry.name,
          color: entry.color,
          text: entry.text,
        });
        break;
      }

      case 'iron-start': {
        this.peerOnline = true;
        this._emit('iron-start', {
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'sync-snapshot': {
        this.peerOnline = true;
        this._emit('sync-snapshot', {
          cells: raw.cells || {},
          patternId: raw.patternId ?? null,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'sync-request': {
        this._emit('sync-request', {
          id: raw.senderId,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      default:
        break;
    }
  }

  connect() {
    this._closeTransports();

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const channel = new BroadcastChannel(`${CHANNEL_PREFIX}${this.roomCode}`);
        channel.onmessage = (event) => this._handleIncoming(event?.data);
        this._channel = channel;
        this.transport = 'broadcast';
        this.connected = true;
      } catch {
        this._channel = null;
      }
    }

    if (this.wsUrl && this.wsUrl.startsWith('wss://') && typeof WebSocket !== 'undefined') {
      try {
        const ws = new WebSocket(this.wsUrl);
        this._ws = ws;

        ws.onopen = () => {
          if (this._ws !== ws) return;
          this.transport = 'websocket';
          this.connected = true;
          this._emit('status', this._getStatusPayload());
          this._broadcast({ type: 'hello' });
        };

        ws.onmessage = (event) => {
          if (this._ws !== ws) return;
          try {
            const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
            this._handleIncoming(data);
          } catch {
            // 忽略非 JSON 消息
          }
        };

        ws.onerror = () => {
          if (this._ws !== ws) return;
          this._updateTransportState();
        };

        ws.onclose = () => {
          if (this._ws !== ws) return;
          this._ws = null;
          this._updateTransportState();
        };
      } catch {
        this._ws = null;
      }
    }

    this._emit('status', this._getStatusPayload());
    if (this.connected) {
      this._broadcast({ type: 'hello' });
    }
    return this.connected;
  }

  sendPlace(col, row, colorKey) {
    this.myBeads += 1;
    this._broadcast({ type: 'place', col, row, colorKey });
  }

  sendErase(col, row) {
    this._broadcast({ type: 'erase', col, row });
  }

  sendCursor(col, row, colorKey = null) {
    const now = nowMs();
    const elapsed = now - this._lastCursorSentAt;

    if (elapsed >= CURSOR_THROTTLE_MS) {
      if (this._cursorThrottleTimer) {
        clearTimeout(this._cursorThrottleTimer);
        this._cursorThrottleTimer = null;
      }
      this._pendingCursor = null;
      this._lastCursorSentAt = now;
      this._broadcast({ type: 'cursor', col, row, colorKey });
      return;
    }

    this._pendingCursor = { col, row, colorKey };
    if (!this._cursorThrottleTimer) {
      const waitMs = Math.max(0, CURSOR_THROTTLE_MS - elapsed);
      this._cursorThrottleTimer = setTimeout(() => {
        this._cursorThrottleTimer = null;
        if (!this._pendingCursor) return;
        const pending = this._pendingCursor;
        this._pendingCursor = null;
        this._lastCursorSentAt = nowMs();
        this._broadcast({
          type: 'cursor',
          col: pending.col,
          row: pending.row,
          colorKey: pending.colorKey,
        });
      }, waitMs);
    }
  }

  sendSticker(text) {
    const content = String(text || '').trim();
    if (!content) return;

    const entry = {
      fromSelf: true,
      name: this.selfName,
      color: this.selfColor,
      text: content,
      timestamp: Date.now(),
    };
    this._pushMessage(entry);
    this._broadcast({ type: 'sticker', text: content });
    this._emit('sticker', {
      fromSelf: true,
      name: this.selfName,
      color: this.selfColor,
      text: content,
    });
  }

  sendIronStart() {
    this._broadcast({ type: 'iron-start' });
  }

  sendSyncSnapshot(cellsObj, patternId) {
    this._broadcast({
      type: 'sync-snapshot',
      cells: cellsObj || {},
      patternId: patternId ?? null,
    });
  }

  startDemoPartner({
    pattern,
    getCell = () => null,
    onPlaceBead = () => {},
    onCursorMove = () => {},
    onSticker = () => {},
  } = {}) {
    this.stopDemoPartner();

    if (!pattern || !Array.isArray(pattern.grid) || pattern.grid.length === 0) {
      return;
    }

    const rows = Number.isFinite(pattern.rows)
      ? pattern.rows
      : Number.isFinite(pattern.height)
        ? pattern.height
        : pattern.grid.length;
    const columns = Number.isFinite(pattern.columns)
      ? pattern.columns
      : Number.isFinite(pattern.width)
        ? pattern.width
        : (pattern.grid[0]?.length || 0);

    if (rows <= 0 || columns <= 0) {
      return;
    }

    const halfCol = Math.floor(columns / 2);

    this.peerName = '小桃（搭子体验）';
    this.peerColor = '#4B8FD9';
    this.peerOnline = true;
    this.demoActive = true;
    this._demoPlacements = 0;
    this._emit('peer-join', {
      id: 'demo-partner',
      name: this.peerName,
      color: this.peerColor,
      demo: true,
    });

    const readTargetColor = (col, row) => {
      const line = pattern.grid[row];
      if (!line) return null;
      const val = line[col];
      if (typeof val !== 'string' || val === '' || val === '.' || val === ' ') {
        return null;
      }
      return val;
    };

    const findNextCell = () => {
      for (let row = 0; row < rows; row += 1) {
        for (let col = halfCol; col < columns; col += 1) {
          const colorKey = readTargetColor(col, row);
          if (colorKey && !getCell(col, row)) {
            return { col, row, colorKey };
          }
        }
      }
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < halfCol; col += 1) {
          const colorKey = readTargetColor(col, row);
          if (colorKey && !getCell(col, row)) {
            return { col, row, colorKey };
          }
        }
      }
      return null;
    };

    const scheduleNext = () => {
      if (!this.demoActive) return;
      const delay =
        DEMO_MIN_INTERVAL_MS +
        Math.floor(Math.random() * (DEMO_MAX_INTERVAL_MS - DEMO_MIN_INTERVAL_MS + 1));

      this._demoTimer = setTimeout(() => {
        this._demoTimer = null;
        if (!this.demoActive) return;

        const target = findNextCell();
        if (!target) {
          this.stopDemoPartner();
          return;
        }

        const { col, row, colorKey } = target;
        const cursor = {
          col,
          row,
          name: this.peerName,
          color: this.peerColor,
          colorKey,
          updatedAt: nowMs(),
        };
        this.peerCursor = cursor;
        onCursorMove(cursor);

        onPlaceBead(col, row, colorKey);
        this.peerBeads += 1;
        this._demoPlacements += 1;

        if (this._demoPlacements % DEMO_STICKER_INTERVAL === 0) {
          const text = COOP_STICKERS[this._demoStickerIndex % COOP_STICKERS.length];
          this._demoStickerIndex += 1;
          this._pushMessage({
            fromSelf: false,
            name: this.peerName,
            color: this.peerColor,
            text,
            timestamp: Date.now(),
          });
          onSticker({
            fromSelf: false,
            name: this.peerName,
            color: this.peerColor,
            text,
            col,
            row,
          });
        }

        scheduleNext();
      }, delay);
    };

    scheduleNext();
  }

  stopDemoPartner() {
    if (this._demoTimer) {
      clearTimeout(this._demoTimer);
      this._demoTimer = null;
    }
    this.demoActive = false;
  }

  _closeTransports() {
    if (this._cursorThrottleTimer) {
      clearTimeout(this._cursorThrottleTimer);
      this._cursorThrottleTimer = null;
    }
    this._pendingCursor = null;

    if (this._channel) {
      try {
        this._channel.close();
      } catch {
        // 忽略关闭异常
      }
      this._channel = null;
    }

    if (this._ws) {
      const ws = this._ws;
      this._ws = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // 忽略关闭异常
      }
    }
  }

  disconnect() {
    this.stopDemoPartner();
    if (this.connected) {
      this._broadcast({ type: 'bye' });
    }
    this._closeTransports();
    this.connected = false;
    this.transport = 'local';
    this.peerOnline = false;
    this.peerCursor = null;
    this._emit('status', this._getStatusPayload());
  }
}
