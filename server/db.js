import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'pulso.sqlite');
export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT,
    password_salt TEXT,
    is_guest INTEGER NOT NULL DEFAULT 0,
    avatar_color TEXT NOT NULL DEFAULT '#3b82f6',
    avatar_url TEXT,
    bio TEXT NOT NULL DEFAULT '',
    status_pref TEXT NOT NULL DEFAULT 'online',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon_color TEXT NOT NULL DEFAULT '#2563eb',
    icon_url TEXT,
    invite_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    owner_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS server_members (
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, user_id),
    FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('text', 'voice')),
    topic TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS dm_threads (
    id TEXT PRIMARY KEY,
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (user_a, user_b),
    FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    scope_type TEXT NOT NULL CHECK(scope_type IN ('channel', 'dm')),
    scope_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    reply_to_id TEXT,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    edited_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reactions (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji),
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS friendships (
    requester_id TEXT NOT NULL,
    addressee_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'accepted')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (requester_id, addressee_id),
    FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_messages_scope ON messages(scope_type, scope_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_channels_server ON channels(server_id, position ASC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_dm_users ON dm_threads(user_a, user_b);
`);

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    isGuest: Boolean(row.is_guest),
    avatarColor: row.avatar_color,
    avatarUrl: row.avatar_url || null,
    bio: row.bio || '',
    statusPref: row.status_pref || 'online',
    createdAt: row.created_at,
  };
}

export function getOrCreateDmThread(userId1, userId2) {
  const [userA, userB] = [userId1, userId2].sort();
  let row = db.prepare('SELECT * FROM dm_threads WHERE user_a = ? AND user_b = ?').get(userA, userB);
  if (!row) {
    const id = `dm_${crypto.randomUUID()}`;
    const now = Date.now();
    db.prepare('INSERT INTO dm_threads (id, user_a, user_b, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      id, userA, userB, now, now
    );
    row = { id, user_a: userA, user_b: userB, created_at: now, updated_at: now };
  }
  return row;
}

export function hydrateMessages(rows) {
  if (!rows || rows.length === 0) return [];
  const authorStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  const reactStmt = db.prepare('SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at ASC');
  const replyStmt = db.prepare('SELECT id, author_id, content, attachments_json FROM messages WHERE id = ?');

  const userCache = new Map();
  const getUser = (id) => {
    if (!userCache.has(id)) {
      userCache.set(id, publicUser(authorStmt.get(id)));
    }
    return userCache.get(id);
  };

  return rows.map((m) => {
    const reactionsRaw = reactStmt.all(m.id);
    const reactMap = new Map();
    for (const r of reactionsRaw) {
      if (!reactMap.has(r.emoji)) reactMap.set(r.emoji, []);
      reactMap.get(r.emoji).push(r.user_id);
    }
    const reactions = Array.from(reactMap.entries()).map(([emoji, users]) => ({
      emoji,
      count: users.length,
      users,
    }));

    let replyTo = null;
    if (m.reply_to_id) {
      const rm = replyStmt.get(m.reply_to_id);
      if (rm) {
        replyTo = {
          id: rm.id,
          content: rm.content,
          author: getUser(rm.author_id),
          hasAttachment: JSON.parse(rm.attachments_json || '[]').length > 0,
        };
      }
    }

    return {
      id: m.id,
      scopeType: m.scope_type,
      scopeId: m.scope_id,
      authorId: m.author_id,
      author: getUser(m.author_id),
      content: m.content,
      attachments: JSON.parse(m.attachments_json || '[]'),
      replyTo,
      reactions,
      editedAt: m.edited_at || null,
      createdAt: m.created_at,
    };
  });
}

export function getUserServers(userId) {
  const servers = db.prepare(`
    SELECT s.*, sm.role
    FROM servers s
    INNER JOIN server_members sm ON sm.server_id = s.id
    WHERE sm.user_id = ?
    ORDER BY s.created_at ASC
  `).all(userId);

  const channelStmt = db.prepare('SELECT * FROM channels WHERE server_id = ? ORDER BY position ASC, created_at ASC');
  return servers.map((s) => ({
    id: s.id,
    name: s.name,
    iconColor: s.icon_color,
    iconUrl: s.icon_url || null,
    inviteCode: s.invite_code,
    ownerId: s.owner_id,
    role: s.role,
    createdAt: s.created_at,
    channels: channelStmt.all(s.id).map((c) => ({
      id: c.id,
      serverId: c.server_id,
      name: c.name,
      type: c.type,
      topic: c.topic,
      position: c.position,
      createdAt: c.created_at,
    })),
  }));
}

export function getUserDmThreads(userId) {
  const rows = db.prepare(`
    SELECT * FROM dm_threads
    WHERE user_a = ? OR user_b = ?
    ORDER BY updated_at DESC
  `).all(userId, userId);

  const userStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  const lastMsgStmt = db.prepare(`
    SELECT content, attachments_json, author_id, created_at
    FROM messages
    WHERE scope_type = 'dm' AND scope_id = ?
    ORDER BY created_at DESC
    LIMIT 1
  `);

  return rows.map((t) => {
    const peerId = t.user_a === userId ? t.user_b : t.user_a;
    const peer = publicUser(userStmt.get(peerId));
    const lastMsg = lastMsgStmt.get(t.id);
    return {
      id: t.id,
      peer,
      updatedAt: t.updated_at,
      lastMessage: lastMsg
        ? {
            content: lastMsg.content || (JSON.parse(lastMsg.attachments_json || '[]').length ? 'Anexo' : ''),
            authorId: lastMsg.author_id,
            createdAt: lastMsg.created_at,
          }
        : null,
    };
  });
}

export function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export const AVATAR_COLORS = [
  '#2563eb', '#0284c7', '#0891b2', '#0d9488',
  '#059669', '#16a34a', '#ca8a04', '#d97706',
  '#ea580c', '#dc2626', '#e11d48', '#475569',
];

export function pickAvatarColor(seed = '') {
  if (!seed) return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}
