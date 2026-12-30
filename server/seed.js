import { db } from './db.js';

export const DEFAULT_SERVER_ID = 'srv_pulso_geral';
export const SYSTEM_USER_ID = 'usr_pulso_sistema';

export function seedDefaults() {
  const now = Date.now();

  const existingSystem = db.prepare('SELECT id FROM users WHERE id = ?').get(SYSTEM_USER_ID);
  if (!existingSystem) {
    db.prepare(`
      INSERT INTO users (id, username, display_name, password_hash, password_salt, is_guest, avatar_color, bio, status_pref, created_at)
      VALUES (?, ?, ?, NULL, NULL, 0, '#0284c7', 'Guia oficial do Pulso — calls, vídeo, tela e PV em tempo real.', 'online', ?)
    `).run(SYSTEM_USER_ID, 'pulso', 'Pulso', now);
  }

  const existingServer = db.prepare('SELECT id FROM servers WHERE id = ?').get(DEFAULT_SERVER_ID);
  if (!existingServer) {
    db.prepare(`
      INSERT INTO servers (id, name, icon_color, invite_code, owner_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(DEFAULT_SERVER_ID, 'Sala Geral', '#0284c7', 'PULSO', SYSTEM_USER_ID, now);

    db.prepare(`
      INSERT OR IGNORE INTO server_members (server_id, user_id, role, joined_at)
      VALUES (?, ?, 'owner', ?)
    `).run(DEFAULT_SERVER_ID, SYSTEM_USER_ID, now);

    const channels = [
      { id: 'chn_geral', name: 'geral', type: 'text', topic: 'Papo livre, boas-vindas e avisos da galera.', position: 0 },
      { id: 'chn_jogos', name: 'jogos', type: 'text', topic: 'Combina partida, clipe e call para jogar junto.', position: 1 },
      { id: 'chn_midia', name: 'prints-e-links', type: 'text', topic: 'Mande fotos, vídeos, links e arquivos.', position: 2 },
      { id: 'chn_voice_lobby', name: 'Lobby', type: 'voice', topic: 'Call rápida para trocar ideia.', position: 3 },
      { id: 'chn_voice_galera', name: 'Call da Galera', type: 'voice', topic: 'Voz, câmera e transmissão de tela ao vivo.', position: 4 },
      { id: 'chn_voice_jogando', name: 'Jogando Agora', type: 'voice', topic: 'Transmite a gameplay em até 1080p 60fps.', position: 5 },
    ];

    const insertChannel = db.prepare(`
      INSERT INTO channels (id, server_id, name, type, topic, position, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of channels) {
      insertChannel.run(c.id, DEFAULT_SERVER_ID, c.name, c.type, c.topic, c.position, now);
    }

    db.prepare(`
      INSERT INTO messages (id, scope_type, scope_id, author_id, content, attachments_json, created_at)
      VALUES (?, 'channel', 'chn_geral', ?, ?, '[]', ?)
    `).run(
      'msg_welcome_1',
      SYSTEM_USER_ID,
      'Bem-vindo ao Pulso! Aqui você conversa em tempo real no PC ou no celular.\n• Clique em um canal de voz (como **Lobby** ou **Call da Galera**) para entrar em chamada.\n• Durante a call, ligue a câmera ou clique em **Transmitir Tela** para mostrar sua tela ao vivo.\n• Use **Mensagens (PV)** para mandar mensagem ou ligar direto para alguém.\n• Compartilhe o código **PULSO** ou crie sua própria comunidade no botão **+**.',
      now
    );
  }
}

export function joinDefaultServer(userId) {
  const existing = db.prepare('SELECT id FROM servers WHERE id = ?').get(DEFAULT_SERVER_ID);
  if (!existing) return;
  db.prepare(`
    INSERT OR IGNORE INTO server_members (server_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(DEFAULT_SERVER_ID, userId, Date.now());
}
