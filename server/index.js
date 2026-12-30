import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { Server } from 'socket.io';
import {
  db,
  publicUser,
  getOrCreateDmThread,
  hydrateMessages,
  getUserServers,
  getUserDmThreads,
  generateInviteCode,
  pickAvatarColor,
} from './db.js';
import {
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  requireAuth,
} from './auth.js';
import { seedDefaults, joinDefaultServer, SYSTEM_USER_ID } from './seed.js';
import { setupSocket, emitToUser, getOnlineUserIds, getVoiceRoomsSnapshot, broadcastPresence } from './socket.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const uploadsDir = path.join(rootDir, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

seedDefaults();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 1e7,
});

setupSocket(io);

app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));
app.use(express.static(publicDir));

// Safe file upload config
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadsDir),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname || '').slice(0, 12).replace(/[^a-zA-Z0-9.]/g, '');
    cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

// ---- Config / Health ----
app.get('/api/health', (_, res) => {
  res.json({ ok: true, app: 'Pulso', timestamp: Date.now() });
});

app.get('/api/config/rtc', (_, res) => {
  const iceServers = [
    { urls: process.env.STUN_URL || 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];
  if (process.env.TURN_URL) {
    const turn = { urls: process.env.TURN_URL.split(',').map((s) => s.trim()) };
    if (process.env.TURN_USERNAME) turn.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turn.credential = process.env.TURN_CREDENTIAL;
    iceServers.push(turn);
  }
  res.json({ iceServers });
});

// ---- Auth Routes ----
function sanitizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]/g, '');
}

app.post('/api/auth/register', (req, res) => {
  const username = sanitizeUsername(req.body?.username);
  const displayName = String(req.body?.displayName || req.body?.username || '').trim().slice(0, 32);
  const password = String(req.body?.password || '');

  if (username.length < 3 || username.length > 24) {
    return res.status(400).json({ error: 'O @usuário precisa ter entre 3 e 24 caracteres (letras, números, . _ -).' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 4 caracteres.' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    return res.status(409).json({ error: 'Esse @usuário já está em uso. Escolha outro.' });
  }

  const { hash, salt } = hashPassword(password);
  const id = `usr_${crypto.randomUUID()}`;
  const color = pickAvatarColor(username);
  db.prepare(`
    INSERT INTO users (id, username, display_name, password_hash, password_salt, is_guest, avatar_color, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
  `).run(id, username, displayName || username, hash, salt, color, Date.now());

  joinDefaultServer(id);
  const token = createSession(id);
  const user = publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  res.status(201).json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const username = sanitizeUsername(req.body?.username);
  const password = String(req.body?.password || '');

  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!row || row.is_guest || !verifyPassword(password, row.password_salt, row.password_hash)) {
    return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  }

  const token = createSession(row.id);
  res.json({ token, user: publicUser(row) });
});

app.post('/api/auth/guest', (req, res) => {
  const rawName = String(req.body?.displayName || '').trim().slice(0, 28);
  const displayName = rawName || `Convidado ${Math.floor(100 + Math.random() * 899)}`;
  let base = sanitizeUsername(displayName) || 'convidado';
  base = base.slice(0, 14);
  const suffix = Math.floor(1000 + Math.random() * 8999);
  const username = `${base}_${suffix}`;
  const id = `usr_${crypto.randomUUID()}`;
  const color = pickAvatarColor(username);

  db.prepare(`
    INSERT INTO users (id, username, display_name, password_hash, password_salt, is_guest, avatar_color, created_at)
    VALUES (?, ?, ?, NULL, NULL, 1, ?, ?)
  `).run(id, username, displayName, color, Date.now());

  joinDefaultServer(id);
  const token = createSession(id);
  const user = publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  res.status(201).json({ token, user });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  deleteSession(req.token);
  res.json({ ok: true });
});

// ---- Bootstrap / Profile ----
app.get('/api/me', requireAuth, (req, res) => {
  res.json({
    user: req.user,
    servers: getUserServers(req.user.id),
    dms: getUserDmThreads(req.user.id),
    onlineUserIds: getOnlineUserIds(),
    voiceRooms: getVoiceRoomsSnapshot(),
  });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const displayName = req.body?.displayName !== undefined
    ? String(req.body.displayName).trim().slice(0, 32)
    : req.user.displayName;
  const bio = req.body?.bio !== undefined
    ? String(req.body.bio).trim().slice(0, 180)
    : req.user.bio;
  const avatarColor = req.body?.avatarColor !== undefined && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
    ? req.body.avatarColor
    : req.user.avatarColor;
  const statusPref = ['online', 'idle', 'dnd'].includes(req.body?.statusPref)
    ? req.body.statusPref
    : req.user.statusPref;

  if (!displayName) {
    return res.status(400).json({ error: 'O nome de exibição não pode ficar vazio.' });
  }

  db.prepare(`
    UPDATE users SET display_name = ?, bio = ?, avatar_color = ?, status_pref = ? WHERE id = ?
  `).run(displayName, bio, avatarColor, statusPref, req.user.id);

  const updated = publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
  io.emit('user:updated', updated);
  broadcastPresence(io, req.user.id);
  res.json({ user: updated });
});

// ---- File Upload ----
app.post('/api/upload', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
  const isImage = (req.file.mimetype || '').startsWith('image/');
  const isVideo = (req.file.mimetype || '').startsWith('video/');
  const isAudio = (req.file.mimetype || '').startsWith('audio/');
  res.status(201).json({
    url: `/uploads/${req.file.filename}`,
    name: req.file.originalname,
    size: req.file.size,
    type: isImage ? 'image' : isVideo ? 'video' : isAudio ? 'audio' : 'file',
    mime: req.file.mimetype,
  });
});

// ---- Servers & Channels ----
app.post('/api/servers', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'Digite um nome para o servidor.' });
  const iconColor = /^#[0-9a-fA-F]{6}$/.test(req.body?.iconColor || '') ? req.body.iconColor : pickAvatarColor(name);

  let inviteCode = generateInviteCode();
  while (db.prepare('SELECT 1 FROM servers WHERE invite_code = ?').get(inviteCode)) {
    inviteCode = generateInviteCode();
  }

  const serverId = `srv_${crypto.randomUUID()}`;
  const now = Date.now();
  db.prepare(`
    INSERT INTO servers (id, name, icon_color, invite_code, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(serverId, name, iconColor, inviteCode, req.user.id, now);

  db.prepare(`
    INSERT INTO server_members (server_id, user_id, role, joined_at)
    VALUES (?, ?, 'owner', ?)
  `).run(serverId, req.user.id, now);

  const insertCh = db.prepare(`
    INSERT INTO channels (id, server_id, name, type, topic, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertCh.run(`chn_${crypto.randomUUID()}`, serverId, 'geral', 'text', `Chat principal de ${name}`, 0, now);
  insertCh.run(`chn_${crypto.randomUUID()}`, serverId, 'Call', 'voice', 'Sala de voz, vídeo e transmissão', 1, now);

  const servers = getUserServers(req.user.id);
  const created = servers.find((s) => s.id === serverId);
  res.status(201).json({ server: created });
});

app.post('/api/servers/join', requireAuth, (req, res) => {
  const code = String(req.body?.inviteCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return res.status(400).json({ error: 'Informe um código de convite.' });

  const srv = db.prepare('SELECT * FROM servers WHERE invite_code = ?').get(code);
  if (!srv) return res.status(404).json({ error: 'Código de convite não encontrado.' });

  db.prepare(`
    INSERT OR IGNORE INTO server_members (server_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(srv.id, req.user.id, Date.now());

  const servers = getUserServers(req.user.id);
  const joined = servers.find((s) => s.id === srv.id);
  io.to(`server:${srv.id}`).emit('server:member-joined', { serverId: srv.id, user: req.user });
  res.json({ server: joined });
});

app.get('/api/servers/:serverId/members', requireAuth, (req, res) => {
  const { serverId } = req.params;
  const mem = db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, req.user.id);
  if (!mem) return res.status(403).json({ error: 'Você não participa deste servidor.' });

  const rows = db.prepare(`
    SELECT u.*, sm.role, sm.joined_at
    FROM server_members sm
    INNER JOIN users u ON u.id = sm.user_id
    WHERE sm.server_id = ?
    ORDER BY u.display_name COLLATE NOCASE ASC
  `).all(serverId);

  const onlineSet = new Set(getOnlineUserIds());
  const members = rows.map((r) => ({
    ...publicUser(r),
    role: r.role,
    joinedAt: r.joined_at,
    online: onlineSet.has(r.id) || r.id === SYSTEM_USER_ID,
  }));
  res.json({ members });
});

app.post('/api/servers/:serverId/channels', requireAuth, (req, res) => {
  const { serverId } = req.params;
  const mem = db.prepare('SELECT role FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, req.user.id);
  if (!mem) return res.status(403).json({ error: 'Sem acesso a este servidor.' });

  const type = req.body?.type === 'voice' ? 'voice' : 'text';
  let name = String(req.body?.name || '').trim().slice(0, 32);
  if (!name) return res.status(400).json({ error: 'Digite o nome do canal.' });
  if (type === 'text') {
    name = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_áéíóúâêôãõç]/gi, '');
    if (!name) return res.status(400).json({ error: 'Nome de canal inválido.' });
  }
  const topic = String(req.body?.topic || '').trim().slice(0, 120);
  const posRow = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS nextPos FROM channels WHERE server_id = ?').get(serverId);
  const id = `chn_${crypto.randomUUID()}`;
  const now = Date.now();

  db.prepare(`
    INSERT INTO channels (id, server_id, name, type, topic, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, serverId, name, type, topic, posRow.nextPos, now);

  const channel = { id, serverId, name, type, topic, position: posRow.nextPos, createdAt: now };
  io.to(`server:${serverId}`).emit('channel:created', channel);
  res.status(201).json({ channel });
});

app.delete('/api/channels/:channelId', requireAuth, (req, res) => {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(req.params.channelId);
  if (!ch) return res.status(404).json({ error: 'Canal não encontrado.' });

  const mem = db.prepare('SELECT role FROM server_members WHERE server_id = ? AND user_id = ?').get(ch.server_id, req.user.id);
  if (!mem || (mem.role !== 'owner' && mem.role !== 'admin')) {
    return res.status(403).json({ error: 'Apenas donos/admins podem apagar canais.' });
  }
  db.prepare('DELETE FROM channels WHERE id = ?').run(ch.id);
  io.to(`server:${ch.server_id}`).emit('channel:deleted', { serverId: ch.server_id, channelId: ch.id });
  res.json({ ok: true });
});

// ---- Direct Messages (PV) & Users ----
app.get('/api/users/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const rows = q
    ? db.prepare(`
        SELECT * FROM users
        WHERE id != ? AND id != ? AND (username LIKE ? OR display_name LIKE ?)
        ORDER BY display_name COLLATE NOCASE ASC
        LIMIT 25
      `).all(req.user.id, SYSTEM_USER_ID, `%${q}%`, `%${q}%`)
    : db.prepare(`
        SELECT * FROM users
        WHERE id != ? AND id != ?
        ORDER BY created_at DESC
        LIMIT 25
      `).all(req.user.id, SYSTEM_USER_ID);

  const onlineSet = new Set(getOnlineUserIds());
  res.json({
    users: rows.map((r) => ({ ...publicUser(r), online: onlineSet.has(r.id) })),
  });
});

app.post('/api/dms', requireAuth, (req, res) => {
  const peerId = String(req.body?.peerId || '');
  if (!peerId || peerId === req.user.id) return res.status(400).json({ error: 'Usuário inválido.' });
  const peerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(peerId);
  if (!peerRow) return res.status(404).json({ error: 'Usuário não encontrado.' });

  const row = getOrCreateDmThread(req.user.id, peerId);
  const dmForMe = { id: row.id, peer: publicUser(peerRow), updatedAt: row.updated_at, lastMessage: null };
  const dmForPeer = { id: row.id, peer: req.user, updatedAt: row.updated_at, lastMessage: null };

  emitToUser(io, peerId, 'dm:created', dmForPeer);
  res.json({ dm: dmForMe });
});

// ---- Message History ----
app.get('/api/messages/:scopeType/:scopeId', requireAuth, (req, res) => {
  const { scopeType, scopeId } = req.params;
  const before = Number(req.query.before) || Date.now() + 1;
  const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 100);

  if (scopeType === 'channel') {
    const ok = db.prepare(`
      SELECT 1 FROM channels c
      INNER JOIN server_members sm ON sm.server_id = c.server_id
      WHERE c.id = ? AND sm.user_id = ?
    `).get(scopeId, req.user.id);
    if (!ok) return res.status(403).json({ error: 'Sem acesso a este canal.' });
  } else if (scopeType === 'dm') {
    const ok = db.prepare('SELECT 1 FROM dm_threads WHERE id = ? AND (user_a = ? OR user_b = ?)').get(
      scopeId, req.user.id, req.user.id
    );
    if (!ok) return res.status(403).json({ error: 'Sem acesso a esta conversa.' });
  } else {
    return res.status(400).json({ error: 'Escopo inválido.' });
  }

  const rows = db.prepare(`
    SELECT * FROM messages
    WHERE scope_type = ? AND scope_id = ? AND created_at < ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(scopeType, scopeId, before, limit);

  const ordered = rows.reverse();
  res.json({
    messages: hydrateMessages(ordered),
    hasMore: rows.length === limit,
  });
});

// SPA fallback (Express 5 syntax)
app.get('/{*splat}', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Rota não encontrada.' });
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

const PORT = Number(process.env.PORT || 3000);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Pulso rodando em http://localhost:${PORT}`);
});
