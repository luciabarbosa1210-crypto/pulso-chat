import { api } from '../api.js';
import { state, savePrefs, notify, setToken } from '../state.js';
import { disconnectSocket, getSocket } from '../socket.js';
import { leaveVoiceRoom } from '../webrtc.js';
import { AVATAR_PALETTE, ICONS, copyText, escapeHtml, toast } from '../utils.js';

function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

function showModal(title, bodyHtml, opts = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return null;
  root.innerHTML = `
    <div class="modal-overlay" id="active-modal-overlay">
      <div class="modal ${opts.large ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(title)}</h3>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Fechar">${ICONS.x}</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const overlay = root.querySelector('#active-modal-overlay');
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });
  root.querySelector('#modal-close-btn').addEventListener('click', closeModal);
  return root.querySelector('.modal');
}

export function openLightbox(src, alt = 'Imagem') {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-overlay" id="lb-overlay">
      <img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="lightbox-img" />
    </div>
  `;
  root.querySelector('#lb-overlay').addEventListener('click', closeModal);
}

export function openServerModal(actions) {
  let tab = 'create';
  let chosenColor = AVATAR_PALETTE[0];

  const render = () => {
    const modal = showModal('Servidores', `
      <div class="seg-choice">
        <button type="button" class="seg-option ${tab === 'create' ? 'active' : ''}" data-t="create">
          <strong>Criar servidor</strong>
          <span>Crie uma comunidade para sua turma</span>
        </button>
        <button type="button" class="seg-option ${tab === 'join' ? 'active' : ''}" data-t="join">
          <strong>Entrar com código</strong>
          <span>Use um código de convite recebido</span>
        </button>
      </div>
      ${tab === 'create' ? `
        <form id="srv-form" style="display:flex;flex-direction:column;gap:13px">
          <div class="field">
            <label class="field-label">Nome do servidor</label>
            <input name="name" class="input" placeholder="Ex.: Galera do Valorant" maxlength="40" required autofocus />
          </div>
          <div class="field">
            <label class="field-label">Cor do ícone</label>
            <div class="color-swatches">
              ${AVATAR_PALETTE.map((c) => `
                <button type="button" class="swatch ${chosenColor === c ? 'selected' : ''}" data-color="${c}" style="background:${c}"></button>
              `).join('')}
            </div>
          </div>
          <div class="modal-footer" style="margin-top:4px">
            <button type="button" class="btn btn-ghost" id="m-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary">Criar servidor</button>
          </div>
        </form>
      ` : `
        <form id="join-form" style="display:flex;flex-direction:column;gap:13px">
          <div class="field">
            <label class="field-label">Código de convite</label>
            <input name="code" class="input" placeholder="Ex.: PULSO" maxlength="10" style="text-transform:uppercase;letter-spacing:0.12em;font-family:var(--font-mono)" required autofocus />
          </div>
          <div class="modal-footer" style="margin-top:4px">
            <button type="button" class="btn btn-ghost" id="m-cancel">Cancelar</button>
            <button type="submit" class="btn btn-success">Entrar no servidor</button>
          </div>
        </form>
      `}
    `);

    modal.querySelectorAll('[data-t]').forEach((b) => {
      b.addEventListener('click', () => { tab = b.dataset.t; render(); });
    });
    modal.querySelector('#m-cancel')?.addEventListener('click', closeModal);
    modal.querySelectorAll('[data-color]').forEach((sw) => {
      sw.addEventListener('click', () => {
        chosenColor = sw.dataset.color;
        modal.querySelectorAll('[data-color]').forEach((x) => x.classList.toggle('selected', x === sw));
      });
    });

    modal.querySelector('#srv-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = new FormData(e.target).get('name');
      try {
        const { server } = await api.createServer({ name, iconColor: chosenColor });
        state.servers.push(server);
        getSocket()?.emit('server:subscribe', { serverId: server.id });
        closeModal();
        toast(`Servidor "${server.name}" criado!`, 'success');
        await actions.selectServer(server.id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    modal.querySelector('#join-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = new FormData(e.target).get('code');
      try {
        const { server } = await api.joinServer(code);
        if (!state.servers.some((s) => s.id === server.id)) {
          state.servers.push(server);
        }
        getSocket()?.emit('server:subscribe', { serverId: server.id });
        closeModal();
        toast(`Você entrou em "${server.name}"!`, 'success');
        await actions.selectServer(server.id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  };
  render();
}

export function openChannelModal(serverId, defaultType = 'text') {
  let type = defaultType;
  const render = () => {
    const modal = showModal('Criar canal', `
      <form id="chn-form" style="display:flex;flex-direction:column;gap:14px">
        <div class="seg-choice">
          <button type="button" class="seg-option ${type === 'text' ? 'active' : ''}" data-ct="text">
            <strong># Texto</strong>
            <span>Mensagens, fotos, links e arquivos</span>
          </button>
          <button type="button" class="seg-option ${type === 'voice' ? 'active' : ''}" data-ct="voice">
            <strong>Voz / Vídeo / Tela</strong>
            <span>Call em tempo real com tela ao vivo</span>
          </button>
        </div>
        <div class="field">
          <label class="field-label">Nome do canal</label>
          <input name="name" class="input" placeholder="${type === 'text' ? 'ex.: resenha-da-noite' : 'ex.: Call do Filme'}" maxlength="32" required autofocus />
        </div>
        <div class="field">
          <label class="field-label">Descrição (opcional)</label>
          <input name="topic" class="input" placeholder="Sobre o que é esse canal?" maxlength="120" />
        </div>
        <div class="modal-footer" style="margin-top:4px">
          <button type="button" class="btn btn-ghost" id="m-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">Criar canal</button>
        </div>
      </form>
    `);
    modal.querySelectorAll('[data-ct]').forEach((b) => {
      b.addEventListener('click', () => { type = b.dataset.ct; render(); });
    });
    modal.querySelector('#m-cancel').addEventListener('click', closeModal);
    modal.querySelector('#chn-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api.createChannel(serverId, { name: fd.get('name'), type, topic: fd.get('topic') });
        closeModal();
        toast('Canal criado!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  };
  render();
}

export function openInviteModal(server) {
  if (!server) return;
  const link = `${window.location.origin}/?convite=${server.inviteCode}`;
  const modal = showModal(`Convidar para ${server.name}`, `
    <p style="margin:0;color:var(--text-muted);font-size:13.5px">
      Mande este código ou link para seus amigos entrarem no servidor pelo PC ou pelo celular:
    </p>
    <div class="invite-box">
      <code>${escapeHtml(server.inviteCode)}</code>
      <button type="button" class="btn btn-primary btn-sm" id="copy-code-btn">${ICONS.copy} Copiar código</button>
    </div>
    <div class="field">
      <label class="field-label">Link direto</label>
      <div style="display:flex;gap:8px">
        <input class="input" readonly value="${escapeHtml(link)}" id="invite-link-input" />
        <button type="button" class="btn btn-secondary" id="copy-link-btn">Copiar</button>
      </div>
    </div>
    <div class="info-note">
      Dica: para chamadas de voz e transmissão de tela funcionarem no celular pela internet, o servidor precisa estar publicado com <strong>HTTPS</strong> (veja o guia no README).
    </div>
  `);
  modal.querySelector('#copy-code-btn').addEventListener('click', async () => {
    await copyText(server.inviteCode);
    toast('Código copiado!', 'success');
  });
  modal.querySelector('#copy-link-btn').addEventListener('click', async () => {
    await copyText(link);
    toast('Link copiado!', 'success');
  });
}

export async function openSettingsModal(onLogout) {
  let audioInputs = [];
  let videoInputs = [];
  try {
    const devices = await navigator.mediaDevices?.enumerateDevices?.();
    if (devices) {
      audioInputs = devices.filter((d) => d.kind === 'audioinput');
      videoInputs = devices.filter((d) => d.kind === 'videoinput');
    }
  } catch {}

  let chosenColor = state.user.avatarColor;
  const modal = showModal('Configurações', `
    <form id="profile-form" style="display:flex;flex-direction:column;gap:14px">
      <div class="field">
        <label class="field-label">Nome de exibição</label>
        <input name="displayName" class="input" value="${escapeHtml(state.user.displayName)}" maxlength="32" required />
      </div>
      <div class="field">
        <label class="field-label">Recado / Bio</label>
        <input name="bio" class="input" value="${escapeHtml(state.user.bio || '')}" placeholder="Ex.: Jogando à noite, chama na call!" maxlength="180" />
      </div>
      <div class="field">
        <label class="field-label">Status</label>
        <select name="statusPref" class="select">
          <option value="online" ${state.user.statusPref === 'online' ? 'selected' : ''}>🟢 Online</option>
          <option value="idle" ${state.user.statusPref === 'idle' ? 'selected' : ''}>🟡 Ausente</option>
          <option value="dnd" ${state.user.statusPref === 'dnd' ? 'selected' : ''}>🔴 Não perturbe</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label">Cor do avatar</label>
        <div class="color-swatches">
          ${AVATAR_PALETTE.map((c) => `
            <button type="button" class="swatch ${chosenColor === c ? 'selected' : ''}" data-color="${c}" style="background:${c}"></button>
          `).join('')}
        </div>
      </div>

      <hr style="border:none;border-top:1px solid var(--border-subtle);margin:4px 0" />

      <div class="field">
        <label class="field-label">Qualidade da transmissão de tela</label>
        <div class="quality-row">
          ${[
            { id: '720p30', label: '720p • 30fps' },
            { id: '1080p30', label: '1080p • 30fps' },
            { id: '1080p60', label: '1080p • 60fps' },
          ].map((q) => `
            <button type="button" class="chip ${state.prefs.screenQuality === q.id ? 'active' : ''}" data-sq="${q.id}">${q.label}</button>
          `).join('')}
        </div>
      </div>

      ${audioInputs.length ? `
        <div class="field">
          <label class="field-label">Microfone</label>
          <select id="pref-audio-in" class="select">
            <option value="">Padrão do sistema</option>
            ${audioInputs.map((d, i) => `<option value="${escapeHtml(d.deviceId)}" ${state.prefs.audioInputId === d.deviceId ? 'selected' : ''}>${escapeHtml(d.label || `Microfone ${i + 1}`)}</option>`).join('')}
          </select>
        </div>
      ` : ''}

      ${videoInputs.length ? `
        <div class="field">
          <label class="field-label">Câmera</label>
          <select id="pref-video-in" class="select">
            <option value="">Padrão do sistema</option>
            ${videoInputs.map((d, i) => `<option value="${escapeHtml(d.deviceId)}" ${state.prefs.videoInputId === d.deviceId ? 'selected' : ''}>${escapeHtml(d.label || `Câmera ${i + 1}`)}</option>`).join('')}
          </select>
        </div>
      ` : ''}

      <label style="display:flex;align-items:center;gap:10px;font-size:13.5px;cursor:pointer">
        <input type="checkbox" id="pref-sounds" ${state.prefs.sounds ? 'checked' : ''} />
        Ativar sons de chamada e mensagens
      </label>
      <label style="display:flex;align-items:center;gap:10px;font-size:13.5px;cursor:pointer">
        <input type="checkbox" id="pref-notif" ${state.prefs.notifications ? 'checked' : ''} />
        Ativar notificações do navegador
      </label>

      ${state.deferredInstallPrompt ? `
        <button type="button" class="btn btn-secondary btn-block" id="pwa-install-btn">
          ${ICONS.download} Instalar Pulso no dispositivo
        </button>
      ` : `
        <div class="info-note">
          Para instalar no celular: no Android toque em <strong>⋮ → Adicionar à tela inicial</strong>; no iPhone toque em <strong>Compartilhar → Adicionar à Tela de Início</strong>.
        </div>
      `}

      <div class="modal-footer" style="justify-content:space-between">
        <button type="button" class="btn btn-danger btn-sm" id="logout-btn">${ICONS.logout} Sair da conta</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-ghost" id="m-cancel">Fechar</button>
          <button type="submit" class="btn btn-primary">Salvar</button>
        </div>
      </div>
    </form>
  `, { large: true });

  modal.querySelectorAll('[data-color]').forEach((sw) => {
    sw.addEventListener('click', () => {
      chosenColor = sw.dataset.color;
      modal.querySelectorAll('[data-color]').forEach((x) => x.classList.toggle('selected', x === sw));
    });
  });

  modal.querySelectorAll('[data-sq]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.prefs.screenQuality = chip.dataset.sq;
      modal.querySelectorAll('[data-sq]').forEach((x) => x.classList.toggle('active', x === chip));
    });
  });

  modal.querySelector('#pref-notif')?.addEventListener('change', async (e) => {
    if (e.target.checked && 'Notification' in window && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        e.target.checked = false;
        toast('Permissão de notificações negada no navegador.', 'info');
      }
    }
  });

  modal.querySelector('#pwa-install-btn')?.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    closeModal();
  });

  modal.querySelector('#m-cancel').addEventListener('click', closeModal);

  modal.querySelector('#logout-btn').addEventListener('click', async () => {
    leaveVoiceRoom();
    try { await api.logout(); } catch {}
    disconnectSocket();
    setToken(null);
    state.user = null;
    closeModal();
    onLogout();
  });

  modal.querySelector('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    state.prefs.sounds = modal.querySelector('#pref-sounds').checked;
    state.prefs.notifications = modal.querySelector('#pref-notif').checked;
    const ai = modal.querySelector('#pref-audio-in');
    const vi = modal.querySelector('#pref-video-in');
    if (ai) state.prefs.audioInputId = ai.value;
    if (vi) state.prefs.videoInputId = vi.value;
    savePrefs();

    try {
      const { user } = await api.updateMe({
        displayName: fd.get('displayName'),
        bio: fd.get('bio'),
        statusPref: fd.get('statusPref'),
        avatarColor: chosenColor,
      });
      state.user = user;
      closeModal();
      toast('Configurações salvas!', 'success');
      notify('all');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
