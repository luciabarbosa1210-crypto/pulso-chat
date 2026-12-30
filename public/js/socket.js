import { state, notify, currentScope } from './state.js';
import { bindRtcSocket, joinVoiceRoom } from './webrtc.js';
import { sounds } from './sounds.js';
import { toast } from './utils.js';
import { api } from './api.js';

let socket = null;

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function connectSocket() {
  disconnectSocket();
  socket = window.io({
    auth: { token: state.token },
    transports: ['websocket', 'polling'],
  });

  bindRtcSocket(socket);

  socket.on('init:state', ({ onlineUserIds, voiceRooms }) => {
    state.onlineUserIds = new Set(onlineUserIds || []);
    state.voiceRooms = voiceRooms || {};
    notify('presence');
    notify('voice-rooms');
  });

  socket.on('presence:update', ({ userId, online, status }) => {
    if (online) state.onlineUserIds.add(userId);
    else state.onlineUserIds.delete(userId);

    // Update cached members & DM peers status
    for (const srvId of Object.keys(state.membersByServer)) {
      const m = state.membersByServer[srvId].find((x) => x.id === userId);
      if (m) {
        m.online = online;
        if (status && status !== 'offline') m.statusPref = status;
      }
    }
    const dm = state.dms.find((d) => d.peer?.id === userId);
    if (dm && status && status !== 'offline') {
      dm.peer.statusPref = status;
    }
    notify('presence');
  });

  socket.on('user:updated', (updated) => {
    if (state.user?.id === updated.id) state.user = updated;
    for (const srvId of Object.keys(state.membersByServer)) {
      const m = state.membersByServer[srvId].find((x) => x.id === updated.id);
      if (m) Object.assign(m, updated);
    }
    for (const dm of state.dms) {
      if (dm.peer?.id === updated.id) Object.assign(dm.peer, updated);
    }
    notify('all');
  });

  socket.on('voice:rooms-update', (snapshot) => {
    state.voiceRooms = snapshot || {};
    notify('voice-rooms');
  });

  socket.on('message:new', (msg) => {
    const list = state.messagesByScope[msg.scopeId];
    if (list && !list.some((m) => m.id === msg.id)) {
      list.push(msg);
    }

    // Ensure DM thread appears in list
    if (msg.scopeType === 'dm') {
      let dm = state.dms.find((d) => d.id === msg.scopeId);
      if (!dm) {
        api.me().then((data) => {
          state.dms = data.dms || [];
          notify('sidebar');
        }).catch(() => {});
      } else {
        dm.updatedAt = msg.createdAt;
        dm.lastMessage = {
          content: msg.content || (msg.attachments?.length ? 'Anexo' : ''),
          authorId: msg.authorId,
          createdAt: msg.createdAt,
        };
        state.dms.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      }
    }

    const cur = currentScope();
    const isViewing = cur && cur.scopeType === msg.scopeType && cur.scopeId === msg.scopeId;
    if (msg.authorId !== state.user?.id) {
      if (!isViewing || document.hidden) {
        state.unread[msg.scopeId] = (state.unread[msg.scopeId] || 0) + 1;
        sounds.message();
        maybeDesktopNotify(msg);
      }
    }

    notify(isViewing ? 'messages' : 'sidebar');
  });

  socket.on('message:updated', (msg) => {
    const list = state.messagesByScope[msg.scopeId];
    if (!list) return;
    const idx = list.findIndex((m) => m.id === msg.id);
    if (idx !== -1) {
      list[idx] = msg;
      notify('messages');
    }
  });

  socket.on('message:deleted', ({ messageId, scopeId }) => {
    const list = state.messagesByScope[scopeId];
    if (!list) return;
    state.messagesByScope[scopeId] = list.filter((m) => m.id !== messageId);
    notify('messages');
  });

  socket.on('reaction:updated', ({ messageId, scopeId, reactions }) => {
    const list = state.messagesByScope[scopeId];
    if (!list) return;
    const m = list.find((x) => x.id === messageId);
    if (m) {
      m.reactions = reactions;
      notify('messages');
    }
  });

  socket.on('typing:update', ({ scopeId, userId, displayName, active }) => {
    if (userId === state.user?.id) return;
    if (!state.typingByScope[scopeId]) state.typingByScope[scopeId] = new Map();
    const map = state.typingByScope[scopeId];
    if (active) {
      const prev = map.get(userId);
      if (prev?.timeout) clearTimeout(prev.timeout);
      const timeout = setTimeout(() => {
        map.delete(userId);
        notify('typing');
      }, 4000);
      map.set(userId, { displayName, timeout });
    } else {
      const prev = map.get(userId);
      if (prev?.timeout) clearTimeout(prev.timeout);
      map.delete(userId);
    }
    notify('typing');
  });

  socket.on('channel:created', (channel) => {
    const srv = state.servers.find((s) => s.id === channel.serverId);
    if (srv && !srv.channels.some((c) => c.id === channel.id)) {
      srv.channels.push(channel);
      notify('sidebar');
    }
  });

  socket.on('channel:deleted', ({ serverId, channelId }) => {
    const srv = state.servers.find((s) => s.id === serverId);
    if (!srv) return;
    srv.channels = srv.channels.filter((c) => c.id !== channelId);
    if (state.activeChannelId === channelId) {
      state.activeChannelId = srv.channels[0]?.id || null;
      notify('all');
    } else {
      notify('sidebar');
    }
  });

  socket.on('server:member-joined', ({ serverId, user }) => {
    const list = state.membersByServer[serverId];
    if (list && !list.some((m) => m.id === user.id)) {
      list.push({ ...user, role: 'member', online: true });
      notify('members');
    }
  });

  socket.on('dm:created', (dm) => {
    if (!state.dms.some((d) => d.id === dm.id)) {
      state.dms.unshift(dm);
      socket.emit('dm:subscribe', { dmId: dm.id });
      notify('sidebar');
    }
  });

  // ---- 1-on-1 PV Calling ----
  socket.on('call:incoming', ({ dmId, from, video }) => {
    state.incomingCall = { dmId, from, video };
    sounds.startRing();
    notify('call-ring');
  });

  socket.on('call:accepted', async ({ dmId, by }) => {
    sounds.stopRing();
    const out = state.outgoingCall;
    state.outgoingCall = null;
    notify('call-ring');
    toast(`${by.displayName} atendeu a chamada!`, 'success');
    await joinVoiceRoom({
      roomId: dmId,
      roomName: `PV • ${by.displayName}`,
      isDm: true,
      startWithVideo: Boolean(out?.video),
    });
    state.mode = 'dm';
    state.activeDmId = dmId;
    notify('all');
  });

  socket.on('call:declined', ({ by }) => {
    sounds.stopRing();
    state.outgoingCall = null;
    notify('call-ring');
    toast(`${by.displayName} recusou a chamada.`, 'info');
  });

  socket.on('call:canceled', () => {
    sounds.stopRing();
    state.incomingCall = null;
    notify('call-ring');
  });

  return socket;
}

function maybeDesktopNotify(msg) {
  if (!state.prefs.notifications || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const title = msg.scopeType === 'dm'
      ? `PV de ${msg.author?.displayName || 'Alguém'}`
      : `${msg.author?.displayName || 'Alguém'} no Pulso`;
    new Notification(title, {
      body: (msg.content || 'Enviou um anexo').slice(0, 100),
      icon: '/icons/icon-192.png',
    });
  } catch {}
}
