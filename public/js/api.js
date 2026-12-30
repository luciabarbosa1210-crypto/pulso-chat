import { state } from './state.js';

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Erro ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
  guest: (displayName) => request('/api/auth/guest', { method: 'POST', body: { displayName } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  me: () => request('/api/me'),
  updateMe: (patch) => request('/api/me', { method: 'PATCH', body: patch }),
  rtcConfig: () => request('/api/config/rtc'),

  createServer: (payload) => request('/api/servers', { method: 'POST', body: payload }),
  joinServer: (inviteCode) => request('/api/servers/join', { method: 'POST', body: { inviteCode } }),
  serverMembers: (serverId) => request(`/api/servers/${serverId}/members`),
  createChannel: (serverId, payload) =>
    request(`/api/servers/${serverId}/channels`, { method: 'POST', body: payload }),
  deleteChannel: (channelId) => request(`/api/channels/${channelId}`, { method: 'DELETE' }),

  searchUsers: (q = '') => request(`/api/users/search?q=${encodeURIComponent(q)}`),
  openDm: (peerId) => request('/api/dms', { method: 'POST', body: { peerId } }),

  messages: (scopeType, scopeId, before) => {
    const qs = before ? `?before=${encodeURIComponent(before)}` : '';
    return request(`/api/messages/${scopeType}/${scopeId}${qs}`);
  },

  uploadFile: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/api/upload', { method: 'POST', body: fd });
  },
};
