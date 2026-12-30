const listeners = new Set();

export const state = {
  token: localStorage.getItem('pulso_token') || null,
  user: null,
  servers: [],
  dms: [],
  membersByServer: {}, // serverId -> []
  onlineUserIds: new Set(),
  voiceRooms: {}, // roomId -> [participant]
  unread: {}, // scopeId -> count
  messagesByScope: {}, // scopeId -> [msg]
  hasMoreByScope: {}, // scopeId -> boolean
  typingByScope: {}, // scopeId -> Map<userId, { displayName, timeout }>

  // Navigation
  mode: 'server', // 'server' | 'dm'
  activeServerId: null,
  activeChannelId: null,
  activeDmId: null, // null in dm mode shows DM Hub
  membersOpen: true,
  drawerOpen: false,
  membersMobileOpen: false,

  // Chat composer
  replyTo: null,
  editingMessageId: null,
  pendingAttachments: [],
  emojiPickerOpen: false,

  // Voice/Video/Screen call
  voice: {
    connected: false,
    roomId: null,
    roomName: '',
    isDm: false,
    muted: false,
    deafened: false,
    cameraOn: false,
    screenOn: false,
    speaking: false,
    listenOnly: false,
    peers: {}, // socketId -> { socketId, userId, user, muted, deafened, cameraOn, screenOn, speaking, cameraStream, screenStream, cameraStreamId, screenStreamId }
    localMicStream: null,
    localCamStream: null,
    localScreenStream: null,
    pinnedKey: null, // e.g. 'local-screen' or `${socketId}-screen` or `${socketId}-cam`
  },

  // 1-on-1 Ringing
  incomingCall: null, // { dmId, from, video }
  outgoingCall: null, // { dmId, toUser, video }

  // Settings
  prefs: {
    sounds: localStorage.getItem('pulso_sounds') !== '0',
    notifications: localStorage.getItem('pulso_notif') === '1',
    audioInputId: localStorage.getItem('pulso_audio_in') || '',
    videoInputId: localStorage.getItem('pulso_video_in') || '',
    screenQuality: localStorage.getItem('pulso_screen_q') || '1080p30',
  },

  // PWA install prompt event
  deferredInstallPrompt: null,
};

export function savePrefs() {
  localStorage.setItem('pulso_sounds', state.prefs.sounds ? '1' : '0');
  localStorage.setItem('pulso_notif', state.prefs.notifications ? '1' : '0');
  localStorage.setItem('pulso_audio_in', state.prefs.audioInputId || '');
  localStorage.setItem('pulso_video_in', state.prefs.videoInputId || '');
  localStorage.setItem('pulso_screen_q', state.prefs.screenQuality || '1080p30');
}

export function setToken(token) {
  state.token = token;
  if (token) localStorage.setItem('pulso_token', token);
  else localStorage.removeItem('pulso_token');
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(topic = 'all') {
  for (const fn of listeners) fn(topic);
}

export function getActiveServer() {
  return state.servers.find((s) => s.id === state.activeServerId) || null;
}

export function getActiveChannel() {
  const srv = getActiveServer();
  if (!srv) return null;
  return srv.channels.find((c) => c.id === state.activeChannelId) || null;
}

export function getActiveDm() {
  return state.dms.find((d) => d.id === state.activeDmId) || null;
}

export function currentScope() {
  if (state.mode === 'dm' && state.activeDmId) {
    return { scopeType: 'dm', scopeId: state.activeDmId };
  }
  const ch = getActiveChannel();
  if (ch && ch.type === 'text') {
    return { scopeType: 'channel', scopeId: ch.id };
  }
  return null;
}
