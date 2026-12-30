import { api } from './api.js';
import {
  state,
  setToken,
  onChange,
  notify,
  getActiveServer,
  getActiveChannel,
  getActiveDm,
} from './state.js';
import { connectSocket, getSocket } from './socket.js';
import { joinVoiceRoom } from './webrtc.js';
import { sounds } from './sounds.js';
import { ICONS, avatarHtml, escapeHtml, toast } from './utils.js';
import { renderAuthScreen } from './ui/auth.js';
import { renderRailHtml, renderSidebarHtml, bindSidebarEvents } from './ui/sidebar.js';
import { renderChatViewHtml, bindChatEvents } from './ui/chat.js';
import { renderVoiceStageHtml, renderActiveCallStageHtml, bindVoiceEvents } from './ui/voice.js';
import { renderMembersHtml, bindMembersEvents } from './ui/members.js';
import { renderCallRing } from './ui/call-ring.js';

const appRoot = document.getElementById('app');

// Register PWA service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
});

let dmSearchQuery = '';
let dmSearchResults = [];
let dmCallExpanded = false;

async function ensureMembersLoaded(serverId) {
  if (!serverId) return;
  try {
    const { members } = await api.serverMembers(serverId);
    state.membersByServer[serverId] = members;
  } catch {}
}

async function ensureMessagesLoaded(scopeType, scopeId) {
  if (!scopeId || state.messagesByScope[scopeId]) return;
  try {
    const data = await api.messages(scopeType, scopeId);
    state.messagesByScope[scopeId] = data.messages;
    state.hasMoreByScope[scopeId] = data.hasMore;
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadDmUsers(q = '') {
  try {
    const { users } = await api.searchUsers(q);
    dmSearchResults = users;
  } catch {
    dmSearchResults = [];
  }
}

const actions = {
  async selectServer(serverId) {
    state.mode = 'server';
    state.activeServerId = serverId;
    state.drawerOpen = false;
    state.replyTo = null;
    state.editingMessageId = null;
    state.pendingAttachments = [];
    state.emojiPickerOpen = false;
    const srv = getActiveServer();
    const firstText = srv?.channels.find((c) => c.type === 'text') || srv?.channels[0];
    state.activeChannelId = firstText?.id || null;
    if (firstText) state.unread[firstText.id] = 0;

    await Promise.all([
      ensureMembersLoaded(serverId),
      firstText?.type === 'text' ? ensureMessagesLoaded('channel', firstText.id) : null,
    ]);
    renderApp();
  },

  async selectChannel(channelId) {
    state.mode = 'server';
    state.activeChannelId = channelId;
    state.drawerOpen = false;
    state.unread[channelId] = 0;
    state.replyTo = null;
    state.editingMessageId = null;
    state.pendingAttachments = [];
    state.emojiPickerOpen = false;

    const ch = getActiveChannel();
    if (ch?.type === 'text') {
      await ensureMessagesLoaded('channel', ch.id);
    }
    renderApp();
  },

  async openDmMode(dmId = null) {
    state.mode = 'dm';
    state.activeDmId = dmId;
    state.drawerOpen = false;
    state.replyTo = null;
    state.editingMessageId = null;
    state.pendingAttachments = [];
    state.emojiPickerOpen = false;
    dmCallExpanded = false;

    if (dmId) {
      state.unread[dmId] = 0;
      await ensureMessagesLoaded('dm', dmId);
    } else {
      await loadDmUsers(dmSearchQuery);
    }
    renderApp();
  },

  async openDmWithUser(userId) {
    try {
      const { dm } = await api.openDm(userId);
      if (!state.dms.some((d) => d.id === dm.id)) {
        state.dms.unshift(dm);
        getSocket()?.emit('dm:subscribe', { dmId: dm.id });
      }
      await actions.openDmMode(dm.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  },

  async callUser(userId, video = false) {
    try {
      const { dm } = await api.openDm(userId);
      if (!state.dms.some((d) => d.id === dm.id)) {
        state.dms.unshift(dm);
        getSocket()?.emit('dm:subscribe', { dmId: dm.id });
      }
      state.mode = 'dm';
      state.activeDmId = dm.id;
      await ensureMessagesLoaded('dm', dm.id);
      renderApp();

      getSocket()?.emit('call:invite', { dmId: dm.id, toUserId: userId, video }, (res) => {
        if (res?.error) {
          toast(res.error, 'info');
          return;
        }
        state.outgoingCall = { dmId: dm.id, toUser: dm.peer, video };
        sounds.startRing();
        notify('call-ring');
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  },

  async goToActiveCall() {
    if (!state.voice.connected) return;
    if (state.voice.isDm) {
      state.mode = 'dm';
      state.activeDmId = state.voice.roomId;
      dmCallExpanded = true;
      await ensureMessagesLoaded('dm', state.voice.roomId);
      renderApp();
      return;
    }
    // Find server containing this voice channel
    for (const srv of state.servers) {
      if (srv.channels.some((c) => c.id === state.voice.roomId)) {
        state.mode = 'server';
        state.activeServerId = srv.id;
        state.activeChannelId = state.voice.roomId;
        state.drawerOpen = false;
        renderApp();
        return;
      }
    }
  },

  onLogout() {
    renderAuthScreen(appRoot, bootstrap);
  },
};

function renderMainHtml() {
  if (state.mode === 'dm') {
    const dm = getActiveDm();
    if (!dm) {
      // DM Hub (search users)
      return `
        <main class="main">
          <header class="main-header">
            <div class="main-header-left">
              <button type="button" class="icon-btn mobile-menu-btn" id="mobile-menu-btn" aria-label="Abrir menu">${ICONS.menu}</button>
              <span style="display:inline-flex;color:#60a5fa">${ICONS.users}</span>
              <h1 class="main-header-title">Encontrar pessoas</h1>
            </div>
          </header>
          <section class="dm-hub">
            <div>
              <h2 style="margin:0 0 4px;font-family:var(--font-display);font-size:21px;font-weight:800">Converse ou ligue no PV</h2>
              <p style="margin:0;color:var(--text-muted);font-size:13.5px">Procure qualquer pessoa pelo nome ou @usuário para mandar mensagem privada ou iniciar uma chamada em tempo real.</p>
            </div>
            <form class="dm-search-box" id="dm-search-form">
              <input class="input" id="dm-search-input" placeholder="Buscar por nome ou @usuário…" value="${escapeHtml(dmSearchQuery)}" />
              <button type="submit" class="btn btn-primary">${ICONS.search} Buscar</button>
            </form>
            <div class="user-card-grid">
              ${dmSearchResults.length === 0 ? `
                <div class="info-note" style="grid-column:1/-1">
                  Nenhum outro usuário encontrado ainda. Compartilhe o link do <strong>Pulso</strong> com um amigo para conversar no PV ou entrar em call!
                </div>
              ` : dmSearchResults.map((u) => {
                const online = state.onlineUserIds.has(u.id);
                return `
                  <div class="user-card">
                    ${avatarHtml(u, 'md', { presence: true, online })}
                    <div class="user-card-info">
                      <div class="user-card-name">${escapeHtml(u.displayName)}</div>
                      <div class="user-card-tag">@${escapeHtml(u.username)} • ${online ? 'Online' : 'Offline'}</div>
                    </div>
                    <div class="user-card-btns">
                      <button type="button" class="icon-btn" data-hub-dm="${escapeHtml(u.id)}" title="Mandar mensagem">${ICONS.message}</button>
                      <button type="button" class="icon-btn" data-hub-call="${escapeHtml(u.id)}" title="Ligar agora">${ICONS.phone}</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        </main>
      `;
    }

    const peer = dm.peer;
    const online = state.onlineUserIds.has(peer?.id);
    const inThisCall = state.voice.connected && state.voice.roomId === dm.id;
    const othersInCall = (state.voiceRooms[dm.id]?.length || 0) > 0 && !inThisCall;

    return `
      <main class="main">
        <header class="main-header">
          <div class="main-header-left">
            <button type="button" class="icon-btn mobile-menu-btn" id="mobile-menu-btn" aria-label="Abrir menu">${ICONS.menu}</button>
            ${avatarHtml(peer, 'sm', { presence: true, online })}
            <h1 class="main-header-title">${escapeHtml(peer?.displayName || 'Usuário')}</h1>
            <span class="main-header-topic">${online ? 'Online agora' : '@' + escapeHtml(peer?.username || '')}</span>
          </div>
          <div class="main-header-actions">
            ${inThisCall ? `
              <button type="button" class="btn btn-sm ${dmCallExpanded ? 'btn-primary' : 'btn-secondary'}" id="toggle-dm-stage">
                ${dmCallExpanded ? 'Ver chat' : 'Ver call'}
              </button>
            ` : `
              <button type="button" class="icon-btn" id="dm-call-voice" title="Chamada de voz no PV">${ICONS.phone}</button>
              <button type="button" class="icon-btn" id="dm-call-video" title="Chamada de vídeo no PV">${ICONS.video}</button>
            `}
          </div>
        </header>
        ${othersInCall ? `
          <div class="inline-voice-banner">
            <span>● ${escapeHtml(peer.displayName)} está em chamada neste PV</span>
            <button type="button" class="btn btn-success btn-sm" id="join-dm-call-btn">Entrar</button>
          </div>
        ` : ''}
        ${inThisCall && dmCallExpanded
          ? renderActiveCallStageHtml()
          : renderChatViewHtml({
              title: peer?.displayName || 'Usuário',
              subtitle: peer?.bio || '',
              isDm: true,
              peer,
              scopeId: dm.id,
            })}
      </main>
    `;
  }

  // Server view
  const srv = getActiveServer();
  const ch = getActiveChannel();
  if (!srv || !ch) {
    return `
      <main class="main">
        <header class="main-header">
          <div class="main-header-left">
            <button type="button" class="icon-btn mobile-menu-btn" id="mobile-menu-btn" aria-label="Abrir menu">${ICONS.menu}</button>
            <h1 class="main-header-title">Pulso</h1>
          </div>
        </header>
        <div class="voice-empty-lobby">
          <h2>Selecione um canal</h2>
          <p>Escolha um canal de texto para conversar ou uma sala de voz para entrar em call.</p>
        </div>
      </main>
    `;
  }

  return `
    <main class="main">
      <header class="main-header">
        <div class="main-header-left">
          <button type="button" class="icon-btn mobile-menu-btn" id="mobile-menu-btn" aria-label="Abrir menu">${ICONS.menu}</button>
          <span style="display:inline-flex;color:${ch.type === 'voice' ? 'var(--emerald-bright)' : 'var(--text-muted)'}">
            ${ch.type === 'voice' ? ICONS.volume : ICONS.hash}
          </span>
          <h1 class="main-header-title">${escapeHtml(ch.name)}</h1>
          ${ch.topic ? `<span class="main-header-topic">${escapeHtml(ch.topic)}</span>` : ''}
        </div>
        <div class="main-header-actions">
          <button type="button" class="icon-btn ${state.membersOpen ? 'active' : ''}" id="toggle-members-btn" title="Membros">${ICONS.users}</button>
        </div>
      </header>
      ${ch.type === 'voice'
        ? renderVoiceStageHtml(ch)
        : renderChatViewHtml({
            title: ch.name,
            subtitle: ch.topic,
            isDm: false,
            scopeId: ch.id,
          })}
    </main>
  `;
}

function renderApp() {
  if (!state.user) return;
  const isDm = state.mode === 'dm';
  const showMembers = !isDm && state.membersOpen;

  // Preserve chat composer text & focus across re-renders
  const prevInput = document.getElementById('chat-input');
  const prevText = prevInput?.value || '';
  const hadFocus = document.activeElement === prevInput;

  const classes = ['shell'];
  if (isDm) classes.push('dm-view');
  else if (!showMembers) classes.push('members-hidden');
  if (state.drawerOpen) classes.push('drawer-open');
  if (state.membersMobileOpen) classes.push('members-mobile-open');

  appRoot.innerHTML = `
    <div class="${classes.join(' ')}">
      ${renderRailHtml()}
      ${renderSidebarHtml()}
      ${renderMainHtml()}
      ${!isDm ? `<aside class="members" aria-label="Membros do servidor">${renderMembersHtml()}</aside>` : ''}
      <div class="drawer-backdrop" id="drawer-backdrop"></div>
    </div>
  `;

  // Bind Rail & Sidebar
  bindSidebarEvents(appRoot, actions);

  // Mobile drawer & members toggle
  appRoot.querySelector('#mobile-menu-btn')?.addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    state.membersMobileOpen = false;
    renderApp();
  });
  appRoot.querySelector('#toggle-members-btn')?.addEventListener('click', () => {
    if (window.innerWidth <= 1120) {
      state.membersMobileOpen = !state.membersMobileOpen;
      state.drawerOpen = false;
    } else {
      state.membersOpen = !state.membersOpen;
    }
    renderApp();
  });
  appRoot.querySelector('#drawer-backdrop')?.addEventListener('click', () => {
    state.drawerOpen = false;
    state.membersMobileOpen = false;
    renderApp();
  });

  // Bind main view
  if (isDm) {
    const dm = getActiveDm();
    if (!dm) {
      appRoot.querySelector('#dm-search-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        dmSearchQuery = appRoot.querySelector('#dm-search-input').value.trim();
        await loadDmUsers(dmSearchQuery);
        renderApp();
      });
      appRoot.querySelectorAll('[data-hub-dm]').forEach((b) => {
        b.addEventListener('click', () => actions.openDmWithUser(b.dataset.hubDm));
      });
      appRoot.querySelectorAll('[data-hub-call]').forEach((b) => {
        b.addEventListener('click', () => actions.callUser(b.dataset.hubCall, false));
      });
    } else {
      const inThisCall = state.voice.connected && state.voice.roomId === dm.id;
      appRoot.querySelector('#dm-call-voice')?.addEventListener('click', () => actions.callUser(dm.peer.id, false));
      appRoot.querySelector('#dm-call-video')?.addEventListener('click', () => actions.callUser(dm.peer.id, true));
      appRoot.querySelector('#toggle-dm-stage')?.addEventListener('click', () => {
        dmCallExpanded = !dmCallExpanded;
        renderApp();
      });
      appRoot.querySelector('#join-dm-call-btn')?.addEventListener('click', async () => {
        await joinVoiceRoom({ roomId: dm.id, roomName: `PV • ${dm.peer.displayName}`, isDm: true });
        dmCallExpanded = true;
        renderApp();
      });

      if (inThisCall && dmCallExpanded) {
        bindVoiceEvents(appRoot, { id: dm.id, name: `PV • ${dm.peer.displayName}` });
      } else {
        bindChatEvents(appRoot, actions);
      }
    }
  } else {
    const ch = getActiveChannel();
    if (ch?.type === 'voice') bindVoiceEvents(appRoot, ch);
    else if (ch?.type === 'text') bindChatEvents(appRoot, actions);

    const membersEl = appRoot.querySelector('.members');
    if (membersEl) bindMembersEvents(membersEl, actions);
  }

  // Restore composer draft & focus
  const newInput = document.getElementById('chat-input');
  if (newInput && prevText) {
    newInput.value = prevText;
    newInput.style.height = 'auto';
    newInput.style.height = `${Math.min(newInput.scrollHeight, 140)}px`;
  }
  if (newInput && hadFocus) newInput.focus();

  renderCallRing();
}

// Coalesced reactive updates
let renderQueued = false;
onChange((topic) => {
  if (topic === 'call-ring') {
    renderCallRing();
    return;
  }
  if (topic === 'voice-speaking') {
    // Lightweight speaking ring update without tearing down videos!
    const localTile = appRoot.querySelector('.voice-tile[data-pin-key="local-cam"]');
    if (localTile) localTile.classList.toggle('speaking', state.voice.speaking);
    const ubAvatar = appRoot.querySelector('#user-bar-settings .avatar');
    if (ubAvatar) ubAvatar.classList.toggle('speaking-ring', state.voice.speaking);
    return;
  }
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderApp();
  });
});

async function bootstrap() {
  if (!state.token) {
    renderAuthScreen(appRoot, bootstrap);
    return;
  }
  try {
    const data = await api.me();
    state.user = data.user;
    state.servers = data.servers || [];
    state.dms = data.dms || [];
    state.onlineUserIds = new Set(data.onlineUserIds || []);
    state.voiceRooms = data.voiceRooms || {};

    connectSocket();

    // Auto-join invite code from URL (?convite=CODE)
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('convite');
    if (invite) {
      try {
        const { server } = await api.joinServer(invite);
        if (!state.servers.some((s) => s.id === server.id)) state.servers.push(server);
        state.activeServerId = server.id;
        toast(`Você entrou em "${server.name}" pelo convite!`, 'success');
      } catch {}
      window.history.replaceState({}, '', '/');
    }

    if (!state.activeServerId && state.servers.length > 0) {
      state.activeServerId = state.servers[0].id;
    }
    if (state.activeServerId) {
      await actions.selectServer(state.activeServerId);
    } else {
      await actions.openDmMode(null);
    }
  } catch (err) {
    if (err.status === 401) {
      setToken(null);
      renderAuthScreen(appRoot, bootstrap);
    } else {
      appRoot.innerHTML = `<div class="boot-loader"><p>Erro ao conectar: ${escapeHtml(err.message)}</p><button class="btn btn-primary" onclick="location.reload()">Tentar novamente</button></div>`;
    }
  }
}

bootstrap();
