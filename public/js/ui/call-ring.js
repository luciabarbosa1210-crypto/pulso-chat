import { state, notify } from '../state.js';
import { getSocket } from '../socket.js';
import { joinVoiceRoom } from '../webrtc.js';
import { sounds } from '../sounds.js';
import { ICONS, avatarHtml, escapeHtml } from '../utils.js';

export function renderCallRing() {
  const root = document.getElementById('call-ring-root');
  if (!root) return;

  if (state.incomingCall) {
    const { dmId, from, video } = state.incomingCall;
    root.innerHTML = `
      <div class="call-ring-overlay" role="dialog" aria-label="Chamada recebida">
        <div class="call-ring-avatar">${avatarHtml(from, 'xl')}</div>
        <h3 class="call-ring-title">${escapeHtml(from.displayName)}</h3>
        <p class="call-ring-sub">Ligando no PV • ${video ? 'Chamada de vídeo' : 'Chamada de voz'}</p>
        <div class="call-ring-btns">
          <button type="button" class="btn btn-danger" id="ring-decline" style="border-radius:99px;padding:0 18px">
            ${ICONS.phoneOff} Recusar
          </button>
          <button type="button" class="btn btn-success" id="ring-accept" style="border-radius:99px;padding:0 18px">
            ${video ? ICONS.video : ICONS.phone} Atender
          </button>
        </div>
      </div>
    `;
    root.querySelector('#ring-decline').addEventListener('click', () => {
      sounds.stopRing();
      getSocket()?.emit('call:decline', { dmId });
      state.incomingCall = null;
      notify('call-ring');
    });
    root.querySelector('#ring-accept').addEventListener('click', async () => {
      sounds.stopRing();
      getSocket()?.emit('call:accept', { dmId });
      state.incomingCall = null;
      notify('call-ring');
      await joinVoiceRoom({
        roomId: dmId,
        roomName: `PV • ${from.displayName}`,
        isDm: true,
        startWithVideo: Boolean(video),
      });
      state.mode = 'dm';
      state.activeDmId = dmId;
      notify('all');
    });
    return;
  }

  if (state.outgoingCall) {
    const { dmId, toUser, video } = state.outgoingCall;
    root.innerHTML = `
      <div class="call-ring-overlay" role="dialog" aria-label="Ligando">
        <div class="call-ring-avatar">${avatarHtml(toUser, 'xl')}</div>
        <h3 class="call-ring-title">Ligando para ${escapeHtml(toUser.displayName)}…</h3>
        <p class="call-ring-sub">Chamada ${video ? 'de vídeo' : 'de voz'} no PV</p>
        <div class="call-ring-btns">
          <button type="button" class="btn btn-danger" id="ring-cancel" style="border-radius:99px;padding:0 22px">
            ${ICONS.phoneOff} Cancelar
          </button>
        </div>
      </div>
    `;
    root.querySelector('#ring-cancel').addEventListener('click', () => {
      sounds.stopRing();
      getSocket()?.emit('call:cancel', { dmId });
      state.outgoingCall = null;
      notify('call-ring');
    });
    return;
  }

  root.innerHTML = '';
}
