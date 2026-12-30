import { api } from '../api.js';
import { setToken } from '../state.js';
import { ICONS, escapeHtml } from '../utils.js';

export function renderAuthScreen(root, onAuthenticated) {
  let tab = 'guest'; // 'guest' | 'login' | 'register'
  let error = '';
  let loading = false;

  const paint = () => {
    root.innerHTML = `
      <main class="auth-screen">
        <section class="auth-card" aria-label="Entrar no Pulso">
          <div class="auth-brand">
            <img src="/icons/icon-192.png" alt="Logo Pulso" class="auth-logo" />
            <div>
              <h1 class="auth-title">Pulso</h1>
              <p class="auth-subtitle">Voz, vídeo, tela e PV em tempo real em qualquer lugar.</p>
            </div>
          </div>

          <div class="auth-tabs" role="tablist">
            <button type="button" class="auth-tab ${tab === 'guest' ? 'active' : ''}" data-tab="guest">Entrar Rápido</button>
            <button type="button" class="auth-tab ${tab === 'login' ? 'active' : ''}" data-tab="login">Entrar</button>
            <button type="button" class="auth-tab ${tab === 'register' ? 'active' : ''}" data-tab="register">Criar Conta</button>
          </div>

          ${error ? `<div class="auth-error" role="alert">${escapeHtml(error)}</div>` : ''}

          <form class="auth-form" id="auth-form">
            ${tab === 'guest' ? `
              <div class="field">
                <label class="field-label" for="auth-display">Como a galera deve te chamar?</label>
                <input id="auth-display" name="displayName" class="input" type="text" placeholder="Ex.: Lucas, Bia, João…" maxlength="28" autofocus required />
              </div>
              <button type="submit" class="btn btn-primary btn-lg btn-block" ${loading ? 'disabled' : ''}>
                ${loading ? 'Entrando…' : 'Entrar agora'}
              </button>
              <p style="margin:0;text-align:center;font-size:12px;color:var(--text-dim)">
                Sem cadastro demorado — entra direto na Sala Geral e nas calls.
              </p>
            ` : ''}

            ${tab === 'login' ? `
              <div class="field">
                <label class="field-label" for="auth-user">Usuário (@)</label>
                <input id="auth-user" name="username" class="input" type="text" placeholder="seu.usuario" autocomplete="username" required autofocus />
              </div>
              <div class="field">
                <label class="field-label" for="auth-pass">Senha</label>
                <input id="auth-pass" name="password" class="input" type="password" placeholder="••••••" autocomplete="current-password" required />
              </div>
              <button type="submit" class="btn btn-primary btn-lg btn-block" ${loading ? 'disabled' : ''}>
                ${loading ? 'Entrando…' : 'Entrar na conta'}
              </button>
            ` : ''}

            ${tab === 'register' ? `
              <div class="field">
                <label class="field-label" for="auth-reg-name">Nome de exibição</label>
                <input id="auth-reg-name" name="displayName" class="input" type="text" placeholder="Ex.: Gabriel Silva" maxlength="32" required autofocus />
              </div>
              <div class="field">
                <label class="field-label" for="auth-reg-user">Usuário único (@)</label>
                <input id="auth-reg-user" name="username" class="input" type="text" placeholder="ex.: gabriel.silva" maxlength="24" autocomplete="username" required />
              </div>
              <div class="field">
                <label class="field-label" for="auth-reg-pass">Senha</label>
                <input id="auth-reg-pass" name="password" class="input" type="password" placeholder="Mínimo 4 caracteres" minlength="4" autocomplete="new-password" required />
              </div>
              <button type="submit" class="btn btn-success btn-lg btn-block" ${loading ? 'disabled' : ''}>
                ${loading ? 'Criando conta…' : 'Criar conta grátis'}
              </button>
            ` : ''}
          </form>

          <div class="auth-features">
            <div class="auth-feature">${ICONS.mic}<span>Calls em HD</span></div>
            <div class="auth-feature">${ICONS.monitor}<span>Tela ao vivo</span></div>
            <div class="auth-feature">${ICONS.message}<span>Chat e PV</span></div>
          </div>
        </section>
      </main>
    `;

    root.querySelectorAll('.auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.dataset.tab;
        error = '';
        paint();
      });
    });

    const form = root.querySelector('#auth-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (loading) return;
      error = '';
      loading = true;
      paint();

      const fd = new FormData(form);
      try {
        let data;
        if (tab === 'guest') {
          data = await api.guest(fd.get('displayName'));
        } else if (tab === 'login') {
          data = await api.login({ username: fd.get('username'), password: fd.get('password') });
        } else {
          data = await api.register({
            displayName: fd.get('displayName'),
            username: fd.get('username'),
            password: fd.get('password'),
          });
        }
        setToken(data.token);
        await onAuthenticated();
      } catch (err) {
        error = err.message || 'Erro ao autenticar.';
        loading = false;
        paint();
      }
    });
  };

  paint();
}
