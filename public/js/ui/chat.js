import { api } from '../api.js';
import { state, notify, currentScope } from '../state.js';
import { getSocket } from '../socket.js';
import {
  ICONS,
  QUICK_EMOJIS,
  avatarHtml,
  dayKey,
  escapeHtml,
  formatBytes,
  formatDateDivider,
  formatMessageText,
  formatTime,
  toast,
} from '../utils.js';
import { openLightbox } from './modals.js';

let typingTimeout = null;
let isTypingSent = false;

export function renderChatViewHtml({ title, subtitle, isDm = false, peer = null, scopeId }) {
  const messages = state.messagesByScope[scopeId] || [];
  const hasMore = Boolean(state.hasMoreByScope[scopeId]);
  const typingMap = state.typingByScope[scopeId];
  const typingNames = typingMap ? Array.from(typingMap.values()).map((x) => x.displayName) : [];

  let typingText = '';
  if (typingNames.length === 1) typingText = `${typingNames[0]} está digitando…`;
  else if (typingNames.length === 2) typingText = `${typingNames[0]} e ${typingNames[1]} estão digitando…`;
  else if (typingNames.length > 2) typingText = 'Várias pessoas estão digitando…';

  let lastDay = null;
  let prevAuthor = null;
  let prevTime = 0;

  const msgsHtml = messages.map((m) => {
    const dk = dayKey(m.createdAt);
    const showDivider = dk !== lastDay;
    lastDay = dk;

    const grouped =
      !showDivider &&
      !m.replyTo &&
      prevAuthor === m.authorId &&
      m.createdAt - prevTime < 5 * 60 * 1000;

    prevAuthor = m.authorId;
    prevTime = m.createdAt;

    const isMine = m.authorId === state.user?.id;
    const isBot = m.author?.username === 'pulso';
    const isEditing = state.editingMessageId === m.id;

    const attachmentsHtml = (m.attachments || []).map((att) => {
      if (att.type === 'image') {
        return `<img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}" class="msg-image" data-lightbox="${escapeHtml(att.url)}" loading="lazy" />`;
      }
      if (att.type === 'video') {
        return `<video src="${escapeHtml(att.url)}" controls class="msg-image" style="max-height:320px"></video>`;
      }
      if (att.type === 'audio') {
        return `<audio src="${escapeHtml(att.url)}" controls style="max-width:280px"></audio>`;
      }
      return `
        <a href="${escapeHtml(att.url)}" target="_blank" download="${escapeHtml(att.name)}" class="msg-file">
          <span style="color:#60a5fa;display:inline-flex">${ICONS.file}</span>
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            <strong style="display:block;overflow:hidden;text-overflow:ellipsis">${escapeHtml(att.name)}</strong>
            <span style="font-size:11.5px;color:var(--text-dim)">${formatBytes(att.size)}</span>
          </span>
        </a>
      `;
    }).join('');

    const reactionsHtml = (m.reactions || []).length ? `
      <div class="msg-reactions">
        ${m.reactions.map((r) => `
          <button type="button" class="reaction-pill ${r.users.includes(state.user?.id) ? 'mine' : ''}" data-react-msg="${escapeHtml(m.id)}" data-react-emoji="${escapeHtml(r.emoji)}">
            <span>${escapeHtml(r.emoji)}</span>
            <span>${r.count}</span>
          </button>
        `).join('')}
      </div>
    ` : '';

    return `
      ${showDivider ? `<div class="date-divider">${formatDateDivider(m.createdAt)}</div>` : ''}
      <article class="msg ${grouped ? 'grouped' : 'is-head'}" data-msg-id="${escapeHtml(m.id)}">
        <div class="msg-gutter">
          ${grouped
            ? `<span class="msg-time-hover">${formatTime(m.createdAt)}</span>`
            : avatarHtml(m.author, 'md')}
        </div>
        <div class="msg-body">
          ${m.replyTo ? `
            <div class="msg-reply-ref">
              <span style="width:13px;height:13px;display:inline-flex">${ICONS.reply}</span>
              <strong>${escapeHtml(m.replyTo.author?.displayName || 'Usuário')}</strong>
              <span>${escapeHtml((m.replyTo.content || (m.replyTo.hasAttachment ? 'Anexo' : '')).slice(0, 80))}</span>
            </div>
          ` : ''}
          ${!grouped ? `
            <div class="msg-header">
              <span class="msg-author" data-author-id="${escapeHtml(m.authorId)}">${escapeHtml(m.author?.displayName || 'Usuário')}</span>
              ${isBot ? '<span class="msg-bot-tag">GUIA</span>' : ''}
              <span class="msg-time">${formatTime(m.createdAt)}</span>
            </div>
          ` : ''}
          ${isEditing ? `
            <form class="inline-edit-form" data-edit-msg="${escapeHtml(m.id)}" style="display:flex;flex-direction:column;gap:6px;margin-top:4px">
              <input class="input" name="content" value="${escapeHtml(m.content)}" autofocus />
              <div style="display:flex;gap:6px">
                <button type="submit" class="btn btn-primary btn-sm">Salvar</button>
                <button type="button" class="btn btn-ghost btn-sm" id="cancel-edit-btn">Cancelar</button>
              </div>
            </form>
          ` : `
            ${m.content ? `<div class="msg-content">${formatMessageText(m.content)}${m.editedAt ? '<span class="msg-edited">(editada)</span>' : ''}</div>` : ''}
          `}
          ${attachmentsHtml ? `<div class="msg-attachments">${attachmentsHtml}</div>` : ''}
          ${reactionsHtml}
        </div>
        ${!isEditing ? `
          <div class="msg-actions">
            <button type="button" class="msg-action-btn" data-react-msg="${escapeHtml(m.id)}" data-react-emoji="👍" title="Curtir">👍</button>
            <button type="button" class="msg-action-btn" data-react-msg="${escapeHtml(m.id)}" data-react-emoji="❤️" title="Amei">❤️</button>
            <button type="button" class="msg-action-btn" data-react-msg="${escapeHtml(m.id)}" data-react-emoji="😂" title="Rir">😂</button>
            <button type="button" class="msg-action-btn" data-reply-msg="${escapeHtml(m.id)}" title="Responder">${ICONS.reply}</button>
            ${isMine ? `<button type="button" class="msg-action-btn" data-start-edit="${escapeHtml(m.id)}" title="Editar">${ICONS.edit}</button>` : ''}
            ${isMine ? `<button type="button" class="msg-action-btn danger" data-del-msg="${escapeHtml(m.id)}" title="Apagar">${ICONS.trash}</button>` : ''}
          </div>
        ` : ''}
      </article>
    `;
  }).join('');

  const hasTop = Boolean(state.replyTo || state.pendingAttachments.length > 0);
  const placeholder = isDm ? `Mensagem privada para ${title}…` : `Conversar em #${title}…`;

  return `
    <div class="chat-view" id="chat-drop-zone">
      <div class="chat-messages" id="chat-messages-scroll">
        ${hasMore ? `
          <div style="text-align:center;margin-bottom:10px">
            <button type="button" class="btn btn-secondary btn-sm" id="load-more-btn">Carregar mensagens anteriores</button>
          </div>
        ` : `
          <div class="chat-welcome">
            <div class="chat-welcome-icon">${isDm ? avatarHtml(peer, 'lg') : ICONS.hash}</div>
            <h2>${isDm ? escapeHtml(title) : `#${escapeHtml(title)}`}</h2>
            <p>${escapeHtml(subtitle || (isDm ? 'Este é o início da sua conversa privada. Mande um oi ou clique no telefone para ligar!' : 'Comece a conversa aqui!'))}</p>
          </div>
        `}
        ${msgsHtml}
      </div>

      <div class="typing-bar">${escapeHtml(typingText)}</div>

      <div class="composer-wrap">
        ${state.emojiPickerOpen ? `
          <div class="emoji-picker" id="emoji-picker">
            <div class="emoji-grid">
              ${QUICK_EMOJIS.map((em) => `<button type="button" class="emoji-btn" data-pick-emoji="${em}">${em}</button>`).join('')}
            </div>
          </div>
        ` : ''}

        ${state.replyTo ? `
          <div class="composer-reply-banner">
            <span>Respondendo a <strong>${escapeHtml(state.replyTo.author?.displayName || 'Usuário')}</strong>: ${escapeHtml((state.replyTo.content || 'Anexo').slice(0, 60))}</span>
            <button type="button" class="icon-btn" id="cancel-reply-btn" style="width:24px;height:24px">${ICONS.x}</button>
          </div>
        ` : ''}

        ${state.pendingAttachments.length ? `
          <div class="composer-pending-files">
            ${state.pendingAttachments.map((att, idx) => `
              <div class="pending-chip">
                ${att.type === 'image' ? `<img src="${escapeHtml(att.url)}" alt="" />` : ICONS.file}
                <span>${escapeHtml(att.name)}</span>
                <button type="button" data-remove-att="${idx}" style="color:var(--text-dim);display:inline-flex;width:16px;height:16px">${ICONS.x}</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <form class="composer ${hasTop ? 'has-top' : ''}" id="chat-composer">
          <input type="file" id="chat-file-input" hidden multiple />
          <button type="button" class="icon-btn" id="attach-btn" title="Enviar imagem ou arquivo">${ICONS.paperclip}</button>
          <textarea id="chat-input" rows="1" placeholder="${escapeHtml(placeholder)}" maxlength="4000"></textarea>
          <button type="button" class="icon-btn" id="emoji-toggle-btn" title="Emojis">${ICONS.smile}</button>
          <button type="submit" class="composer-send" id="chat-send-btn" title="Enviar">${ICONS.send}</button>
        </form>
      </div>
    </div>
  `;
}

export function bindChatEvents(container, actions) {
  const scroll = container.querySelector('#chat-messages-scroll');
  const input = container.querySelector('#chat-input');
  const form = container.querySelector('#chat-composer');
  const fileInput = container.querySelector('#chat-file-input');

  const autoResize = () => {
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  };

  if (scroll) {
    scroll.scrollTop = scroll.scrollHeight;
  }

  const sendMessage = () => {
    const scope = currentScope();
    if (!scope || !input) return;
    const content = input.value.trim();
    if (!content && state.pendingAttachments.length === 0) return;
    const socket = getSocket();
    if (!socket) return toast('Sem conexão com o servidor.', 'error');

    const payload = {
      scopeType: scope.scopeType,
      scopeId: scope.scopeId,
      content,
      replyToId: state.replyTo?.id || null,
      attachments: [...state.pendingAttachments],
    };

    input.value = '';
    autoResize();
    state.replyTo = null;
    state.pendingAttachments = [];
    state.emojiPickerOpen = false;
    stopTyping();

    socket.emit('message:send', payload, (res) => {
      if (res?.error) toast(res.error, 'error');
    });
    notify('messages');
  };

  const stopTyping = () => {
    const scope = currentScope();
    if (isTypingSent && scope) {
      getSocket()?.emit('typing:stop', scope);
      isTypingSent = false;
    }
    if (typingTimeout) { clearTimeout(typingTimeout); typingTimeout = null; }
  };

  input?.addEventListener('input', () => {
    autoResize();
    const scope = currentScope();
    if (!scope) return;
    if (!isTypingSent) {
      getSocket()?.emit('typing:start', scope);
      isTypingSent = true;
    }
    if (typingTimeout) clearTimeout(typingTimeout);
    typingTimeout = setTimeout(stopTyping, 2200);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Paste images straight into chat
  input?.addEventListener('paste', async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) {
      e.preventDefault();
      await handleUploadFiles(files);
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage();
  });

  container.querySelector('#attach-btn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', async () => {
    const files = Array.from(fileInput.files || []);
    if (files.length) await handleUploadFiles(files);
    fileInput.value = '';
  });

  // Drag & drop upload
  const dropZone = container.querySelector('#chat-drop-zone');
  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  dropZone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) await handleUploadFiles(files);
  });

  const handleUploadFiles = async (files) => {
    for (const f of files.slice(0, 6)) {
      try {
        toast(`Enviando ${f.name}…`, 'info', 1800);
        const uploaded = await api.uploadFile(f);
        state.pendingAttachments.push(uploaded);
        notify('messages');
      } catch (err) {
        toast(`Erro ao enviar ${f.name}: ${err.message}`, 'error');
      }
    }
  };

  container.querySelector('#emoji-toggle-btn')?.addEventListener('click', () => {
    state.emojiPickerOpen = !state.emojiPickerOpen;
    notify('messages');
  });

  container.querySelectorAll('[data-pick-emoji]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!input) return;
      input.value += btn.dataset.pickEmoji;
      input.focus();
      autoResize();
    });
  });

  container.querySelector('#cancel-reply-btn')?.addEventListener('click', () => {
    state.replyTo = null;
    notify('messages');
  });

  container.querySelectorAll('[data-remove-att]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pendingAttachments.splice(Number(btn.dataset.removeAtt), 1);
      notify('messages');
    });
  });

  // Message actions
  container.querySelectorAll('[data-react-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      getSocket()?.emit('reaction:toggle', {
        messageId: btn.dataset.reactMsg,
        emoji: btn.dataset.reactEmoji,
      });
    });
  });

  container.querySelectorAll('[data-reply-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scope = currentScope();
      const msg = (state.messagesByScope[scope?.scopeId] || []).find((m) => m.id === btn.dataset.replyMsg);
      if (msg) {
        state.replyTo = msg;
        notify('messages');
        container.querySelector('#chat-input')?.focus();
      }
    });
  });

  container.querySelectorAll('[data-start-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingMessageId = btn.dataset.startEdit;
      notify('messages');
    });
  });

  container.querySelector('#cancel-edit-btn')?.addEventListener('click', () => {
    state.editingMessageId = null;
    notify('messages');
  });

  container.querySelector('.inline-edit-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = e.target.dataset.editMsg;
    const content = new FormData(e.target).get('content');
    getSocket()?.emit('message:edit', { messageId: id, content }, (res) => {
      if (res?.error) toast(res.error, 'error');
      state.editingMessageId = null;
      notify('messages');
    });
  });

  container.querySelectorAll('[data-del-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('Apagar esta mensagem?')) return;
      getSocket()?.emit('message:delete', { messageId: btn.dataset.delMsg }, (res) => {
        if (res?.error) toast(res.error, 'error');
      });
    });
  });

  container.querySelectorAll('[data-lightbox]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightbox, img.alt));
  });

  container.querySelectorAll('[data-author-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.dataset.authorId;
      if (id !== state.user?.id) actions.openDmWithUser(id);
    });
  });

  container.querySelector('#load-more-btn')?.addEventListener('click', async () => {
    const scope = currentScope();
    if (!scope) return;
    const list = state.messagesByScope[scope.scopeId] || [];
    const oldest = list[0]?.createdAt;
    if (!oldest) return;
    try {
      const data = await api.messages(scope.scopeType, scope.scopeId, oldest);
      state.messagesByScope[scope.scopeId] = [...data.messages, ...list];
      state.hasMoreByScope[scope.scopeId] = data.hasMore;
      notify('messages');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
