import { api } from './api.js';
import { state, notify } from './state.js';
import { sounds } from './sounds.js';
import { toast } from './utils.js';

let socketRef = null;
let iceServers = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// socketId -> RTCPeerConnection
const pcs = new Map();
// socketId -> { makingOffer, ignoreOffer, pendingCandidates: [] }
const pcMeta = new Map();
// socketId -> { cameraStreamId, screenStreamId }
const remoteStreamMeta = new Map();
// socketId -> HTMLAudioElement
const remoteAudios = new Map();

// Local VAD
let vadCtx = null;
let vadTimer = null;

function isPolite(remoteSocketId) {
  return (socketRef?.id || '') < remoteSocketId;
}

export function bindRtcSocket(socket) {
  socketRef = socket;
  api.rtcConfig().then((cfg) => {
    if (cfg?.iceServers?.length) iceServers = cfg.iceServers;
  }).catch(() => {});

  socket.on('voice:peer-joined', async ({ roomId, peer }) => {
    if (!state.voice.connected || state.voice.roomId !== roomId) return;
    if (peer.socketId === socket.id) return;
    addOrUpdatePeer(peer);
    sounds.join();
    await ensurePeerConnection(peer.socketId, true);
    sendStreamMeta(peer.socketId);
    notify('voice');
  });

  socket.on('voice:peer-left', ({ roomId, socketId }) => {
    if (state.voice.roomId !== roomId) return;
    cleanupPeer(socketId);
    sounds.leave();
    notify('voice');
  });

  socket.on('voice:peer-state', ({ roomId, socketId, state: patch }) => {
    if (state.voice.roomId !== roomId) return;
    const p = state.voice.peers[socketId];
    if (p) {
      Object.assign(p, patch);
      if (patch.screenStreamId) {
        if (!remoteStreamMeta.has(socketId)) remoteStreamMeta.set(socketId, {});
        remoteStreamMeta.get(socketId).screenStreamId = patch.screenStreamId;
      }
      if (patch.cameraStreamId) {
        if (!remoteStreamMeta.has(socketId)) remoteStreamMeta.set(socketId, {});
        remoteStreamMeta.get(socketId).cameraStreamId = patch.cameraStreamId;
      }
      if (patch.screenOn === false) {
        p.screenStream = null;
        if (state.voice.pinnedKey === `${socketId}-screen`) state.voice.pinnedKey = null;
      }
      if (patch.cameraOn === false) {
        p.cameraStream = null;
        if (state.voice.pinnedKey === `${socketId}-cam`) state.voice.pinnedKey = null;
      }
      notify('voice');
    }
  });

  socket.on('rtc:stream-meta', ({ from, streams }) => {
    if (!from || !streams) return;
    remoteStreamMeta.set(from, { ...(remoteStreamMeta.get(from) || {}), ...streams });
    const p = state.voice.peers[from];
    if (p) {
      if (streams.cameraStreamId) p.cameraStreamId = streams.cameraStreamId;
      if (streams.screenStreamId) p.screenStreamId = streams.screenStreamId;
      // Re-classify any cached streams if needed
      if (p._allStreams) {
        for (const s of p._allStreams.values()) {
          classifyRemoteStream(from, s);
        }
      }
      notify('voice');
    }
  });

  socket.on('rtc:offer', async ({ from, sdp }) => {
    if (!state.voice.connected) return;
    try {
      const pc = await ensurePeerConnection(from, false);
      const meta = pcMeta.get(from);
      const offerCollision = meta.makingOffer || pc.signalingState !== 'stable';
      meta.ignoreOffer = !isPolite(from) && offerCollision;
      if (meta.ignoreOffer) return;

      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      // Drain queued ICE candidates
      while (meta.pendingCandidates.length) {
        const c = meta.pendingCandidates.shift();
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('rtc:answer', { to: from, sdp: pc.localDescription });
      sendStreamMeta(from);
    } catch (err) {
      console.warn('rtc:offer error', err);
    }
  });

  socket.on('rtc:answer', async ({ from, sdp }) => {
    const pc = pcs.get(from);
    const meta = pcMeta.get(from);
    if (!pc || !meta) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      while (meta.pendingCandidates.length) {
        const c = meta.pendingCandidates.shift();
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
    } catch (err) {
      console.warn('rtc:answer error', err);
    }
  });

  socket.on('rtc:ice-candidate', async ({ from, candidate }) => {
    const pc = pcs.get(from);
    const meta = pcMeta.get(from);
    if (!pc || !meta || !candidate) return;
    try {
      if (pc.remoteDescription && pc.remoteDescription.type) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } else {
        meta.pendingCandidates.push(candidate);
      }
    } catch (err) {
      if (!meta.ignoreOffer) console.warn('ICE error', err);
    }
  });
}

function addOrUpdatePeer(peer) {
  if (!state.voice.peers[peer.socketId]) {
    state.voice.peers[peer.socketId] = {
      ...peer,
      cameraStream: null,
      screenStream: null,
      _allStreams: new Map(),
    };
  } else {
    Object.assign(state.voice.peers[peer.socketId], peer);
  }
  if (peer.cameraStreamId || peer.screenStreamId) {
    remoteStreamMeta.set(peer.socketId, {
      ...(remoteStreamMeta.get(peer.socketId) || {}),
      cameraStreamId: peer.cameraStreamId || remoteStreamMeta.get(peer.socketId)?.cameraStreamId,
      screenStreamId: peer.screenStreamId || remoteStreamMeta.get(peer.socketId)?.screenStreamId,
    });
  }
}

function sendStreamMeta(to = null) {
  if (!socketRef || !state.voice.connected) return;
  const streams = {
    cameraStreamId: state.voice.localCamStream?.id || null,
    screenStreamId: state.voice.localScreenStream?.id || null,
  };
  socketRef.emit('rtc:stream-meta', { to, streams });
}

function classifyRemoteStream(socketId, stream) {
  const peer = state.voice.peers[socketId];
  if (!peer) return;
  if (!peer._allStreams) peer._allStreams = new Map();
  peer._allStreams.set(stream.id, stream);

  const meta = remoteStreamMeta.get(socketId) || {};
  const hasVideo = stream.getVideoTracks().length > 0;
  const hasAudio = stream.getAudioTracks().length > 0;

  if (hasAudio) {
    attachRemoteAudio(socketId, stream);
  }

  if (hasVideo) {
    if (meta.screenStreamId && stream.id === meta.screenStreamId) {
      peer.screenStream = stream;
      if (!state.voice.pinnedKey) state.voice.pinnedKey = `${socketId}-screen`;
    } else if (meta.cameraStreamId && stream.id === meta.cameraStreamId) {
      peer.cameraStream = stream;
    } else if (peer.screenOn && !peer.cameraOn) {
      peer.screenStream = stream;
    } else if (!peer.cameraStream) {
      peer.cameraStream = stream;
    } else if (peer.cameraStream.id !== stream.id) {
      peer.screenStream = stream;
    }
  }
}

function attachRemoteAudio(socketId, stream) {
  const sink = document.getElementById('audio-sink');
  if (!sink) return;
  let audioEl = remoteAudios.get(socketId);
  if (!audioEl) {
    audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.dataset.peer = socketId;
    sink.appendChild(audioEl);
    remoteAudios.set(socketId, audioEl);
  }
  audioEl.muted = state.voice.deafened;
  if (audioEl.srcObject !== stream) {
    audioEl.srcObject = stream;
    audioEl.play().catch(() => {});
  }
}

function addLocalTracksToPc(pc) {
  const existingSenders = pc.getSenders();
  const hasTrack = (track) => existingSenders.some((s) => s.track === track);

  if (state.voice.localMicStream) {
    for (const track of state.voice.localMicStream.getAudioTracks()) {
      if (!hasTrack(track)) pc.addTrack(track, state.voice.localMicStream);
    }
  }
  if (state.voice.localCamStream) {
    for (const track of state.voice.localCamStream.getVideoTracks()) {
      if (!hasTrack(track)) pc.addTrack(track, state.voice.localCamStream);
    }
  }
  if (state.voice.localScreenStream) {
    for (const track of state.voice.localScreenStream.getTracks()) {
      if (!hasTrack(track)) pc.addTrack(track, state.voice.localScreenStream);
    }
  }
}

async function ensurePeerConnection(remoteSocketId, initiate = false) {
  if (pcs.has(remoteSocketId)) return pcs.get(remoteSocketId);

  const pc = new RTCPeerConnection({ iceServers });
  pcs.set(remoteSocketId, pc);
  pcMeta.set(remoteSocketId, { makingOffer: false, ignoreOffer: false, pendingCandidates: [] });

  pc.onicecandidate = (ev) => {
    if (ev.candidate && socketRef) {
      socketRef.emit('rtc:ice-candidate', { to: remoteSocketId, candidate: ev.candidate });
    }
  };

  pc.ontrack = (ev) => {
    const stream = ev.streams?.[0] || new MediaStream([ev.track]);
    classifyRemoteStream(remoteSocketId, stream);
    ev.track.onended = () => {
      const p = state.voice.peers[remoteSocketId];
      if (!p) return;
      if (p.screenStream?.id === stream.id) p.screenStream = null;
      if (p.cameraStream?.id === stream.id) p.cameraStream = null;
      notify('voice');
    };
    notify('voice');
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      pc.restartIce?.();
    }
  };

  pc.onnegotiationneeded = async () => {
    if (!initiate && pc.signalingState !== 'stable') return;
    await negotiateWith(remoteSocketId);
  };

  addLocalTracksToPc(pc);

  if (initiate) {
    await negotiateWith(remoteSocketId);
  }
  return pc;
}

async function negotiateWith(remoteSocketId) {
  const pc = pcs.get(remoteSocketId);
  const meta = pcMeta.get(remoteSocketId);
  if (!pc || !meta || !socketRef) return;
  try {
    meta.makingOffer = true;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socketRef.emit('rtc:offer', { to: remoteSocketId, sdp: pc.localDescription });
    sendStreamMeta(remoteSocketId);
  } catch (err) {
    console.warn('negotiateWith error', err);
  } finally {
    meta.makingOffer = false;
  }
}

async function renegotiateAll() {
  sendStreamMeta(null);
  for (const [remoteId] of pcs.entries()) {
    await negotiateWith(remoteId);
  }
}

function cleanupPeer(socketId) {
  const pc = pcs.get(socketId);
  if (pc) {
    try { pc.close(); } catch {}
    pcs.delete(socketId);
  }
  pcMeta.delete(socketId);
  remoteStreamMeta.delete(socketId);
  const audioEl = remoteAudios.get(socketId);
  if (audioEl) {
    audioEl.srcObject = null;
    audioEl.remove();
    remoteAudios.delete(socketId);
  }
  if (state.voice.pinnedKey?.startsWith(`${socketId}-`)) {
    state.voice.pinnedKey = null;
  }
  delete state.voice.peers[socketId];
}

function startLocalVad(stream) {
  stopLocalVad();
  if (!stream || stream.getAudioTracks().length === 0) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    vadCtx = new AC();
    const src = vadCtx.createMediaStreamSource(stream);
    const analyser = vadCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let lastSpeaking = false;

    vadTimer = setInterval(() => {
      if (state.voice.muted || state.voice.deafened) {
        if (lastSpeaking) {
          lastSpeaking = false;
          state.voice.speaking = false;
          socketRef?.emit('voice:state', { speaking: false });
          notify('voice-speaking');
        }
        return;
      }
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;
      const speaking = avg > 16;
      if (speaking !== lastSpeaking) {
        lastSpeaking = speaking;
        state.voice.speaking = speaking;
        socketRef?.emit('voice:state', { speaking });
        notify('voice-speaking');
      }
    }, 110);
  } catch {
    // Ignore VAD failure on restricted devices
  }
}

function stopLocalVad() {
  if (vadTimer) { clearInterval(vadTimer); vadTimer = null; }
  if (vadCtx) { vadCtx.close().catch(() => {}); vadCtx = null; }
}

function getScreenConstraints() {
  const q = state.prefs.screenQuality || '1080p30';
  const map = {
    '720p30': { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    '1080p30': { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } },
    '1080p60': { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60, max: 60 } },
  };
  return {
    video: map[q] || map['1080p30'],
    audio: true,
  };
}

export async function joinVoiceRoom({ roomId, roomName, isDm = false, startWithVideo = false }) {
  if (!socketRef) {
    toast('Sem conexão com o servidor.', 'error');
    return false;
  }
  if (state.voice.connected && state.voice.roomId === roomId) {
    return true;
  }
  if (state.voice.connected) {
    leaveVoiceRoom();
  }

  // Acquire microphone gracefully (allow listen-only if missing/denied)
  let micStream = null;
  let listenOnly = false;
  try {
    if (navigator.mediaDevices?.getUserMedia) {
      const audioConstraint = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (state.prefs.audioInputId) audioConstraint.deviceId = { ideal: state.prefs.audioInputId };
      micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
    } else {
      listenOnly = true;
    }
  } catch (err) {
    listenOnly = true;
    toast('Entrou sem microfone (modo ouvinte). Libere o microfone no navegador para falar.', 'info', 4800);
  }

  state.voice.connected = true;
  state.voice.roomId = roomId;
  state.voice.roomName = roomName || 'Call';
  state.voice.isDm = isDm;
  state.voice.localMicStream = micStream;
  state.voice.listenOnly = listenOnly;
  state.voice.muted = listenOnly;
  state.voice.deafened = false;
  state.voice.cameraOn = false;
  state.voice.screenOn = false;
  state.voice.peers = {};
  state.voice.pinnedKey = null;

  if (micStream) startLocalVad(micStream);

  return new Promise((resolve) => {
    socketRef.emit(
      'voice:join',
      { roomId, muted: state.voice.muted, deafened: false, cameraOn: false, screenOn: false },
      async (res) => {
        if (!res?.ok) {
          toast(res?.error || 'Não foi possível entrar na call.', 'error');
          leaveVoiceRoom();
          return resolve(false);
        }
        sounds.join();
        for (const peer of res.peers || []) {
          addOrUpdatePeer(peer);
        }
        // Existing peers will initiate offers to us; wait briefly or start cleanly
        if (startWithVideo) {
          await toggleCamera();
        }
        notify('voice');
        resolve(true);
      }
    );
  });
}

export function leaveVoiceRoom() {
  if (!state.voice.connected) return;
  socketRef?.emit('voice:leave');
  sounds.leave();

  stopLocalVad();

  if (state.voice.localMicStream) {
    state.voice.localMicStream.getTracks().forEach((t) => t.stop());
  }
  if (state.voice.localCamStream) {
    state.voice.localCamStream.getTracks().forEach((t) => t.stop());
  }
  if (state.voice.localScreenStream) {
    state.voice.localScreenStream.getTracks().forEach((t) => t.stop());
  }

  for (const id of Array.from(pcs.keys())) cleanupPeer(id);

  state.voice.connected = false;
  state.voice.roomId = null;
  state.voice.roomName = '';
  state.voice.isDm = false;
  state.voice.localMicStream = null;
  state.voice.localCamStream = null;
  state.voice.localScreenStream = null;
  state.voice.cameraOn = false;
  state.voice.screenOn = false;
  state.voice.speaking = false;
  state.voice.pinnedKey = null;
  state.voice.peers = {};
  notify('voice');
}

export function toggleMute() {
  if (!state.voice.connected) return;
  if (state.voice.listenOnly && !state.voice.localMicStream) {
    toast('Nenhum microfone disponível neste dispositivo.', 'info');
    return;
  }
  state.voice.muted = !state.voice.muted;
  if (!state.voice.muted && state.voice.deafened) {
    state.voice.deafened = false;
    for (const el of remoteAudios.values()) el.muted = false;
  }
  if (state.voice.localMicStream) {
    for (const t of state.voice.localMicStream.getAudioTracks()) {
      t.enabled = !state.voice.muted;
    }
  }
  state.voice.muted ? sounds.mute() : sounds.unmute();
  socketRef?.emit('voice:state', { muted: state.voice.muted, deafened: state.voice.deafened });
  notify('voice');
}

export function toggleDeafen() {
  if (!state.voice.connected) return;
  state.voice.deafened = !state.voice.deafened;
  for (const el of remoteAudios.values()) {
    el.muted = state.voice.deafened;
  }
  if (state.voice.deafened && !state.voice.muted) {
    state.voice.muted = true;
    if (state.voice.localMicStream) {
      state.voice.localMicStream.getAudioTracks().forEach((t) => (t.enabled = false));
    }
  }
  state.voice.deafened ? sounds.mute() : sounds.unmute();
  socketRef?.emit('voice:state', { muted: state.voice.muted, deafened: state.voice.deafened });
  notify('voice');
}

export async function toggleCamera() {
  if (!state.voice.connected) return;
  if (state.voice.cameraOn) {
    // Stop camera
    const stream = state.voice.localCamStream;
    if (stream) {
      for (const track of stream.getTracks()) {
        for (const pc of pcs.values()) {
          const sender = pc.getSenders().find((s) => s.track === track);
          if (sender) pc.removeTrack(sender);
        }
        track.stop();
      }
    }
    state.voice.localCamStream = null;
    state.voice.cameraOn = false;
    if (state.voice.pinnedKey === 'local-cam') state.voice.pinnedKey = null;
    socketRef?.emit('voice:state', { cameraOn: false, cameraStreamId: null });
    await renegotiateAll();
    notify('voice');
    return;
  }

  try {
    const videoConstraint = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      facingMode: 'user',
    };
    if (state.prefs.videoInputId) videoConstraint.deviceId = { ideal: state.prefs.videoInputId };
    const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
    state.voice.localCamStream = stream;
    state.voice.cameraOn = true;

    for (const pc of pcs.values()) {
      for (const track of stream.getVideoTracks()) {
        pc.addTrack(track, stream);
      }
    }
    socketRef?.emit('voice:state', { cameraOn: true, cameraStreamId: stream.id });
    await renegotiateAll();
    notify('voice');
  } catch (err) {
    toast('Não foi possível acessar a câmera.', 'error');
  }
}

export async function toggleScreenShare() {
  if (!state.voice.connected) return;
  if (state.voice.screenOn) {
    await stopScreenShare();
    return;
  }

  if (!navigator.mediaDevices?.getDisplayMedia) {
    toast(
      'Este navegador (geralmente no celular) não permite transmitir a tela. Use o Chrome/Edge/Safari no PC ou transmita pela câmera.',
      'info',
      5500
    );
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia(getScreenConstraints());
    state.voice.localScreenStream = stream;
    state.voice.screenOn = true;
    state.voice.pinnedKey = 'local-screen';

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.contentHint = 'motion';
      videoTrack.onended = () => {
        stopScreenShare();
      };
    }

    for (const pc of pcs.values()) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    }
    socketRef?.emit('voice:state', { screenOn: true, screenStreamId: stream.id });
    await renegotiateAll();
    toast('Transmitindo sua tela ao vivo!', 'success');
    notify('voice');
  } catch (err) {
    if (err?.name !== 'NotAllowedError') {
      toast('Não foi possível iniciar a transmissão de tela.', 'error');
    }
  }
}

export async function stopScreenShare() {
  const stream = state.voice.localScreenStream;
  if (!stream) return;
  for (const track of stream.getTracks()) {
    for (const pc of pcs.values()) {
      const sender = pc.getSenders().find((s) => s.track === track);
      if (sender) pc.removeTrack(sender);
    }
    track.stop();
  }
  state.voice.localScreenStream = null;
  state.voice.screenOn = false;
  if (state.voice.pinnedKey === 'local-screen') state.voice.pinnedKey = null;
  socketRef?.emit('voice:state', { screenOn: false, screenStreamId: null });
  await renegotiateAll();
  notify('voice');
}
