// 豆豆工坊 - 2~8 人多人联机协作与本地搭子体验模块（纯 ES Module，零外部依赖）

export const COOP_STICKERS = [
  '👏 太稳了！',
  '🎨 我拼右半边',
  '✨ 这颗放这里',
  '🔥 准备熨烫！',
  '💛 合作愉快',
  '👀 等我一下',
];

export const PEER_COLORS = [
  '#E66858',
  '#4B8FD9',
  '#4E9D64',
  '#E99B38',
  '#9A6BD4',
  '#E86A92',
  '#2E9696',
  '#C96B3B',
];

const CURSOR_THROTTLE_MS = 60;
const CURSOR_RECENT_MS = 10000;
const JOIN_FALLBACK_MS = 1500;
const MAX_MESSAGES = 20;
const MAX_ROOM_PLAYERS = 8;
const DEMO_MIN_INTERVAL_MS = 850;
const DEMO_MAX_INTERVAL_MS = 1350;
const DEMO_STICKER_INTERVAL = 6;
const CHANNEL_PREFIX = 'xb-perler-coop-';
const VALID_BOARD_MODES = new Set(['official', 'free', 'photo']);

// 自由模式搭子体验：在 (4..12, -4..4) 区域拼接迷你爱心与星芒装饰（使用 FREE_PALETTE 色号）
const FREE_MODE_DEMO_CLUSTER = [
  { col: 6, row: -3, colorKey: 'A' },
  { col: 7, row: -3, colorKey: 'A' },
  { col: 9, row: -3, colorKey: 'A' },
  { col: 10, row: -3, colorKey: 'A' },
  { col: 5, row: -2, colorKey: 'A' },
  { col: 6, row: -2, colorKey: 'G' },
  { col: 7, row: -2, colorKey: 'A' },
  { col: 8, row: -2, colorKey: 'A' },
  { col: 9, row: -2, colorKey: 'A' },
  { col: 10, row: -2, colorKey: 'A' },
  { col: 11, row: -2, colorKey: 'A' },
  { col: 5, row: -1, colorKey: 'A' },
  { col: 6, row: -1, colorKey: 'G' },
  { col: 7, row: -1, colorKey: 'A' },
  { col: 8, row: -1, colorKey: 'A' },
  { col: 9, row: -1, colorKey: 'A' },
  { col: 10, row: -1, colorKey: 'A' },
  { col: 11, row: -1, colorKey: 'A' },
  { col: 6, row: 0, colorKey: 'A' },
  { col: 7, row: 0, colorKey: 'A' },
  { col: 8, row: 0, colorKey: 'A' },
  { col: 9, row: 0, colorKey: 'A' },
  { col: 10, row: 0, colorKey: 'A' },
  { col: 7, row: 1, colorKey: 'A' },
  { col: 8, row: 1, colorKey: 'A' },
  { col: 9, row: 1, colorKey: 'A' },
  { col: 8, row: 2, colorKey: 'A' },
  { col: 4, row: -4, colorKey: 'D' },
  { col: 12, row: -4, colorKey: 'D' },
  { col: 12, row: 2, colorKey: 'I' },
  { col: 4, row: 3, colorKey: 'G' },
];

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

function normalizeBoardMode(mode) {
  return VALID_BOARD_MODES.has(mode) ? mode : 'official';
}

export function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export class CoopSession {
  constructor({
    roomCode,
    role = 'host',
    boardMode = 'official',
    patternId = null,
    patternToken = null,
    requireApproval = false,
    selfName = '我',
    selfColor = '#E66858',
    wsUrl = '',
    getSnapshot = null,
    onEvent = () => {},
  } = {}) {
    this.roomCode = roomCode ? String(roomCode) : generateRoomCode();
    this.role = role === 'guest' ? 'guest' : 'host';
    this.boardMode = normalizeBoardMode(boardMode);
    this.patternId = patternId ?? null;
    this.patternToken = patternToken ?? null;
    this.requireApproval = Boolean(requireApproval);
    this.locked = false;
    this.joinStatus = this.role === 'host' ? 'joined' : 'pending';

    this.selfId = createPeerId();
    this.selfName = selfName || '我';
    this.selfColor = selfColor || PEER_COLORS[0];
    this.wsUrl = typeof wsUrl === 'string' ? wsUrl : '';
    this._getSnapshot = typeof getSnapshot === 'function' ? getSnapshot : null;
    this._onEvent = typeof onEvent === 'function' ? onEvent : () => {};

    this.connected = false;
    this.transport = 'local';
    this.myBeads = 0;
    this.demoActive = false;
    this.messages = [];

    /** @type {Map<string, {id: string, name: string, color: string, role: 'host'|'member', beads: number, cursor: object|null, online: boolean, joinedAt: number, demo?: boolean}>} */
    this.peers = new Map();
    /** @type {Map<string, {id: string, name: string, color: string, requestedAt: number, demo?: boolean}>} */
    this.pendingRequests = new Map();

    this._boardCells = new Map();
    this._cellActors = new Map();
    this._channel = null;
    this._ws = null;
    this._lastCursorSentAt = 0;
    this._cursorThrottleTimer = null;
    this._pendingCursor = null;
    this._joinFallbackTimer = null;
    this._demoTimer = null;
    this._demoPlacements = 0;
    this._demoStickerIndex = 0;
    this._demoRequestCounter = 0;
  }

  _getOnlinePeers() {
    const list = [];
    for (const peer of this.peers.values()) {
      if (peer.online) list.push(peer);
    }
    return list;
  }

  _getPrimaryOnlinePeer() {
    for (const peer of this.peers.values()) {
      if (peer.online) return peer;
    }
    return null;
  }

  get peerOnline() {
    return this._getPrimaryOnlinePeer() !== null;
  }

  get peerName() {
    const peer = this._getPrimaryOnlinePeer();
    return peer ? peer.name : '等待搭子加入';
  }

  get peerColor() {
    const peer = this._getPrimaryOnlinePeer();
    return peer ? peer.color : PEER_COLORS[1];
  }

  get peerCursor() {
    let latest = null;
    for (const peer of this.peers.values()) {
      if (!peer.online || !peer.cursor) continue;
      if (!latest || peer.cursor.updatedAt >= latest.updatedAt) {
        latest = peer.cursor;
      }
    }
    return latest;
  }

  get peerBeads() {
    let sum = 0;
    for (const peer of this.peers.values()) {
      if (peer.online) {
        sum += peer.beads || 0;
      }
    }
    return sum;
  }

  /**
   * 返回当前在线成员列表（含自己），按放置豆数降序排列
   */
  getMembers() {
    const selfEntry = {
      id: this.selfId,
      name: this.selfName,
      color: this.selfColor,
      role: this.role === 'host' ? 'host' : 'member',
      beads: this.myBeads,
      isSelf: true,
      online: true,
      joinedAt: 0,
    };

    const list = [selfEntry];
    for (const peer of this.peers.values()) {
      if (!peer.online) continue;
      list.push({
        id: peer.id,
        name: peer.name,
        color: peer.color,
        role: peer.role,
        beads: peer.beads,
        isSelf: false,
        online: true,
        joinedAt: peer.joinedAt,
      });
    }

    list.sort((a, b) => {
      if (b.beads !== a.beads) return b.beads - a.beads;
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return (a.joinedAt || 0) - (b.joinedAt || 0);
    });
    return list;
  }

  /**
   * 返回有贡献（beads > 0）的成员及占比（0..100）
   */
  getContributors() {
    const active = this.getMembers().filter((m) => m.beads > 0);
    const total = active.reduce((sum, m) => sum + m.beads, 0);
    if (total <= 0) return [];

    return active.map((m) => ({
      ...m,
      ratio: Number(((m.beads / total) * 100).toFixed(1)),
    }));
  }

  /**
   * 返回所有近期有光标活动的在线同伴光标
   */
  getPeerCursors(maxAgeMs = CURSOR_RECENT_MS) {
    const now = nowMs();
    const cursors = [];
    for (const peer of this.peers.values()) {
      if (!peer.online || !peer.cursor) continue;
      if (now - peer.cursor.updatedAt > maxAgeMs) continue;
      cursors.push({
        id: peer.id,
        name: peer.name,
        color: peer.color,
        col: peer.cursor.col,
        row: peer.cursor.row,
        colorKey: peer.cursor.colorKey ?? null,
        updatedAt: peer.cursor.updatedAt,
      });
    }
    return cursors;
  }

  _pickPeerColor() {
    const used = new Set([this.selfColor]);
    for (const peer of this.peers.values()) {
      used.add(peer.color);
    }
    for (const candidate of PEER_COLORS) {
      if (!used.has(candidate)) return candidate;
    }
    return PEER_COLORS[(this.peers.size + 1) % PEER_COLORS.length];
  }

  _upsertPeer(id, info = {}) {
    if (!id || id === this.selfId) return null;
    const existing = this.peers.get(id);
    if (existing) {
      if (info.name) existing.name = info.name;
      if (info.color) existing.color = info.color;
      if (info.role) existing.role = info.role === 'host' ? 'host' : 'member';
      if (typeof info.online === 'boolean') existing.online = info.online;
      if (Number.isFinite(info.beads)) {
        existing.beads = Math.max(existing.beads, info.beads);
      }
      if (info.demo) existing.demo = true;
      return existing;
    }

    const peer = {
      id,
      name: info.name || '拼豆搭子',
      color: info.color || this._pickPeerColor(),
      role: info.role === 'host' ? 'host' : 'member',
      beads: Number.isFinite(info.beads) ? info.beads : 0,
      cursor: info.cursor || null,
      online: info.online !== false,
      joinedAt: info.joinedAt || Date.now(),
      ...(info.demo ? { demo: true } : {}),
    };
    this.peers.set(id, peer);
    return peer;
  }

  _emit(type, payload) {
    try {
      this._onEvent(type, payload);
    } catch {
      // 忽略外部回调异常，保持会话稳定
    }
  }

  _emitMembersChange() {
    this._emit('members-change', {
      members: this.getMembers(),
      contributors: this.getContributors(),
      pendingRequests: Array.from(this.pendingRequests.values()),
    });
  }

  _getStatusPayload() {
    return {
      roomCode: this.roomCode,
      role: this.role,
      boardMode: this.boardMode,
      patternId: this.patternId,
      patternToken: this.patternToken,
      requireApproval: this.requireApproval,
      locked: this.locked,
      joinStatus: this.joinStatus,
      connected: this.connected,
      transport: this.transport,
      peerOnline: this.peerOnline,
      peerName: this.peerName,
      peerColor: this.peerColor,
      memberCount: this.getMembers().length,
    };
  }

  _pushMessage(entry) {
    this.messages.push(entry);
    if (this.messages.length > MAX_MESSAGES) {
      this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    }
  }

  _getSnapshotCells(overrideCells = null) {
    if (overrideCells && typeof overrideCells === 'object') {
      return { ...overrideCells };
    }
    if (this._getSnapshot) {
      try {
        const snap = this._getSnapshot();
        if (snap && typeof snap === 'object') {
          return { ...snap };
        }
      } catch {
        // 忽略外部快照回调异常
      }
    }
    return Object.fromEntries(this._boardCells.entries());
  }

  _serializeRoster() {
    return this.getMembers().map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      role: m.role,
      beads: m.beads,
      joinedAt: m.joinedAt,
    }));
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

  _clearJoinFallbackTimer() {
    if (this._joinFallbackTimer) {
      clearTimeout(this._joinFallbackTimer);
      this._joinFallbackTimer = null;
    }
  }

  _startJoinFallbackTimer() {
    this._clearJoinFallbackTimer();
    this._joinFallbackTimer = setTimeout(() => {
      this._joinFallbackTimer = null;
      if (this.role === 'guest' && this.joinStatus === 'pending') {
        this.joinStatus = 'joined';
        this._emit('join-approved', {
          roomCode: this.roomCode,
          boardMode: this.boardMode,
          patternId: this.patternId,
          patternToken: this.patternToken,
          cells: this._getSnapshotCells(),
          contributors: this.getContributors(),
          offlineFallback: true,
        });
        this._emit('status', this._getStatusPayload());
      }
    }, JOIN_FALLBACK_MS);
  }

  _removeActorCells(actorId) {
    if (!actorId) return;
    for (const [cellKey, owner] of this._cellActors.entries()) {
      if (owner === actorId) {
        this._cellActors.delete(cellKey);
        this._boardCells.delete(cellKey);
      }
    }
  }

  _handleIncoming(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.senderId === this.selfId) return;
    if (raw.roomCode && String(raw.roomCode) !== this.roomCode) return;

    const senderId = raw.senderId;
    const senderName = raw.name || '拼豆搭子';
    const senderColor = raw.color || PEER_COLORS[1];

    switch (raw.type) {
      case 'join-request': {
        if (this.role !== 'host') break;
        if (this.locked) {
          this._broadcast({
            type: 'join-rejected',
            targetId: senderId,
            reason: '房间已锁定，暂不接受新成员',
          });
          break;
        }
        if (!this.peers.has(senderId) && this._getOnlinePeers().length >= MAX_ROOM_PLAYERS - 1) {
          this._broadcast({
            type: 'join-rejected',
            targetId: senderId,
            reason: `房间人数已满（最多 ${MAX_ROOM_PLAYERS} 人）`,
          });
          break;
        }

        if (!this.requireApproval) {
          const peer = this._upsertPeer(senderId, {
            name: senderName,
            color: senderColor,
            role: 'member',
            online: true,
          });
          const cells = this._getSnapshotCells();
          const contributors = this.getContributors();
          this._broadcast({
            type: 'join-approved',
            targetId: senderId,
            boardMode: this.boardMode,
            patternId: this.patternId,
            patternToken: this.patternToken,
            cells,
            contributors,
            requireApproval: this.requireApproval,
            locked: this.locked,
            approvedPeer: peer
              ? {
                  id: peer.id,
                  name: peer.name,
                  color: peer.color,
                  role: peer.role,
                  beads: peer.beads,
                  joinedAt: peer.joinedAt,
                }
              : null,
            members: this._serializeRoster(),
          });
          this._emit('peer-join', {
            id: senderId,
            name: peer.name,
            peerName: peer.name,
            color: peer.color,
            role: peer.role,
          });
          this._emit('sync-request', {
            id: senderId,
            name: peer.name,
            color: peer.color,
          });
          this._emitMembersChange();
        } else {
          const req = {
            id: senderId,
            name: senderName,
            color: senderColor,
            requestedAt: raw.sentAt || Date.now(),
          };
          this.pendingRequests.set(senderId, req);
          this._broadcast({
            type: 'join-pending',
            targetId: senderId,
            boardMode: this.boardMode,
            patternId: this.patternId,
            requireApproval: true,
          });
          this._emit('join-request', req);
          this._emitMembersChange();
        }
        break;
      }

      case 'join-pending': {
        if (raw.targetId && raw.targetId !== this.selfId) break;
        // 确认房主在线并正在审批，取消离线兜底定时器，保持等待状态
        this._clearJoinFallbackTimer();
        if (this.joinStatus !== 'pending') {
          this.joinStatus = 'pending';
        }
        if (raw.boardMode) this.boardMode = normalizeBoardMode(raw.boardMode);
        if (raw.patternId !== undefined) this.patternId = raw.patternId ?? null;
        if (typeof raw.requireApproval === 'boolean') this.requireApproval = raw.requireApproval;
        this._emit('join-pending', {
          roomCode: this.roomCode,
          boardMode: this.boardMode,
          patternId: this.patternId,
          hostName: senderName,
        });
        this._emit('status', this._getStatusPayload());
        break;
      }

      case 'join-approved': {
        if (raw.targetId && raw.targetId !== this.selfId) {
          if (raw.approvedPeer && raw.approvedPeer.id && raw.approvedPeer.id !== this.selfId) {
            const existing = this.peers.get(raw.approvedPeer.id);
            const wasOnline = Boolean(existing?.online);
            const peer = this._upsertPeer(raw.approvedPeer.id, {
              ...raw.approvedPeer,
              online: true,
            });
            if (peer && !wasOnline) {
              this._emit('peer-join', {
                id: peer.id,
                name: peer.name,
                peerName: peer.name,
                color: peer.color,
                role: peer.role,
              });
              this._emitMembersChange();
            }
          }
          break;
        }

        this._clearJoinFallbackTimer();
        this.joinStatus = 'joined';
        if (raw.boardMode) this.boardMode = normalizeBoardMode(raw.boardMode);
        if (raw.patternId !== undefined) this.patternId = raw.patternId ?? null;
        if (raw.patternToken !== undefined) this.patternToken = raw.patternToken ?? null;
        if (typeof raw.requireApproval === 'boolean') this.requireApproval = raw.requireApproval;
        if (typeof raw.locked === 'boolean') this.locked = raw.locked;

        const hadHost = Boolean(this.peers.get(senderId)?.online);
        const hostPeer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: 'host',
          online: true,
        });

        if (Array.isArray(raw.members)) {
          for (const m of raw.members) {
            if (!m || !m.id || m.id === this.selfId) continue;
            this._upsertPeer(m.id, {
              name: m.name,
              color: m.color,
              role: m.role,
              beads: m.beads,
              joinedAt: m.joinedAt,
              online: true,
            });
          }
        }

        if (raw.cells && typeof raw.cells === 'object') {
          for (const [k, v] of Object.entries(raw.cells)) {
            if (v) this._boardCells.set(k, v);
          }
        }

        const approvedPayload = {
          roomCode: this.roomCode,
          boardMode: this.boardMode,
          patternId: this.patternId,
          patternToken: this.patternToken,
          cells: raw.cells || {},
          contributors: raw.contributors || this.getContributors(),
          hostId: senderId,
          hostName: senderName,
          hostColor: senderColor,
        };
        this._emit('join-approved', approvedPayload);
        this._emit('sync-snapshot', {
          cells: raw.cells || {},
          boardMode: this.boardMode,
          patternId: this.patternId,
          patternToken: this.patternToken,
          contributors: raw.contributors || [],
          name: senderName,
          color: senderColor,
        });
        if (!hadHost && hostPeer) {
          this._emit('peer-join', {
            id: hostPeer.id,
            name: hostPeer.name,
            peerName: hostPeer.name,
            color: hostPeer.color,
            role: hostPeer.role,
          });
        }
        this._emit('status', this._getStatusPayload());
        this._emitMembersChange();
        this._broadcast({ type: 'hello' });
        break;
      }

      case 'join-rejected': {
        if (raw.targetId && raw.targetId !== this.selfId) break;
        this._clearJoinFallbackTimer();
        this.joinStatus = 'rejected';
        this._emit('join-rejected', {
          roomCode: this.roomCode,
          reason: raw.reason || '房主未通过你的加入申请',
          hostName: senderName,
        });
        this._emit('status', this._getStatusPayload());
        break;
      }

      case 'peer-kicked': {
        if (!raw.targetId || raw.targetId === this.selfId) {
          this._clearJoinFallbackTimer();
          this.stopDemoPartner();
          this.joinStatus = 'kicked';
          this._emit('peer-kicked', {
            id: this.selfId,
            name: this.selfName,
            color: this.selfColor,
            revertBeads: Boolean(raw.revertBeads),
            selfKicked: true,
            by: senderName,
          });
          this._closeTransports();
          this.connected = false;
          this.transport = 'local';
          for (const peer of this.peers.values()) {
            peer.online = false;
            peer.cursor = null;
          }
          this._emit('status', this._getStatusPayload());
          this._emitMembersChange();
          break;
        }

        const removed = this.peers.get(raw.targetId);
        this.peers.delete(raw.targetId);
        this.pendingRequests.delete(raw.targetId);
        if (raw.revertBeads) {
          this._removeActorCells(raw.targetId);
        }
        this._emit('peer-kicked', {
          id: raw.targetId,
          name: removed?.name || raw.peerName || '成员',
          color: removed?.color || PEER_COLORS[1],
          revertBeads: Boolean(raw.revertBeads),
          selfKicked: false,
          by: senderName,
        });
        this._emitMembersChange();
        break;
      }

      case 'revert-actor': {
        const actorId = raw.actorId;
        if (!actorId) break;
        const peer = this.peers.get(actorId);
        this._removeActorCells(actorId);
        if (actorId === this.selfId) {
          this.myBeads = 0;
        } else if (peer) {
          peer.beads = 0;
        }
        this._emit('revert-actor', {
          actorId,
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
        });
        this._emitMembersChange();
        break;
      }

      case 'room-policy': {
        if (typeof raw.requireApproval === 'boolean') {
          this.requireApproval = raw.requireApproval;
        }
        if (typeof raw.locked === 'boolean') {
          this.locked = raw.locked;
        }
        this._emit('room-policy', {
          requireApproval: this.requireApproval,
          locked: this.locked,
          by: senderName,
        });
        this._emit('status', this._getStatusPayload());
        break;
      }

      case 'clear-board': {
        this._boardCells.clear();
        this._cellActors.clear();
        this._emit('clear-board', {
          actorId: senderId,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'hello': {
        if (this.role === 'host' && (this.locked || this.requireApproval) && !this.peers.has(senderId)) {
          break;
        }
        const hadOnline = Boolean(this.peers.get(senderId)?.online);
        const peer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        this._broadcast({
          type: 'hello-ack',
          targetId: senderId,
          boardMode: this.boardMode,
          patternId: this.patternId,
          patternToken: this.patternToken,
          requireApproval: this.requireApproval,
          locked: this.locked,
        });
        if (peer && !hadOnline) {
          this._emit('peer-join', {
            id: peer.id,
            name: peer.name,
            peerName: peer.name,
            color: peer.color,
            role: peer.role,
          });
          this._emitMembersChange();
        }
        if (this.role === 'host') {
          this._emit('sync-request', {
            id: senderId,
            name: peer?.name || senderName,
            color: peer?.color || senderColor,
          });
        }
        break;
      }

      case 'hello-ack': {
        if (raw.targetId && raw.targetId !== this.selfId) break;
        const hadOnline = Boolean(this.peers.get(senderId)?.online);
        const peer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role || 'host',
          online: true,
        });
        if (raw.boardMode && this.role !== 'host') {
          this.boardMode = normalizeBoardMode(raw.boardMode);
        }
        if (raw.patternId !== undefined && this.role !== 'host') {
          this.patternId = raw.patternId ?? null;
        }
        if (raw.patternToken !== undefined && this.role !== 'host') {
          this.patternToken = raw.patternToken ?? null;
        }
        if (peer && !hadOnline) {
          this._emit('peer-join', {
            id: peer.id,
            name: peer.name,
            peerName: peer.name,
            color: peer.color,
            role: peer.role,
          });
          this._emitMembersChange();
        }
        if (this.role !== 'host') {
          this._broadcast({ type: 'sync-request' });
        }
        break;
      }

      case 'bye': {
        const peer = this.peers.get(senderId);
        const wasOnline = Boolean(peer?.online);
        if (peer) {
          peer.online = false;
          peer.cursor = null;
        }
        this.pendingRequests.delete(senderId);
        if (wasOnline || !peer) {
          this._emit('peer-leave', {
            id: senderId,
            name: peer?.name || senderName,
            color: peer?.color || senderColor,
          });
          this._emitMembersChange();
        }
        break;
      }

      case 'place': {
        const actorId = raw.actorId || senderId;
        const peer = this._upsertPeer(actorId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        if (peer) {
          peer.beads += 1;
        }
        const cellKey = `${raw.col},${raw.row}`;
        this._boardCells.set(cellKey, raw.colorKey);
        this._cellActors.set(cellKey, actorId);

        this._emit('place', {
          col: raw.col,
          row: raw.row,
          colorKey: raw.colorKey,
          actorId,
          peerName: peer?.name || senderName,
          peerColor: peer?.color || senderColor,
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
        });
        this._emitMembersChange();
        break;
      }

      case 'erase': {
        const actorId = raw.actorId || senderId;
        const peer = this._upsertPeer(actorId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        const cellKey = `${raw.col},${raw.row}`;
        this._boardCells.delete(cellKey);
        this._cellActors.delete(cellKey);

        this._emit('erase', {
          col: raw.col,
          row: raw.row,
          actorId,
          peerName: peer?.name || senderName,
          peerColor: peer?.color || senderColor,
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
        });
        break;
      }

      case 'cursor': {
        const peer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        const cursor = {
          id: senderId,
          col: raw.col,
          row: raw.row,
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
          colorKey: raw.colorKey ?? null,
          updatedAt: nowMs(),
        };
        if (peer) {
          peer.cursor = cursor;
        }
        this._emit('cursor', cursor);
        break;
      }

      case 'sticker': {
        const peer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        const entry = {
          fromSelf: false,
          actorId: senderId,
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
          text: String(raw.text || ''),
          timestamp: Date.now(),
        };
        this._pushMessage(entry);
        this._emit('sticker', {
          fromSelf: false,
          actorId: senderId,
          name: entry.name,
          color: entry.color,
          text: entry.text,
        });
        break;
      }

      case 'iron-start': {
        this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        this._emit('iron-start', {
          actorId: senderId,
          name: senderName,
          color: senderColor,
        });
        break;
      }

      case 'sync-snapshot': {
        const peer = this._upsertPeer(senderId, {
          name: senderName,
          color: senderColor,
          role: raw.role,
          online: true,
        });
        if (raw.boardMode && this.role !== 'host') {
          this.boardMode = normalizeBoardMode(raw.boardMode);
        }
        if (raw.patternId !== undefined && this.role !== 'host') {
          this.patternId = raw.patternId ?? null;
        }
        if (raw.patternToken !== undefined && this.role !== 'host') {
          this.patternToken = raw.patternToken ?? null;
        }
        if (raw.cells && typeof raw.cells === 'object') {
          for (const [k, v] of Object.entries(raw.cells)) {
            if (v) this._boardCells.set(k, v);
          }
        }
        if (Array.isArray(raw.members)) {
          for (const m of raw.members) {
            if (!m || !m.id || m.id === this.selfId) continue;
            this._upsertPeer(m.id, {
              name: m.name,
              color: m.color,
              role: m.role,
              beads: m.beads,
              joinedAt: m.joinedAt,
              online: true,
            });
          }
        }
        this._emit('sync-snapshot', {
          cells: raw.cells || {},
          boardMode: raw.boardMode ? normalizeBoardMode(raw.boardMode) : this.boardMode,
          patternId: raw.patternId ?? this.patternId,
          patternToken: raw.patternToken ?? this.patternToken,
          contributors: raw.contributors || [],
          name: peer?.name || senderName,
          color: peer?.color || senderColor,
        });
        this._emitMembersChange();
        break;
      }

      case 'sync-request': {
        this._emit('sync-request', {
          id: senderId,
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
    this._clearJoinFallbackTimer();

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

    const validWsUrl = this.wsUrl && (
      this.wsUrl.startsWith('wss://') ||
      /^ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(this.wsUrl)
    );
    if (validWsUrl && typeof WebSocket !== 'undefined') {
      try {
        const ws = new WebSocket(this.wsUrl);
        this._ws = ws;

        ws.onopen = () => {
          if (this._ws !== ws) return;
          this.transport = 'websocket';
          this.connected = true;
          this._emit('status', this._getStatusPayload());
          if (this.role === 'host') {
            this._broadcast({ type: 'hello' });
          } else if (this.joinStatus === 'pending') {
            this._broadcast({
              type: 'join-request',
              boardMode: this.boardMode,
              patternId: this.patternId,
            });
          } else if (this.joinStatus === 'joined') {
            this._broadcast({ type: 'hello' });
          }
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

    if (this.role === 'host') {
      this.joinStatus = 'joined';
      this._emit('status', this._getStatusPayload());
      if (this.connected) {
        this._broadcast({ type: 'hello' });
      }
    } else {
      this.joinStatus = 'pending';
      this._emit('status', this._getStatusPayload());
      this._emit('join-pending', {
        roomCode: this.roomCode,
        boardMode: this.boardMode,
        patternId: this.patternId,
      });
      if (this.connected) {
        this._broadcast({
          type: 'join-request',
          boardMode: this.boardMode,
          patternId: this.patternId,
        });
      }
      this._startJoinFallbackTimer();
    }

    return this.connected;
  }

  // ==================== 房主治理接口 ====================

  setRequireApproval(requireApproval) {
    if (this.role !== 'host') return false;
    this.requireApproval = Boolean(requireApproval);
    this._broadcast({
      type: 'room-policy',
      requireApproval: this.requireApproval,
      locked: this.locked,
    });
    this._emit('room-policy', {
      requireApproval: this.requireApproval,
      locked: this.locked,
      by: this.selfName,
    });
    this._emit('status', this._getStatusPayload());
    return true;
  }

  setLocked(locked) {
    if (this.role !== 'host') return false;
    this.locked = Boolean(locked);
    this._broadcast({
      type: 'room-policy',
      requireApproval: this.requireApproval,
      locked: this.locked,
    });
    this._emit('room-policy', {
      requireApproval: this.requireApproval,
      locked: this.locked,
      by: this.selfName,
    });
    this._emit('status', this._getStatusPayload());
    return true;
  }

  approvePeer(peerId, snapshotPayload = null) {
    if (this.role !== 'host' || !peerId) return false;
    if (!this.peers.has(peerId) && this._getOnlinePeers().length >= MAX_ROOM_PLAYERS - 1) {
      this.rejectPeer(peerId, `房间人数已满（最多 ${MAX_ROOM_PLAYERS} 人）`);
      return false;
    }

    const req = this.pendingRequests.get(peerId);
    this.pendingRequests.delete(peerId);

    const peer = this._upsertPeer(peerId, {
      name: req?.name || snapshotPayload?.peerName || '拼豆搭子',
      color: req?.color || snapshotPayload?.peerColor,
      role: 'member',
      online: true,
      demo: Boolean(req?.demo),
    });

    let cellsInput = null;
    let boardMode = this.boardMode;
    let patternId = this.patternId;
    let patternToken = this.patternToken;

    if (snapshotPayload && typeof snapshotPayload === 'object') {
      const hasEnvelopeKeys =
        'cells' in snapshotPayload ||
        'boardMode' in snapshotPayload ||
        'patternId' in snapshotPayload ||
        'patternToken' in snapshotPayload;
      if (hasEnvelopeKeys) {
        cellsInput = snapshotPayload.cells ?? null;
        if (snapshotPayload.boardMode) boardMode = normalizeBoardMode(snapshotPayload.boardMode);
        if (snapshotPayload.patternId !== undefined) patternId = snapshotPayload.patternId;
        if (snapshotPayload.patternToken !== undefined) patternToken = snapshotPayload.patternToken;
      } else {
        cellsInput = snapshotPayload;
      }
    }

    const cells = this._getSnapshotCells(cellsInput);
    const contributors = this.getContributors();

    this._broadcast({
      type: 'join-approved',
      targetId: peerId,
      boardMode,
      patternId,
      patternToken,
      cells,
      contributors,
      requireApproval: this.requireApproval,
      locked: this.locked,
      approvedPeer: {
        id: peer.id,
        name: peer.name,
        color: peer.color,
        role: peer.role,
        beads: peer.beads,
        joinedAt: peer.joinedAt,
      },
      members: this._serializeRoster(),
    });

    this._emit('peer-join', {
      id: peer.id,
      name: peer.name,
      peerName: peer.name,
      color: peer.color,
      role: peer.role,
      demo: Boolean(peer.demo),
    });
    this._emitMembersChange();
    return true;
  }

  rejectPeer(peerId, reason = '房主拒绝了你的加入申请') {
    if (this.role !== 'host' || !peerId) return false;
    const req = this.pendingRequests.get(peerId);
    this.pendingRequests.delete(peerId);
    this._broadcast({
      type: 'join-rejected',
      targetId: peerId,
      reason,
    });
    if (req) {
      this._emitMembersChange();
    }
    return true;
  }

  kickPeer(peerId, revertBeads = false) {
    if (this.role !== 'host' || !peerId) return false;
    const peer = this.peers.get(peerId);
    this.peers.delete(peerId);
    this.pendingRequests.delete(peerId);

    const peerName = peer?.name || '成员';
    const peerColor = peer?.color || PEER_COLORS[1];

    this._broadcast({
      type: 'peer-kicked',
      targetId: peerId,
      peerName,
      revertBeads: Boolean(revertBeads),
    });

    this._emit('peer-kicked', {
      id: peerId,
      name: peerName,
      color: peerColor,
      revertBeads: Boolean(revertBeads),
      selfKicked: false,
      by: this.selfName,
    });

    if (revertBeads) {
      this._removeActorCells(peerId);
      this._emit('revert-actor', {
        actorId: peerId,
        name: peerName,
        color: peerColor,
      });
      this._broadcast({
        type: 'revert-actor',
        actorId: peerId,
      });
    }

    this._emitMembersChange();
    return true;
  }

  sendClearBoard() {
    if (this.role !== 'host') return false;
    this._boardCells.clear();
    this._cellActors.clear();
    this._broadcast({ type: 'clear-board' });
    return true;
  }

  sendIronStart() {
    if (this.role !== 'host') return false;
    this._broadcast({ type: 'iron-start' });
    return true;
  }

  // ==================== 拼豆协同操作 ====================

  sendPlace(col, row, colorKey) {
    if (this.joinStatus === 'rejected' || this.joinStatus === 'kicked') return;
    if (this.role === 'guest' && this.joinStatus !== 'joined') return;

    this.myBeads += 1;
    const cellKey = `${col},${row}`;
    this._boardCells.set(cellKey, colorKey);
    this._cellActors.set(cellKey, this.selfId);
    this._broadcast({
      type: 'place',
      col,
      row,
      colorKey,
      actorId: this.selfId,
    });
    this._emitMembersChange();
  }

  sendErase(col, row) {
    if (this.joinStatus === 'rejected' || this.joinStatus === 'kicked') return;
    if (this.role === 'guest' && this.joinStatus !== 'joined') return;

    const cellKey = `${col},${row}`;
    this._boardCells.delete(cellKey);
    this._cellActors.delete(cellKey);
    this._broadcast({
      type: 'erase',
      col,
      row,
      actorId: this.selfId,
    });
  }

  sendCursor(col, row, colorKey = null) {
    if (this.joinStatus === 'rejected' || this.joinStatus === 'kicked') return;
    if (this.role === 'guest' && this.joinStatus !== 'joined') return;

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
    if (this.joinStatus === 'rejected' || this.joinStatus === 'kicked') return;
    const content = String(text || '').trim();
    if (!content) return;

    const entry = {
      fromSelf: true,
      actorId: this.selfId,
      name: this.selfName,
      color: this.selfColor,
      text: content,
      timestamp: Date.now(),
    };
    this._pushMessage(entry);
    this._broadcast({ type: 'sticker', text: content });
    this._emit('sticker', {
      fromSelf: true,
      actorId: this.selfId,
      name: this.selfName,
      color: this.selfColor,
      text: content,
    });
  }

  sendSyncSnapshot(cellsObj, patternId, extra = {}) {
    if (cellsObj && typeof cellsObj === 'object') {
      for (const [k, v] of Object.entries(cellsObj)) {
        if (v) this._boardCells.set(k, v);
      }
    }
    this._broadcast({
      type: 'sync-snapshot',
      cells: cellsObj || {},
      boardMode: extra.boardMode || this.boardMode,
      patternId: patternId ?? this.patternId,
      patternToken: extra.patternToken ?? this.patternToken,
      contributors: this.getContributors(),
      members: this._serializeRoster(),
    });
  }

  // ==================== 单机搭子体验 & 审批预览辅助 ====================

  simulateJoinRequest({ name = '小橘', color = '#E99B38' } = {}) {
    this._demoRequestCounter += 1;
    const id =
      this._demoRequestCounter === 1 && !this.peers.has('demo-applicant-xiaoju') && !this.pendingRequests.has('demo-applicant-xiaoju')
        ? 'demo-applicant-xiaoju'
        : `demo-applicant-${this._demoRequestCounter}`;

    const req = {
      id,
      name,
      color,
      requestedAt: Date.now(),
      demo: true,
    };
    this.pendingRequests.set(id, req);
    this._emit('join-request', req);
    this._emitMembersChange();
    return req;
  }

  startDemoPartner({
    pattern = null,
    boardMode = this.boardMode,
    getCell = () => null,
    onPlaceBead = () => {},
    onCursorMove = () => {},
    onSticker = () => {},
  } = {}) {
    this.stopDemoPartner();

    const effectiveMode = normalizeBoardMode(boardMode || this.boardMode);
    const hasGrid = Boolean(pattern && Array.isArray(pattern.grid) && pattern.grid.length > 0);
    const useFreeCluster = effectiveMode === 'free' || !hasGrid;

    let findNextCell = null;

    if (useFreeCluster) {
      findNextCell = () => {
        for (const item of FREE_MODE_DEMO_CLUSTER) {
          if (!getCell(item.col, item.row)) {
            return { col: item.col, row: item.row, colorKey: item.colorKey };
          }
        }
        return null;
      };
    } else {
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
      const readTargetColor = (col, row) => {
        const line = pattern.grid[row];
        if (!line) return null;
        const val = line[col];
        if (typeof val !== 'string' || val === '' || val === '.' || val === ' ') {
          return null;
        }
        return val;
      };

      findNextCell = () => {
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
    }

    const demoPeer = this._upsertPeer('demo-partner', {
      name: '小桃（搭子体验）',
      color: '#4B8FD9',
      role: 'member',
      online: true,
      demo: true,
    });

    this.demoActive = true;
    this._demoPlacements = 0;
    this._emit('peer-join', {
      id: demoPeer.id,
      name: demoPeer.name,
      peerName: demoPeer.name,
      color: demoPeer.color,
      role: demoPeer.role,
      demo: true,
    });
    this._emitMembersChange();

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
          id: demoPeer.id,
          col,
          row,
          name: demoPeer.name,
          color: demoPeer.color,
          colorKey,
          updatedAt: nowMs(),
        };
        demoPeer.cursor = cursor;
        onCursorMove(cursor);
        this._emit('cursor', cursor);

        onPlaceBead(col, row, colorKey);
        demoPeer.beads += 1;
        this._demoPlacements += 1;
        const cellKey = `${col},${row}`;
        this._boardCells.set(cellKey, colorKey);
        this._cellActors.set(cellKey, demoPeer.id);
        this._emitMembersChange();

        if (this._demoPlacements % DEMO_STICKER_INTERVAL === 0) {
          const text = COOP_STICKERS[this._demoStickerIndex % COOP_STICKERS.length];
          this._demoStickerIndex += 1;
          this._pushMessage({
            fromSelf: false,
            actorId: demoPeer.id,
            name: demoPeer.name,
            color: demoPeer.color,
            text,
            timestamp: Date.now(),
          });
          onSticker({
            fromSelf: false,
            actorId: demoPeer.id,
            name: demoPeer.name,
            color: demoPeer.color,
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
    this._clearJoinFallbackTimer();
    this.stopDemoPartner();
    if (this.connected) {
      this._broadcast({ type: 'bye' });
    }
    this._closeTransports();
    this.connected = false;
    this.transport = 'local';
    for (const peer of this.peers.values()) {
      peer.online = false;
      peer.cursor = null;
    }
    this.pendingRequests.clear();
    this._emit('status', this._getStatusPayload());
    this._emitMembersChange();
  }
}
