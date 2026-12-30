import { db, publicUser, hydrateMessages, getOrCreateDmThread } from './db.js';
import { getUserByToken } from './auth.js';

// userId -> Set<socketId>
const userSockets = new Map();
// roomId -> Map<socketId, VoiceParticipant>
const voiceRooms = new Map();
// socketId -> roomId
const socketVoiceRoom = new Map();
// active call invites: dmId -> { fromUserId, toUserId, video, createdAt }
const pendingCalls = new Map();

export function getOnlineUserIds() {
  return Array.from(userSockets.keys());
}

export function getVoiceRoomsSnapshot() {
  const snapshot = {};
  for (const [roomId, members] of voiceRooms.entries()) {
    if (members.size === 0) continue;
    snapshot[roomId] = Array.from(members.values()).map((p) => ({
      socketId: p.socketId,
      userId: p.userId,
      user: p.user,
      muted: p.muted,
      deafened: p.deafened,
      cameraOn: p.cameraOn,
      screenOn: p.screenOn,
      speaking: p.speaking,
      cameraStreamId: p.cameraStreamId || null,
      screenStreamId: p.screenStreamId || null,
    }));
  }
  return snapshot;
}

export function emitToUser(io, userId, event, payload) {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  for (const sid of sockets) {
    io.to(sid).emit(event, payload);
  }
}

export function broadcastPresence(io, userId) {
  const isOnline = userSockets.has(userId) && userSockets.get(userId).size > 0;
  const userRow = db.prepare('SELECT status_pref FROM users WHERE id = ?').get(userId);
  const status = isOnline ? (userRow?.status_pref || 'online') : 'offline';
  io.emit('presence:update', { userId, online: isOnline, status });
}

function userCanAccessChannel(userId, channelId) {
  const row = db.prepare(`
    SELECT c.id, c.server_id, c.type, c.name
    FROM channels c
    INNER JOIN server_members sm ON sm.server_id = c.server_id
    WHERE c.id = ? AND sm.user_id = ?
  `).get(channelId, userId);
  return row || null;
}

function userCanAccessDm(userId, dmId) {
  const row = db.prepare('SELECT * FROM dm_threads WHERE id = ? AND (user_a = ? OR user_b = ?)').get(
    dmId, userId, userId
  );
  return row || null;
}

function removeFromVoice(io, socket) {
  const roomId = socketVoiceRoom.get(socket.id);
  if (!roomId) return;
  socketVoiceRoom.delete(socket.id);
  socket.leave(`voice:${roomId}`);

  const members = voiceRooms.get(roomId);
  if (members) {
    const leaving = members.get(socket.id);
    members.delete(socket.id);
    socket.to(`voice:${roomId}`).emit('voice:peer-left', {
      roomId,
      socketId: socket.id,
      userId: leaving?.userId || socket.data.user.id,
    });
    if (members.size === 0) {
      voiceRooms.delete(roomId);
    }
  }
  io.emit('voice:rooms-update', getVoiceRoomsSnapshot());
}

export function setupSocket(io) {
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const user = getUserByToken(token);
    if (!user) return next(new Error('UNAUTHORIZED'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    if (!userSockets.has(user.id)) userSockets.set(user.id, new Set());
    const wasOffline = userSockets.get(user.id).size === 0;
    userSockets.get(user.id).add(socket.id);

    // Join personal room and all server rooms
    socket.join(`user:${user.id}`);
    const memberships = db.prepare('SELECT server_id FROM server_members WHERE user_id = ?').all(user.id);
    for (const m of memberships) {
      socket.join(`server:${m.server_id}`);
    }
    const dmThreads = db.prepare('SELECT id FROM dm_threads WHERE user_a = ? OR user_b = ?').all(user.id, user.id);
    for (const t of dmThreads) {
      socket.join(`dm:${t.id}`);
    }

    // Send initial snapshots
    socket.emit('init:state', {
      onlineUserIds: getOnlineUserIds(),
      voiceRooms: getVoiceRoomsSnapshot(),
    });

    if (wasOffline) {
      broadcastPresence(io, user.id);
    }

    socket.on('server:subscribe', ({ serverId }) => {
      const mem = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, user.id);
      if (mem) socket.join(`server:${serverId}`);
    });

    socket.on('dm:subscribe', ({ dmId }) => {
      if (userCanAccessDm(user.id, dmId)) socket.join(`dm:${dmId}`);
    });

    // ---- Messages ----
    socket.on('message:send', (payload, ack) => {
      try {
        const { scopeType, scopeId, content, replyToId, attachments } = payload || {};
        const cleanContent = typeof content === 'string' ? content.trim().slice(0, 4000) : '';
        const cleanAttachments = Array.isArray(attachments) ? attachments.slice(0, 8) : [];
        if (!cleanContent && cleanAttachments.length === 0) {
          return ack?.({ error: 'Mensagem vazia.' });
        }

        let targetRoom = null;
        let peerId = null;
        if (scopeType === 'channel') {
          const ch = userCanAccessChannel(user.id, scopeId);
          if (!ch) return ack?.({ error: 'Sem acesso a este canal.' });
          targetRoom = `server:${ch.server_id}`;
        } else if (scopeType === 'dm') {
          const dm = userCanAccessDm(user.id, scopeId);
          if (!dm) return ack?.({ error: 'Sem acesso a esta conversa.' });
          targetRoom = `dm:${dm.id}`;
          peerId = dm.user_a === user.id ? dm.user_b : dm.user_a;
          db.prepare('UPDATE dm_threads SET updated_at = ? WHERE id = ?').run(Date.now(), dm.id);
        } else {
          return ack?.({ error: 'Destino inválido.' });
        }

        const id = `msg_${crypto.randomUUID()}`;
        const now = Date.now();
        db.prepare(`
          INSERT INTO messages (id, scope_type, scope_id, author_id, content, reply_to_id, attachments_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, scopeType, scopeId, user.id, cleanContent, replyToId || null, JSON.stringify(cleanAttachments), now);

        const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
        const [msg] = hydrateMessages([row]);

        if (scopeType === 'dm' && peerId) {
          emitToUser(io, user.id, 'message:new', msg);
          emitToUser(io, peerId, 'message:new', msg);
        } else {
          io.to(targetRoom).emit('message:new', msg);
        }

        ack?.({ ok: true, message: msg });
      } catch (err) {
        console.error('message:send error', err);
        ack?.({ error: 'Erro ao enviar mensagem.' });
      }
    });

    socket.on('message:edit', ({ messageId, content }, ack) => {
      try {
        const cleanContent = typeof content === 'string' ? content.trim().slice(0, 4000) : '';
        if (!cleanContent) return ack?.({ error: 'Conteúdo vazio.' });
        const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
        if (!row) return ack?.({ error: 'Mensagem não encontrada.' });
        if (row.author_id !== user.id) return ack?.({ error: 'Você só pode editar suas mensagens.' });

        const now = Date.now();
        db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(cleanContent, now, messageId);
        const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
        const [msg] = hydrateMessages([updated]);

        if (row.scope_type === 'channel') {
          const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(row.scope_id);
          if (ch) io.to(`server:${ch.server_id}`).emit('message:updated', msg);
        } else {
          const dm = db.prepare('SELECT user_a, user_b FROM dm_threads WHERE id = ?').get(row.scope_id);
          if (dm) {
            emitToUser(io, dm.user_a, 'message:updated', msg);
            emitToUser(io, dm.user_b, 'message:updated', msg);
          }
        }
        ack?.({ ok: true, message: msg });
      } catch (err) {
        ack?.({ error: 'Erro ao editar mensagem.' });
      }
    });

    socket.on('message:delete', ({ messageId }, ack) => {
      try {
        const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
        if (!row) return ack?.({ error: 'Mensagem não encontrada.' });

        let canDelete = row.author_id === user.id;
        let serverId = null;
        if (row.scope_type === 'channel') {
          const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(row.scope_id);
          serverId = ch?.server_id;
          if (!canDelete && serverId) {
            const mem = db.prepare('SELECT role FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, user.id);
            if (mem && (mem.role === 'owner' || mem.role === 'admin')) canDelete = true;
          }
        }
        if (!canDelete) return ack?.({ error: 'Sem permissão para apagar.' });

        db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
        const ev = { messageId, scopeType: row.scope_type, scopeId: row.scope_id };
        if (row.scope_type === 'channel' && serverId) {
          io.to(`server:${serverId}`).emit('message:deleted', ev);
        } else {
          const dm = db.prepare('SELECT user_a, user_b FROM dm_threads WHERE id = ?').get(row.scope_id);
          if (dm) {
            emitToUser(io, dm.user_a, 'message:deleted', ev);
            emitToUser(io, dm.user_b, 'message:deleted', ev);
          }
        }
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ error: 'Erro ao apagar mensagem.' });
      }
    });

    socket.on('reaction:toggle', ({ messageId, emoji }) => {
      if (!messageId || !emoji || typeof emoji !== 'string' || emoji.length > 16) return;
      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!row) return;

      const existing = db.prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(
        messageId, user.id, emoji
      );
      if (existing) {
        db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
          messageId, user.id, emoji
        );
      } else {
        db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
          messageId, user.id, emoji, Date.now()
        );
      }

      const [hydrated] = hydrateMessages([row]);
      const payload = {
        messageId,
        scopeType: row.scope_type,
        scopeId: row.scope_id,
        reactions: hydrated.reactions,
      };
      if (row.scope_type === 'channel') {
        const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(row.scope_id);
        if (ch) io.to(`server:${ch.server_id}`).emit('reaction:updated', payload);
      } else {
        const dm = db.prepare('SELECT user_a, user_b FROM dm_threads WHERE id = ?').get(row.scope_id);
        if (dm) {
          emitToUser(io, dm.user_a, 'reaction:updated', payload);
          emitToUser(io, dm.user_b, 'reaction:updated', payload);
        }
      }
    });

    // ---- Typing ----
    socket.on('typing:start', ({ scopeType, scopeId }) => {
      const payload = { scopeType, scopeId, userId: user.id, displayName: user.displayName };
      if (scopeType === 'channel') {
        const ch = userCanAccessChannel(user.id, scopeId);
        if (ch) socket.to(`server:${ch.server_id}`).emit('typing:update', { ...payload, active: true });
      } else if (scopeType === 'dm') {
        const dm = userCanAccessDm(user.id, scopeId);
        if (dm) {
          const peerId = dm.user_a === user.id ? dm.user_b : dm.user_a;
          emitToUser(io, peerId, 'typing:update', { ...payload, active: true });
        }
      }
    });

    socket.on('typing:stop', ({ scopeType, scopeId }) => {
      const payload = { scopeType, scopeId, userId: user.id, displayName: user.displayName };
      if (scopeType === 'channel') {
        const ch = userCanAccessChannel(user.id, scopeId);
        if (ch) socket.to(`server:${ch.server_id}`).emit('typing:update', { ...payload, active: false });
      } else if (scopeType === 'dm') {
        const dm = userCanAccessDm(user.id, scopeId);
        if (dm) {
          const peerId = dm.user_a === user.id ? dm.user_b : dm.user_a;
          emitToUser(io, peerId, 'typing:update', { ...payload, active: false });
        }
      }
    });

    // ---- Voice / Video / Screen Share Rooms ----
    socket.on('voice:join', ({ roomId, muted = false, deafened = false, cameraOn = false, screenOn = false }, ack) => {
      try {
        if (!roomId || typeof roomId !== 'string') return ack?.({ error: 'Sala inválida.' });

        // Validate access
        if (roomId.startsWith('dm_')) {
          if (!userCanAccessDm(user.id, roomId)) return ack?.({ error: 'Sem acesso a esta call privada.' });
        } else {
          const ch = userCanAccessChannel(user.id, roomId);
          if (!ch || ch.type !== 'voice') return ack?.({ error: 'Canal de voz não encontrado.' });
        }

        // Leave previous voice room if any
        if (socketVoiceRoom.has(socket.id)) {
          removeFromVoice(io, socket);
        }

        if (!voiceRooms.has(roomId)) voiceRooms.set(roomId, new Map());
        const room = voiceRooms.get(roomId);

        const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        const participant = {
          socketId: socket.id,
          userId: user.id,
          user: freshUser ? {
            id: freshUser.id,
            username: freshUser.username,
            displayName: freshUser.display_name,
            avatarColor: freshUser.avatar_color,
            avatarUrl: freshUser.avatar_url || null,
          } : {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            avatarColor: user.avatarColor,
            avatarUrl: user.avatarUrl || null,
          },
          muted: Boolean(muted),
          deafened: Boolean(deafened),
          cameraOn: Boolean(cameraOn),
          screenOn: Boolean(screenOn),
          speaking: false,
          cameraStreamId: null,
          screenStreamId: null,
        };

        const existingPeers = Array.from(room.values());
        room.set(socket.id, participant);
        socketVoiceRoom.set(socket.id, roomId);
        socket.join(`voice:${roomId}`);

        socket.to(`voice:${roomId}`).emit('voice:peer-joined', { roomId, peer: participant });
        io.emit('voice:rooms-update', getVoiceRoomsSnapshot());

        ack?.({ ok: true, roomId, peers: existingPeers, self: participant });
      } catch (err) {
        console.error('voice:join error', err);
        ack?.({ error: 'Erro ao entrar na call.' });
      }
    });

    socket.on('voice:leave', () => {
      removeFromVoice(io, socket);
    });

    socket.on('voice:state', (patch) => {
      const roomId = socketVoiceRoom.get(socket.id);
      if (!roomId) return;
      const room = voiceRooms.get(roomId);
      const p = room?.get(socket.id);
      if (!p) return;

      const allowed = ['muted', 'deafened', 'cameraOn', 'screenOn', 'speaking', 'cameraStreamId', 'screenStreamId'];
      for (const k of allowed) {
        if (k in (patch || {})) p[k] = patch[k];
      }

      socket.to(`voice:${roomId}`).emit('voice:peer-state', {
        roomId,
        socketId: socket.id,
        userId: p.userId,
        state: {
          muted: p.muted,
          deafened: p.deafened,
          cameraOn: p.cameraOn,
          screenOn: p.screenOn,
          speaking: p.speaking,
          cameraStreamId: p.cameraStreamId,
          screenStreamId: p.screenStreamId,
        },
      });
      // Broadcast room snapshot on non-speaking changes so sidebar stays accurate
      if (
        'muted' in (patch || {}) ||
        'deafened' in (patch || {}) ||
        'cameraOn' in (patch || {}) ||
        'screenOn' in (patch || {})
      ) {
        io.emit('voice:rooms-update', getVoiceRoomsSnapshot());
      }
    });

    // ---- WebRTC Signaling ----
    socket.on('rtc:offer', ({ to, sdp, meta }) => {
      if (!to || !sdp) return;
      io.to(to).emit('rtc:offer', { from: socket.id, sdp, meta: meta || {} });
    });

    socket.on('rtc:answer', ({ to, sdp }) => {
      if (!to || !sdp) return;
      io.to(to).emit('rtc:answer', { from: socket.id, sdp });
    });

    socket.on('rtc:ice-candidate', ({ to, candidate }) => {
      if (!to || !candidate) return;
      io.to(to).emit('rtc:ice-candidate', { from: socket.id, candidate });
    });

    socket.on('rtc:stream-meta', ({ to, streams }) => {
      const roomId = socketVoiceRoom.get(socket.id);
      if (!roomId) return;
      const payload = { from: socket.id, streams: streams || {} };
      if (to) {
        io.to(to).emit('rtc:stream-meta', payload);
      } else {
        socket.to(`voice:${roomId}`).emit('rtc:stream-meta', payload);
      }
    });

    // ---- 1-on-1 PV Calling ----
    socket.on('call:invite', ({ dmId, toUserId, video = false }, ack) => {
      let threadId = dmId;
      if (!threadId && toUserId) {
        threadId = getOrCreateDmThread(user.id, toUserId).id;
      }
      const dm = userCanAccessDm(user.id, threadId);
      if (!dm) return ack?.({ error: 'Conversa inválida.' });

      const peerId = dm.user_a === user.id ? dm.user_b : dm.user_a;
      const peerOnline = userSockets.has(peerId) && userSockets.get(peerId).size > 0;
      if (!peerOnline) {
        return ack?.({ error: 'Este usuário está offline no momento.', dmId: threadId });
      }

      pendingCalls.set(threadId, { fromUserId: user.id, toUserId: peerId, video: Boolean(video), createdAt: Date.now() });
      emitToUser(io, peerId, 'call:incoming', {
        dmId: threadId,
        from: user,
        video: Boolean(video),
      });
      ack?.({ ok: true, dmId: threadId });
    });

    socket.on('call:accept', ({ dmId }) => {
      const invite = pendingCalls.get(dmId);
      pendingCalls.delete(dmId);
      if (!invite) return;
      emitToUser(io, invite.fromUserId, 'call:accepted', { dmId, by: user });
    });

    socket.on('call:decline', ({ dmId }) => {
      const invite = pendingCalls.get(dmId);
      pendingCalls.delete(dmId);
      if (!invite) return;
      emitToUser(io, invite.fromUserId, 'call:declined', { dmId, by: user });
    });

    socket.on('call:cancel', ({ dmId }) => {
      const invite = pendingCalls.get(dmId);
      pendingCalls.delete(dmId);
      if (!invite) return;
      emitToUser(io, invite.toUserId, 'call:canceled', { dmId, by: user });
    });

    // ---- Disconnect ----
    socket.on('disconnect', () => {
      removeFromVoice(io, socket);
      const sockets = userSockets.get(user.id);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          userSockets.delete(user.id);
          broadcastPresence(io, user.id);
        }
      }
    });
  });
}
