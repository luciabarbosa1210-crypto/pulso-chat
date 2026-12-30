# Pulso — Voz, Vídeo, Transmissão de Tela e Chat (PV) em Tempo Real

Aplicativo estilo Discord completo, feito em **Node.js + Express + Socket.IO + WebRTC + SQLite (`node:sqlite`)** com interface responsiva e **PWA instalável** para **PC, Android e iPhone**.

## Funcionalidades

- **Calls em tempo real (Voz e Vídeo):** salas de voz nos servidores com indicador verde de quem está falando (VAD), mutar microfone, ensurdecer, ligar câmera e modo ouvinte automático caso o dispositivo não tenha microfone.
- **Transmissão de tela ao vivo:** compartilhamento de tela em tempo real (`720p 30fps`, `1080p 30fps` ou `1080p 60fps`), áudio da aba/sistema, modo destaque (**AO VIVO**), tela cheia e janela flutuante (*Picture-in-Picture*).
- **Mensagens privadas (PV) e chamadas 1-a-1:** busque qualquer pessoa pelo nome ou `@usuário`, mande mensagens em tempo real ou ligue com toque de chamada (Atender / Recusar / Cancelar).
- **Servidores e canais:** já vem com a **Sala Geral** (código de convite `PULSO`), canais de texto e voz, e você pode criar quantos servidores e canais quiser.
- **Chat completo:** respostas citadas, reações com emoji, edição/exclusão, envio de imagens e arquivos (clique, arrastar ou `Ctrl+V`), indicador de digitação, visualização de imagem em tela cheia e histórico salvo em SQLite.
- **Multiplataforma (PWA):** funciona direto no navegador e pode ser instalado como aplicativo no Windows, macOS, Linux, Android e iPhone.

## Como rodar no seu PC

Requisito: **Node.js 22+**.

```bash
npm install
npm start
```

Abra `http://localhost:3000`.

## Como instalar como aplicativo

- **PC (Chrome / Edge):** clique no ícone de instalar na barra de endereço (ou em **Configurações → Instalar Pulso no dispositivo**).
- **Android (Chrome):** toque em **⋮ → Adicionar à tela inicial / Instalar app**.
- **iPhone (Safari):** toque em **Compartilhar → Adicionar à Tela de Início**.

## Como usar pela internet no celular e com amigos

Os navegadores só liberam **microfone, câmera e transmissão de tela** em sites com **HTTPS** (ou `localhost`).

Você pode publicar o Pulso gratuitamente/barato em minutos usando o `Dockerfile` incluso em plataformas como **Railway**, **Render** ou **Fly.io**, ou em uma VPS com **Caddy** / **Cloudflare Tunnel**.

### Variáveis de ambiente opcionais (recomendado para 4G/5G)

Para garantir que chamadas WebRTC conectem mesmo em redes móveis restritas (4G/5G/NAT simétrico), configure um servidor **TURN** (como coturn, Metered ou Cloudflare Calls):

```env
PORT=3000
STUN_URL=stun:stun.l.google.com:19302
TURN_URL=turn:seu-servidor-turn:3478
TURN_USERNAME=usuario
TURN_CREDENTIAL=senha
```

> **Dica de mobile:** navegadores de celular geralmente permitem entrar na call, falar, ligar a câmera, mandar PV e **assistir** à transmissão de tela de quem está no PC. A captura de tela do navegador (`getDisplayMedia`) é suportada principalmente em navegadores de desktop.
