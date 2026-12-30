import { state, notify, savePrefs } from '../state.js';
import {
  joinVoiceRoom,
  leaveVoiceRoom,
  toggleMute,
  toggleDeafen,
  toggleCamera,
  toggleScreenShare,
} from '../webrtc.js';
import { ICONS, avatarHtml, escapeHtml, toast } from '../utils.js';

export function renderVoiceStageHtml(channel) {
  const connectedHere = state.voice.connected && state.voice.roomId === channel.id;
  const occupants = state.voiceRooms[channel.id] || [];

  if (!connectedHere) {
    return `
      <div class="voice-stage">
        <div class="voice-empty-lobby">
          <div class="voice-lobby-icon">${ICONS.volume}</div>
          <h2>${escapeHtml(channel.name)}</h2>
          <p>${escapeHtml(channel.topic || 'Entre na chamada para conversar em tempo real por voz, ligar a câmera ou transmitir sua tela ao vivo.')}</p>
          ${occupants.length > 0 ? `
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;margin:4px 0">
              ${occupants.map((o) => `
                <div style="display:inline-flex;align-items:center;gap:6px;padding:5px 10px;background:var(--bg-elevated);border:1px solid var(--border-default);border-radius:99px;font-size:12.5px">
                  ${avatarHtml(o.user, 'sm')}
                  <span>${escapeHtml(o.user?.displayName || 'Usuário')}</span>
                  ${o.screenOn ? '<span class="live-pill">AO VIVO</span>' : ''}
                </div>
              `).join('')}
            </div>
          ` : '<p style="font-size:13px;color:var(--text-dim)">Ninguém na sala ainda — seja o primeiro a entrar!</p>'}
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:6px">
            <button type="button" class="btn btn-success btn-lg" id="join-voice-btn">
              ${ICONS.phone} Entrar na call
            </button>
            <button type="button" class="btn btn-secondary btn-lg" id="join-video-btn">
              ${ICONS.video} Entrar com vídeo
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return renderActiveCallStageHtml();
}

export function renderActiveCallStageHtml() {
  const peers = Object.values(state.voice.peers);

  // Build list of shareable video/screen feeds
  const screenFeeds = [];
  if (state.voice.localScreenStream) {
    screenFeeds.push({
      key: 'local-screen',
      label: `${state.user.displayName} (sua tela)`,
      stream: state.voice.localScreenStream,
      isLocal: true,
    });
  }
  for (const p of peers) {
    if (p.screenStream) {
      screenFeeds.push({
        key: `${p.socketId}-screen`,
        label: `Tela de ${p.user?.displayName || 'Usuário'}`,
        stream: p.screenStream,
        isLocal: false,
      });
    }
  }

  // Determine spotlight feed
  let spotlight = null;
  if (state.voice.pinnedKey) {
    spotlight = screenFeeds.find((f) => f.key === state.voice.pinnedKey) || null;
    if (!spotlight && state.voice.pinnedKey === 'local-cam' && state.voice.localCamStream) {
      spotlight = { key: 'local-cam', label: `${state.user.displayName} (você)`, stream: state.voice.localCamStream, isLocal: true, mirrored: true };
    }
    if (!spotlight) {
      const pMatch = peers.find((p) => `${p.socketId}-cam` === state.voice.pinnedKey && p.cameraStream);
      if (pMatch) {
        spotlight = { key: `${pMatch.socketId}-cam`, label: pMatch.user?.displayName || 'Usuário', stream: pMatch.cameraStream, isLocal: false };
      }
    }
  }
  if (!spotlight && screenFeeds.length > 0) {
    spotlight = screenFeeds[0];
  }

  const totalPeople = 1 + peers.length;

  return `
    <div class="voice-stage">
      <div class="voice-stage-body">
        ${spotlight ? `
          <div class="screen-spotlight" id="spotlight-wrap">
            <video id="spotlight-video" autoplay playsinline ${spotlight.isLocal ? 'muted' : ''} data-stream-key="${escapeHtml(spotlight.key)}" style="${spotlight.mirrored ? 'transform:scaleX(-1)' : ''}"></video>
            <div class="spotlight-overlay">
              <div class="spotlight-badge">
                <span class="live-pill">AO VIVO</span>
                <span>${escapeHtml(spotlight.label)}</span>
              </div>
              <div class="spotlight-tools">
                <button type="button" class="spotlight-tool-btn" id="spotlight-pip-btn" title="Janela flutuante (Picture-in-Picture)">${ICONS.monitor}</button>
                <button type="button" class="spotlight-tool-btn" id="spotlight-fs-btn" title="Tela cheia">${ICONS.maximize}</button>
                ${state.voice.pinnedKey ? `<button type="button" class="spotlight-tool-btn" id="spotlight-unpin-btn" title="Minimizar destaque">${ICONS.x}</button>` : ''}
              </div>
            </div>
          </div>
        ` : ''}

        <div class="voice-grid ${spotlight ? 'compact' : ''}">
          <!-- Local user tile -->
          <div class="voice-tile ${state.voice.speaking ? 'speaking' : ''}" data-pin-key="local-cam" title="Clique para destacar">
            ${state.voice.cameraOn && state.voice.localCamStream
              ? `<video class="mirrored" autoplay playsinline muted data-video-key="local-cam"></video>`
              : avatarHtml(state.user, spotlight ? 'lg' : '2xl', { speaking: state.voice.speaking })}
            <div class="voice-tile-footer">
              <span class="voice-tile-name">${escapeHtml(state.user.displayName)} (você)</span>
              <span class="voice-tile-badges">
                ${state.voice.muted ? `<span class="tile-badge" title="Mutado">${ICONS.micOff}</span>` : ''}
                ${state.voice.screenOn ? '<span class="live-pill">TELA</span>' : ''}
              </span>
            </div>
          </div>

          <!-- Remote peer tiles -->
          ${peers.map((p) => `
            <div class="voice-tile ${p.speaking ? 'speaking' : ''}" data-pin-key="${escapeHtml(p.screenStream ? `${p.socketId}-screen` : `${p.socketId}-cam`)}" title="Clique para destacar">
              ${p.cameraOn && p.cameraStream
                ? `<video autoplay playsinline muted data-video-key="${escapeHtml(`${p.socketId}-cam`)}"></video>`
                : avatarHtml(p.user, spotlight ? 'lg' : '2xl', { speaking: p.speaking })}
              <div class="voice-tile-footer">
                <span class="voice-tile-name">${escapeHtml(p.user?.displayName || 'Usuário')}</span>
                <span class="voice-tile-badges">
                  ${p.muted ? `<span class="tile-badge" title="Mutado">${ICONS.micOff}</span>` : ''}
                  ${p.screenOn ? '<span class="live-pill">AO VIVO</span>' : ''}
                </span>
              </div>
            </div>
          `).join('')}

          ${totalPeople === 1 && !spotlight ? `
            <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;border:1px dashed var(--border-default);border-radius:var(--r-lg);color:var(--text-muted);text-align:center;gap:6px">
              <strong style="color:var(--text-secondary)">Só você por aqui agora</strong>
              <span style="font-size:13px">Compartilhe o código do servidor para chamar seus amigos!</span>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="voice-controls">
        <button type="button" class="vc-btn ${state.voice.muted ? 'muted' : ''}" id="vc-mute" title="${state.voice.muted ? 'Ativar microfone' : 'Mutar microfone'}">
          ${state.voice.muted ? ICONS.micOff : ICONS.mic}
          <span class="vc-label">${state.voice.muted ? 'Mutado' : 'Microfone'}</span>
        </button>

        <button type="button" class="vc-btn ${state.voice.deafened ? 'muted' : ''}" id="vc-deafen" title="${state.voice.deafened ? 'Voltar a ouvir' : 'Ensurdecer'}">
          ${state.voice.deafened ? ICONS.headphoneOff : ICONS.headphones}
          <span class="vc-label">${state.voice.deafened ? 'Sem áudio' : 'Áudio'}</span>
        </button>

        <button type="button" class="vc-btn ${state.voice.cameraOn ? 'active' : ''}" id="vc-cam" title="${state.voice.cameraOn ? 'Desligar câmera' : 'Ligar câmera'}">
          ${state.voice.cameraOn ? ICONS.video : ICONS.videoOff}
          <span class="vc-label">${state.voice.cameraOn ? 'Câmera ativa' : 'Câmera'}</span>
        </button>

        <button type="button" class="vc-btn ${state.voice.screenOn ? 'active-emerald' : ''}" id="vc-screen" title="${state.voice.screenOn ? 'Parar transmissão' : 'Transmitir tela'}">
          ${state.voice.screenOn ? ICONS.monitorOff : ICONS.monitor}
          <span class="vc-label">${state.voice.screenOn ? 'Parar tela' : 'Transmitir Tela'}</span>
        </button>

        <select id="vc-quality" class="select" style="width:auto;height:42px;padding:0 10px;border-radius:99px;font-size:12px" title="Qualidade da tela">
          <option value="720p30" ${state.prefs.screenQuality === '720p30' ? 'selected' : ''}>720p 30</option>
          <option value="1080p30" ${state.prefs.screenQuality === '1080p30' ? 'selected' : ''}>1080p 30</option>
          <option value="1080p60" ${state.prefs.screenQuality === '1080p60' ? 'selected' : ''}>1080p 60</option>
        </select>

        <button type="button" class="vc-btn hangup" id="vc-leave" title="Sair da call">
          ${ICONS.phoneOff}
          <span class="vc-label">Sair</span>
        </button>
      </div>
    </div>
  `;
}

export function attachVoiceStreams(container) {
  const peers = state.voice.peers;

  // Bind spotlight video
  const spotVid = container.querySelector('#spotlight-video');
  if (spotVid) {
    const key = spotVid.dataset.streamKey;
    let stream = null;
    if (key === 'local-screen') stream = state.voice.localScreenStream;
    else if (key === 'local-cam') stream = state.voice.localCamStream;
    else if (key?.endsWith('-screen')) {
      const sid = key.replace(/-screen$/, '');
      stream = peers[sid]?.screenStream || null;
    } else if (key?.endsWith('-cam')) {
      const sid = key.replace(/-cam$/, '');
      stream = peers[sid]?.cameraStream || null;
    }
    if (stream && spotVid.srcObject !== stream) {
      spotVid.srcObject = stream;
      spotVid.play().catch(() => {});
    }
  }

  // Bind tile videos
  container.querySelectorAll('video[data-video-key]').forEach((vid) => {
    const key = vid.dataset.videoKey;
    let stream = null;
    if (key === 'local-cam') stream = state.voice.localCamStream;
    else if (key?.endsWith('-cam')) {
      const sid = key.replace(/-cam$/, '');
      stream = peers[sid]?.cameraStream || null;
    }
    if (stream && vid.srcObject !== stream) {
      vid.srcObject = stream;
      vid.play().catch(() => {});
    }
  });
}

export function bindVoiceEvents(container, channel) {
  container.querySelector('#join-voice-btn')?.addEventListener('click', () => {
    joinVoiceRoom({ roomId: channel.id, roomName: channel.name, isDm: false });
  });
  container.querySelector('#join-video-btn')?.addEventListener('click', () => {
    joinVoiceRoom({ roomId: channel.id, roomName: channel.name, isDm: false, startWithVideo: true });
  });

  container.querySelector('#vc-mute')?.addEventListener('click', toggleMute);
  container.querySelector('#vc-deafen')?.addEventListener('click', toggleDeafen);
  container.querySelector('#vc-cam')?.addEventListener('click', toggleCamera);
  container.querySelector('#vc-screen')?.addEventListener('click', toggleScreenShare);
  container.querySelector('#vc-leave')?.addEventListener('click', leaveVoiceRoom);

  container.querySelector('#vc-quality')?.addEventListener('change', (e) => {
    state.prefs.screenQuality = e.target.value;
    savePrefs();
    toast(`Qualidade da transmissão definida para ${e.target.selectedOptions[0].text}.`, 'info');
  });

  container.querySelectorAll('[data-pin-key]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const k = tile.dataset.pinKey;
      state.voice.pinnedKey = state.voice.pinnedKey === k ? null : k;
      notify('voice');
    });
  });

  container.querySelector('#spotlight-unpin-btn')?.addEventListener('click', () => {
    state.voice.pinnedKey = null;
    notify('voice');
  });

  container.querySelector('#spotlight-fs-btn')?.addEventListener('click', () => {
    const wrap = container.querySelector('#spotlight-wrap');
    if (!wrap) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else wrap.requestFullscreen?.().catch(() => {});
  });

  container.querySelector('#spotlight-pip-btn')?.addEventListener('click', async () => {
    const vid = container.querySelector('#spotlight-video');
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await vid.requestPictureInPicture();
    } catch {
      toast('Picture-in-Picture não disponível neste navegador.', 'info');
    }
  });

  attachVoiceStreams(container);
}
