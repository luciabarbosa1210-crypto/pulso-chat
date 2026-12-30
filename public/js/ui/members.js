import { state } from '../state.js';
import { ICONS, avatarHtml, escapeHtml } from '../utils.js';

export function renderMembersHtml() {
  const srvId = state.activeServerId;
  const members = state.membersByServer[srvId] || [];
  const online = members.filter((m) => m.online || state.onlineUserIds.has(m.id));
  const offline = members.filter((m) => !m.online && !state.onlineUserIds.has(m.id));

  const row = (m, isOnline) => `
    <div class="member-row ${isOnline ? '' : 'offline'}" data-member-id="${escapeHtml(m.id)}" title="${escapeHtml(m.displayName)} (@${escapeHtml(m.username)})">
      ${avatarHtml(m, 'sm', { presence: true, online: isOnline })}
      <div class="member-info">
        <div class="member-name">${escapeHtml(m.displayName)}${m.role === 'owner' ? ' 👑' : ''}</div>
        <div class="member-bio">${escapeHtml(m.bio || '@' + m.username)}</div>
      </div>
      ${m.id !== state.user?.id && m.username !== 'pulso' ? `
        <div class="member-quick-actions">
          <button type="button" class="icon-btn" style="width:26px;height:26px" data-dm-user="${escapeHtml(m.id)}" title="Mandar PV">${ICONS.message}</button>
          <button type="button" class="icon-btn" style="width:26px;height:26px" data-call-user="${escapeHtml(m.id)}" title="Ligar no PV">${ICONS.phone}</button>
        </div>
      ` : ''}
    </div>
  `;

  return `
    <div>
      <div class="member-group-title">Online — ${online.length}</div>
      ${online.length ? online.map((m) => row(m, true)).join('') : '<div style="padding:4px 8px;font-size:12px;color:var(--text-dim)">Ninguém online</div>'}
    </div>
    ${offline.length ? `
      <div>
        <div class="member-group-title">Offline — ${offline.length}</div>
        ${offline.map((m) => row(m, false)).join('')}
      </div>
    ` : ''}
  `;
}

export function bindMembersEvents(container, actions) {
  container.querySelectorAll('[data-dm-user]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      actions.openDmWithUser(btn.dataset.dmUser);
    });
  });
  container.querySelectorAll('[data-call-user]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      actions.callUser(btn.dataset.callUser, false);
    });
  });
  container.querySelectorAll('[data-member-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.memberId;
      if (id !== state.user?.id) actions.openDmWithUser(id);
    });
  });
}
