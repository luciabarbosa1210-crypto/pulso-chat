import { state, getActiveServer } from '../state.js';
import { api } from '../api.js';
import { toggleMute, toggleDeafen, toggleCamera, toggleScreenShare, leaveVoiceRoom } from '../webrtc.js';
import { ICONS, avatarHtml, escapeHtml, initials, toast } from '../utils.js';
import { openChannelModal, openInviteModal, openServerModal, openSettingsModal } from './modals.js';

export function renderRailHtml() {
  const totalDmUnread = state.dms.reduce((sum, d) => sum + (state.unread[d.id] || 0), 0);
  const homeActive = state.mode === 'dm';

  return `
    <nav class="rail" aria-label="Servidores e Mensagens Privadas">
      <button type="button" class="rail-btn home-btn ${homeActive ? 'active' : ''}" id="rail-home-btn" title="Mensagens Privadas (PV)">
        <img src="/icons/icon-192.png" alt="Pulso PV" />
        ${totalDmUnread > 0 ? `<span class="rail-badge">${totalDmUnread > 9 ? '9+' : totalDmUnread}</span>` : ''}
      </button>
      <div class="rail-sep"></div>
      ${state.servers.map((srv) => {
        const active = state.mode === 'server' && state.activeServerId === srv.id;
        const unread = srv.channels.reduce((sum, c) => sum + (state.unread[c.id] || 0), 0);
        const hasVoice = srv.channels.some((c) => c.type === 'voice' && (state.voiceRooms[c.id]?.length || 0) > 0);
        return `
          <button type="button"
            class="rail-btn ${active ? 'active' : ''}"
            data-server-id="${escapeHtml(srv.id)}"
            title="${escapeHtml(srv.name)}"
            style="${active ? `background:${escapeHtml(srv.iconColor || '#2563eb')}` : ''}"
          >
            ${escapeHtml(initials(srv.name))}
            ${hasVoice ? '<span class="rail-live-dot" title="Pessoas em call"></span>' : ''}
            ${unread > 0 ? `<span class="rail-badge">${unread > 9 ? '9+' : unread}</span>` : ''}
          </button>
        `;
      }).join('')}
      <button type="button" class="rail-btn add-btn" id="rail-add-server" title="Criar ou entrar em servidor">
        ${ICONS.plus}
      </button>
      <div class="rail-spacer"></div>
      <button type="button" class="rail-btn" id="rail-settings-btn" title="Configurações" style="width:42px;height:42px">
        ${ICONS.settings}
      </button>
    </nav>
  `;
}

export function renderSidebarHtml() {
  const srv = getActiveServer();
  const isDm = state.mode === 'dm';

  const voiceDockHtml = state.voice.connected ? `
    <div class="call-dock">
      <div class="call-dock-top">
        <div class="call-dock-info" id="call-dock-goto" title="Abrir sala da call">
          <div class="call-dock-status">
            <span style="width:8px;height:8px;border-radius:99px;background:var(--emerald-bright);display:inline-block"></span>
            Conectado na call
          </div>
          <div class="call-dock-room">${escapeHtml(state.voice.roomName)}</div>
        </div>
        <button type="button" class="icon-btn danger" id="call-dock-leave" title="Desligar" style="width:30px;height:30px">
          ${ICONS.phoneOff}
        </button>
      </div>
      <div class="call-dock-actions">
        <button type="button" class="call-dock-btn ${state.voice.muted ? 'muted' : ''}" id="dock-mute" title="${state.voice.muted ? 'Ativar microfone' : 'Mutar'}">
          ${state.voice.muted ? ICONS.micOff : ICONS.mic}
        </button>
        <button type="button" class="call-dock-btn ${state.voice.cameraOn ? 'active' : ''}" id="dock-cam" title="${state.voice.cameraOn ? 'Desligar câmera' : 'Ligar câmera'}">
          ${state.voice.cameraOn ? ICONS.video : ICONS.videoOff}
        </button>
        <button type="button" class="call-dock-btn ${state.voice.screenOn ? 'active' : ''}" id="dock-screen" title="${state.voice.screenOn ? 'Parar transmissão' : 'Transmitir tela'}">
          ${state.voice.screenOn ? ICONS.monitorOff : ICONS.monitor}
        </button>
        <button type="button" class="call-dock-btn hangup ${state.voice.deafened ? 'muted' : ''}" id="dock-deafen" title="${state.voice.deafened ? 'Ouvir áudio' : 'Ensurdecer'}">
          ${state.voice.deafened ? ICONS.headphoneOff : ICONS.headphones}
        </button>
      </div>
    </div>
  ` : '';

  const userBarHtml = `
    <div class="user-bar">
      <button type="button" class="user-bar-profile" id="user-bar-settings" title="Perfil e configurações">
        ${avatarHtml(state.user, 'sm', { presence: true, online: true, speaking: state.voice.speaking })}
        <div class="user-bar-names">
          <div class="user-bar-name">${escapeHtml(state.user.displayName)}</div>
          <div class="user-bar-tag">@${escapeHtml(state.user.username)}</div>
        </div>
      </button>
      <div class="user-bar-btns">
        <button type="button" class="icon-btn ${state.voice.muted ? 'danger' : ''}" id="ub-mute" title="Mutar / Desmutar" style="width:30px;height:30px">
          ${state.voice.muted ? ICONS.micOff : ICONS.mic}
        </button>
        <button type="button" class="icon-btn ${state.voice.deafened ? 'danger' : ''}" id="ub-deafen" title="Ensurdecer" style="width:30px;height:30px">
          ${state.voice.deafened ? ICONS.headphoneOff : ICONS.headphones}
        </button>
        <button type="button" class="icon-btn" id="ub-settings" title="Configurações" style="width:30px;height:30px">
          ${ICONS.settings}
        </button>
      </div>
    </div>
  `;

  if (isDm) {
    return `
      <aside class="sidebar" aria-label="Mensagens privadas">
        <div class="sidebar-header">
          <span class="sidebar-title">Mensagens (PV)</span>
          <button type="button" class="icon-btn" id="dm-hub-btn" title="Buscar pessoas">${ICONS.userPlus}</button>
        </div>
        <div class="sidebar-scroll">
          <div class="nav-section">
            <button type="button" class="nav-item ${state.activeDmId === null ? 'active' : ''}" id="nav-dm-hub">
              ${ICONS.users}
              <span class="nav-item-label">Encontrar pessoas</span>
            </button>
          </div>
          <div class="nav-section">
            <div class="nav-section-header"><span>Conversas diretas</span></div>
            ${state.dms.length === 0 ? `
              <div style="padding:10px 8px;font-size:12.5px;color:var(--text-dim)">
                Nenhuma conversa ainda. Clique em <strong>Encontrar pessoas</strong> para chamar alguém no PV.
              </div>
            ` : state.dms.map((dm) => {
              const active = state.activeDmId === dm.id;
              const online = state.onlineUserIds.has(dm.peer?.id);
              const unread = state.unread[dm.id] || 0;
              const inCall = (state.voiceRooms[dm.id]?.length || 0) > 0;
              return `
                <button type="button" class="nav-item ${active ? 'active' : ''}" data-dm-id="${escapeHtml(dm.id)}">
                  ${avatarHtml(dm.peer, 'sm', { presence: true, online })}
                  <span class="nav-item-label">
                    ${escapeHtml(dm.peer?.displayName || 'Usuário')}
                    ${inCall ? '<span class="nav-item-sub" style="color:var(--emerald-bright)">● Em chamada</span>' : dm.lastMessage ? `<span class="nav-item-sub">${escapeHtml(dm.lastMessage.content)}</span>` : ''}
                  </span>
                  ${unread > 0 ? `<span class="nav-item-badge">${unread}</span>` : ''}
                </button>
              `;
            }).join('')}
          </div>
        </div>
        ${voiceDockHtml}
        ${userBarHtml}
      </aside>
    `;
  }

  const textChannels = (srv?.channels || []).filter((c) => c.type === 'text');
  const voiceChannels = (srv?.channels || []).filter((c) => c.type === 'voice');
  const canManage = srv?.role === 'owner' || srv?.role === 'admin';

  return `
    <aside class="sidebar" aria-label="Canais do servidor">
      <div class="sidebar-header">
        <span class="sidebar-title">${escapeHtml(srv?.name || 'Pulso')}</span>
        <button type="button" class="icon-btn" id="srv-invite-btn" title="Convidar amigos">${ICONS.userPlus}</button>
      </div>
      <div class="sidebar-scroll">
        ${srv ? `
          <div class="invite-chip" id="invite-chip" title="Clique para ver o convite">
            <span>Convite do servidor</span>
            <code>${escapeHtml(srv.inviteCode)}</code>
          </div>
        ` : ''}

        <div class="nav-section">
          <div class="nav-section-header">
            <span>Canais de texto</span>
            <button type="button" class="nav-section-add" data-add-channel="text" title="Criar canal de texto">${ICONS.plus}</button>
          </div>
          ${textChannels.map((ch) => {
            const active = state.activeChannelId === ch.id;
            const unread = state.unread[ch.id] || 0;
            return `
              <button type="button" class="nav-item ${active ? 'active' : ''}" data-channel-id="${escapeHtml(ch.id)}">
                ${ICONS.hash}
                <span class="nav-item-label">${escapeHtml(ch.name)}</span>
                ${unread > 0 ? `<span class="nav-item-badge">${unread}</span>` : ''}
                ${canManage && textChannels.length > 1 ? `<span class="nav-item-delete" data-del-channel="${escapeHtml(ch.id)}" title="Apagar canal">${ICONS.x}</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        <div class="nav-section">
          <div class="nav-section-header">
            <span>Calls • Voz, Vídeo e Tela</span>
            <button type="button" class="nav-section-add" data-add-channel="voice" title="Criar canal de voz">${ICONS.plus}</button>
          </div>
          ${voiceChannels.map((ch) => {
            const active = state.activeChannelId === ch.id;
            const occupants = state.voiceRooms[ch.id] || [];
            const connectedHere = state.voice.connected && state.voice.roomId === ch.id;
            return `
              <div>
                <button type="button" class="nav-item ${active ? 'active' : ''}" data-channel-id="${escapeHtml(ch.id)}" data-channel-type="voice">
                  <span style="${connectedHere ? 'color:var(--emerald-bright);display:inline-flex' : 'display:inline-flex'}">${ICONS.volume}</span>
                  <span class="nav-item-label" style="${connectedHere ? 'color:var(--emerald-bright)' : ''}">${escapeHtml(ch.name)}</span>
                  ${occupants.length > 0 ? `<span style="font-size:11.5px;color:var(--text-dim)">${occupants.length}</span>` : ''}
                  ${canManage && voiceChannels.length > 1 ? `<span class="nav-item-delete" data-del-channel="${escapeHtml(ch.id)}" title="Apagar canal">${ICONS.x}</span>` : ''}
                </button>
                ${occupants.length > 0 ? `
                  <div class="voice-occupants">
                    ${occupants.map((o) => `
                      <div class="voice-occ">
                        ${avatarHtml(o.user, 'sm', { speaking: o.speaking })}
                        <span class="voice-occ-name">${escapeHtml(o.user?.displayName || 'Usuário')}</span>
                        ${o.screenOn ? '<span class="live-pill">AO VIVO</span>' : ''}
                        ${o.muted ? `<span style="width:14px;height:14px;color:#f87171;display:inline-flex">${ICONS.micOff}</span>` : ''}
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
      ${voiceDockHtml}
      ${userBarHtml}
    </aside>
  `;
}

export function bindSidebarEvents(root, actions) {
  root.querySelector('#rail-home-btn')?.addEventListener('click', () => actions.openDmMode(null));
  root.querySelectorAll('[data-server-id]').forEach((btn) => {
    btn.addEventListener('click', () => actions.selectServer(btn.dataset.serverId));
  });
  root.querySelector('#rail-add-server')?.addEventListener('click', () => openServerModal(actions));
  root.querySelector('#rail-settings-btn')?.addEventListener('click', () => openSettingsModal(actions.onLogout));

  root.querySelector('#srv-invite-btn')?.addEventListener('click', () => openInviteModal(getActiveServer()));
  root.querySelector('#invite-chip')?.addEventListener('click', () => openInviteModal(getActiveServer()));

  root.querySelectorAll('[data-add-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.activeServerId) openChannelModal(state.activeServerId, btn.dataset.addChannel);
    });
  });

  root.querySelectorAll('[data-channel-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (e.target.closest('[data-del-channel]')) return;
      actions.selectChannel(btn.dataset.channelId);
    });
  });

  root.querySelectorAll('[data-del-channel]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const chId = el.dataset.delChannel;
      if (!confirm('Apagar este canal?')) return;
      try {
        await api.deleteChannel(chId);
        toast('Canal apagado.', 'info');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  root.querySelector('#nav-dm-hub')?.addEventListener('click', () => actions.openDmMode(null));
  root.querySelector('#dm-hub-btn')?.addEventListener('click', () => actions.openDmMode(null));
  root.querySelectorAll('[data-dm-id]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openDmMode(btn.dataset.dmId));
  });

  // Voice dock controls
  root.querySelector('#call-dock-goto')?.addEventListener('click', () => actions.goToActiveCall());
  root.querySelector('#call-dock-leave')?.addEventListener('click', leaveVoiceRoom);
  root.querySelector('#dock-mute')?.addEventListener('click', toggleMute);
  root.querySelector('#dock-cam')?.addEventListener('click', toggleCamera);
  root.querySelector('#dock-screen')?.addEventListener('click', toggleScreenShare);
  root.querySelector('#dock-deafen')?.addEventListener('click', toggleDeafen);

  // User bar controls
  root.querySelector('#user-bar-settings')?.addEventListener('click', () => openSettingsModal(actions.onLogout));
  root.querySelector('#ub-settings')?.addEventListener('click', () => openSettingsModal(actions.onLogout));
  root.querySelector('#ub-mute')?.addEventListener('click', () => {
    if (state.voice.connected) toggleMute();
    else toast('Entre em uma call para usar o microfone.', 'info');
  });
  root.querySelector('#ub-deafen')?.addEventListener('click', () => {
    if (state.voice.connected) toggleDeafen();
    else toast('Entre em uma call para silenciar o áudio.', 'info');
  });
}
