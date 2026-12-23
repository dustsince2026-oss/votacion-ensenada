// Votación Fotógrafos de Ensenada — top 3 por dispositivo.
// Tres votos que valen igual, un solo envío por navegador: SOLO el token
// único guardado en el navegador (localStorage y cookie). La huella/
// fingerprint NO bloquea: el servidor la ignora.

const root = document.querySelector('[data-generated-space-root]');

let fingerprint = null;
let deviceToken = null;
let state = null;
let selected = new Set();
let notice = '';
let loadError = false;
let submitting = false;
let confirming = false; let whatsapp = ''; let whatsappError = '';

root.innerHTML = `
  <div class="page">
    <header>
      <div class="header-inner">
        <span class="badge">Votación abierta</span>
        <h1>Fotógrafo deportivo <span class="gold">de Ensenada</span></h1>
        <p class="intro">Elige tu <strong>top 3</strong> entre los 20 nominados. Cada voto vale igual y solo se permite un voto por número de WhatsApp, sin cuentas ni contraseñas.</p>
        <p class="total-pill" id="total-pill" hidden><span class="trophy" aria-hidden="true">🏆</span><span id="total-text"></span></p>
      </div>
    </header>
    <main id="main"></main>
    <footer>Votación en línea</footer>
    <div id="selection-slot"></div>
    <div id="modal-slot"></div>
  </div>
`;

const mainEl = document.getElementById('main');
const totalPill = document.getElementById('total-pill');
const totalText = document.getElementById('total-text');
const selectionSlot = document.getElementById('selection-slot');
const modalSlot = document.getElementById('modal-slot');

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function formatPercent(value) {
  if (value === null || value === undefined) return '';
  return `${Number(value).toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

// Huella estable v2: solo señales del aparato que no cambian entre el
// navegador interno de Facebook/Messenger/Instagram y Chrome, ni al
// girar el teléfono. Sin userAgent (cambia por navegador), sin
// devicePixelRatio y sin fuentes web ni emojis en el canvas (cambian
// según lo que ya cargó). La pantalla se normaliza min x max para que
// vertical y horizontal den la misma huella.
// fingerprint-parts:start
function normalizedScreen(width, height, colorDepth) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  return `${Math.min(w, h)}x${Math.max(w, h)}x${Number(colorDepth) || 0}`;
}

function stableFingerprintParts(signals) {
  return [
    'fp-v2',
    String(signals.platform ?? '').trim().toLowerCase(),
    String(signals.hardwareConcurrency ?? ''),
    String(signals.deviceMemory ?? ''),
    String(signals.maxTouchPoints ?? ''),
    String(signals.language ?? '').trim().toLowerCase(),
    String(signals.timezone ?? ''),
    normalizedScreen(signals.screenWidth, signals.screenHeight, signals.colorDepth),
    String(signals.canvas ?? ''),
    String(signals.webglRenderer ?? ''),
  ];
}
// fingerprint-parts:end

function canvasSignal() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    // Solo formas, colores y texto ASCII con fuente genérica del sistema:
    // nada que dependa de fuentes web cargadas o de emojis.
    ctx.fillStyle = '#f60';
    ctx.fillRect(0, 0, 120, 30);
    const gradient = ctx.createLinearGradient(0, 30, 240, 60);
    gradient.addColorStop(0, '#069');
    gradient.addColorStop(1, 'rgba(102,204,0,0.7)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 30, 240, 30);
    ctx.beginPath();
    ctx.arc(200, 18, 12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();
    ctx.textBaseline = 'top';
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#069';
    ctx.fillText('Ensenada 646', 4, 6);
    ctx.fillStyle = 'rgba(102,204,0,0.7)';
    ctx.fillText('Ensenada 646', 8, 22);
    return canvas.toDataURL();
  } catch {
    return '';
  }
}

function webglRenderer() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && ext) return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
  } catch {}
  return '';
}

async function deviceFingerprint() {
  const nav = navigator;
  // Esperar fuentes (con tope) para que el canvas no dependa de qué
  // alcanzó a cargar antes de votar o de volver.
  try {
    await Promise.race([
      document.fonts?.ready,
      new Promise((resolve) => setTimeout(resolve, 400)),
    ]);
  } catch {}
  const parts = stableFingerprintParts({
    platform: nav.userAgentData?.platform ?? nav.platform ?? '',
    hardwareConcurrency: nav.hardwareConcurrency ?? '',
    deviceMemory: nav.deviceMemory ?? '',
    maxTouchPoints: nav.maxTouchPoints ?? '',
    language: nav.language ?? '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    screenWidth: screen.width,
    screenHeight: screen.height,
    colorDepth: screen.colorDepth,
    canvas: canvasSignal(),
    webglRenderer: webglRenderer(),
  });
  const raw = parts.join('|');
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // Respaldo sin crypto.subtle: dos FNV-1a con semillas distintas.
    const fnv = (seed) => {
      let hash = seed;
      for (let i = 0; i < raw.length; i++) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return (hash >>> 0).toString(16).padStart(8, '0');
    };
    return `fnv-${fnv(2166136261)}${fnv(42424242)}-${raw.length}`;
  }
}

// Token persistente del dispositivo: se genera al votar y se guarda en
// localStorage y en una cookie de larga duración. Al volver, el servidor
// lo reconoce como ya votado aunque la huella cambie. Si borran los
// datos del navegador, la huella estable es el segundo candado.
const TOKEN_KEY = 'votacion_ensenada_token';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

function readCookieToken() {
  try {
    const match = document.cookie.match(new RegExp('(?:^|; )' + TOKEN_KEY + '=([^;]*)'));
    const value = match ? decodeURIComponent(match[1]) : '';
    return TOKEN_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

function storeDeviceToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; Max-Age=63072000; Path=/; SameSite=Lax${secure}`;
  } catch {}
}

function readDeviceToken() {
  let token = null;
  try {
    const value = localStorage.getItem(TOKEN_KEY) || '';
    if (TOKEN_PATTERN.test(value)) token = value;
  } catch {}
  if (!token) token = readCookieToken();
  // Espejar en ambos almacenes: si uno se borró, el otro lo repone.
  if (token) storeDeviceToken(token);
  return token;
}

function ensureDeviceToken() {
  const existing = readDeviceToken();
  if (existing) return existing;
  let token = '';
  try {
    token = crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    token = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  storeDeviceToken(token);
  return token;
}

async function postAction(action, args) {
  const res = await fetch('/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, args }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Algo falló. Intenta de nuevo.');
  return json.data;
}

function nomineeByKey(key) {
  return state?.nominees.find((n) => n.key === key);
}

function alreadyVoted() {
  return Array.isArray(state?.myVotes) && state.myVotes.length > 0;
}

function render() {
  if (!state) {
    totalPill.hidden = true;
    selectionSlot.innerHTML = '';
    modalSlot.innerHTML = '';
    mainEl.innerHTML = loadError
      ? `<div class="load-error"><p>No se pudo cargar la votación.</p><button type="button" class="retry" id="retry">Reintentar</button></div>`
      : '<p class="loading">Cargando nominados…</p>';
    document.getElementById('retry')?.addEventListener('click', loadState);
    return;
  }

  totalPill.hidden = false;
  totalText.textContent = `${state.totalVotes.toLocaleString('es-MX')} ${state.totalVotes === 1 ? 'voto' : 'votos'}`;

  const voted = alreadyVoted();
  const myNames = (state.myVotes || []).map((key) => nomineeByKey(key)?.name).filter(Boolean);
  const maxVisibleVotes = Math.max(0, ...state.nominees.map((n) => n.votes || 0));

  let html = '';
  if (notice) html += `<p class="notice" role="status">${escapeHtml(notice)}</p>`;
  if (voted) {
    html += `<div class="notice success">✓ Ya votaste por tu top 3: ${escapeHtml(myNames.join(', '))}. Así van los resultados:</div>`;
  }

  html += '<ul class="grid">';
  for (const nominee of state.nominees) {
    const isSelected = selected.has(nominee.key);
    const isMine = voted && state.myVotes.includes(nominee.key);
    const classes = ['card', isSelected ? 'selected' : '', isMine ? 'mine' : ''].join(' ').trim();
    html += `<li class="${classes}">`;
    if (nominee.rank !== null && nominee.rank !== undefined) {
      // Lugares 1-3 en verde (reconocimiento); 4-10 en rojo.
      const rankClass = nominee.rank <= 3 ? 'top' : 'near';
      html += `<span class="rank ${rankClass}" aria-label="Lugar ${nominee.rank}">#${nominee.rank}</span>`;
    }
    if (isSelected || isMine) html += '<span class="check" aria-hidden="true">✓</span>';
    if (nominee.logo) {
      html += `<img class="avatar logo" src="${escapeHtml(nominee.logo)}" alt="" loading="lazy" style="border-color:${escapeHtml(nominee.color)}" />`;
    } else {
      html += `<span class="avatar" aria-hidden="true" style="border-color:${escapeHtml(nominee.color)};color:${escapeHtml(nominee.color)};background-color:${escapeHtml(nominee.color)}1f">${escapeHtml(nominee.initials)}</span>`;
    }
    html += `<h2>${escapeHtml(nominee.name)}</h2>`;

    if (nominee.rank !== null && nominee.rank !== undefined && nominee.votes !== null) {
      const width = maxVisibleVotes > 0 ? Math.round((nominee.votes / maxVisibleVotes) * 100) : 0;
      const resultClass = nominee.rank <= 3 ? 'top' : 'near';
      html += `<div class="result ${resultClass}"><div class="result-line">${nominee.votes.toLocaleString('es-MX')} ${nominee.votes === 1 ? 'voto' : 'votos'} · ${formatPercent(nominee.percent)}</div><div class="bar" aria-hidden="true"><span style="width:${width}%"></span></div></div>`;
    } else if (state.totalVotes > 0) {
      html += '<div class="result outside">Fuera del top 10</div>';
    } else {
      html += '<div class="result outside">Esperando los primeros votos</div>';
    }

    if (voted) {
      if (isMine) html += '<span class="my-vote-tag">Tu voto</span>';
    } else {
      const full = selected.size >= 3 && !isSelected;
      const label = isSelected ? 'Elegido ✓' : full ? 'Ya llevas 3' : 'Elegir';
      html += `<button type="button" class="choose" data-toggle="${escapeHtml(nominee.key)}" aria-pressed="${isSelected}" ${full || submitting ? 'disabled' : ''}>${label}</button>`;
    }
    html += '</li>';
  }
  html += '</ul>';
  mainEl.innerHTML = html;

  mainEl.querySelectorAll('[data-toggle]').forEach((button) => {
    button.addEventListener('click', () => toggleSelection(button.dataset.toggle));
  });

  renderSelectionBar();
  renderModal();
}

function renderSelectionBar() {
  if (!state || alreadyVoted()) {
    selectionSlot.innerHTML = '';
    return;
  }
  const names = [...selected].map((key) => nomineeByKey(key)?.name).filter(Boolean);
  const dots = [0, 1, 2].map((i) => `<span class="dot ${i < selected.size ? 'filled' : ''}"></span>`).join('');
  selectionSlot.innerHTML = `
    <div class="selection-bar">
      <div class="selection-inner">
        <div class="selection-count">
          <strong>${selected.size} de 3 elegidos</strong>
          <span class="selection-names">${names.length ? escapeHtml(names.join(' · ')) : 'Toca “Elegir” en tus 3 favoritos'}</span>
          <span class="dots" aria-hidden="true">${dots}</span>
        </div>
        <button type="button" class="confirm-button" id="open-confirm" ${selected.size !== 3 || submitting ? 'disabled' : ''}>Confirmar mi top 3</button>
      </div>
    </div>
  `;
  document.getElementById('open-confirm')?.addEventListener('click', () => {
    confirming = true;
    renderModal();
  });
}

function renderModal() {
  if (!confirming || !state || alreadyVoted() || selected.size !== 3) {
    modalSlot.innerHTML = '';
    return;
  }
  const chosen = [...selected].map(nomineeByKey).filter(Boolean);
  modalSlot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">¿Votar por tu top 3?</h2>
        <p>Cada uno recibe un voto y valen igual. Solo se permite un voto por número de WhatsApp.</p><label for="whatsapp-input" style="display:block;margin:12px 0 6px;font-weight:600">Tu WhatsApp (10 dígitos)</label><input id="whatsapp-input" type="tel" inputmode="numeric" autocomplete="tel" placeholder="646 123 4567" value="${escapeHtml(whatsapp)}" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:10px;font-size:16px">${whatsappError ? `<p id="whatsapp-error" style="color:#c0392b;margin:8px 0 0">${escapeHtml(whatsappError)}</p>` : ''}
        <ul>
          ${chosen.map((n) => `<li>${n.logo
            ? `<img class="mini-avatar logo" src="${escapeHtml(n.logo)}" alt="" style="border-color:${escapeHtml(n.color)}" />`
            : `<span class="mini-avatar" aria-hidden="true" style="border-color:${escapeHtml(n.color)};color:${escapeHtml(n.color)};background-color:${escapeHtml(n.color)}1f">${escapeHtml(n.initials)}</span>`}${escapeHtml(n.name)}</li>`).join('')}
        </ul>
        <div class="modal-actions">
          <button type="button" class="cancel" id="cancel-vote" ${submitting ? 'disabled' : ''}>Cancelar</button>
          <button type="button" class="vote-now" id="send-vote" ${submitting ? 'disabled' : ''}>${submitting ? 'Enviando…' : 'Sí, votar'}</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('cancel-vote')?.addEventListener('click', () => {
    confirming = false;
    renderModal();
  });
  document.getElementById('modal-backdrop')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-backdrop' && !submitting) {
      confirming = false;
      renderModal();
    }
  });
  const whatsappInput = document.getElementById('whatsapp-input'); whatsappInput?.addEventListener('input', () => { whatsapp = whatsappInput.value; whatsappError = ''; const errEl = document.getElementById('whatsapp-error'); if (errEl) errEl.remove(); }); document.getElementById('send-vote')?.addEventListener('click', sendVote);
  document.getElementById('whatsapp-input')?.focus();
}

function toggleSelection(key) {
  if (!state || alreadyVoted() || submitting) return;
  if (selected.has(key)) selected.delete(key);
  else if (selected.size < 3) selected.add(key);
  notice = '';
  render();
}

async function loadState() {
  loadError = false;
  render();
  try {
    if (!fingerprint) fingerprint = await deviceFingerprint();
    if (!deviceToken) deviceToken = ensureDeviceToken(); // token único guardado en este navegador desde la primera visita
    state = await postAction('getState', { fingerprint, deviceToken: deviceToken || undefined });
    if (alreadyVoted()) selected = new Set(state.myVotes);
  } catch {
    loadError = true;
  }
  render();
}

async function sendVote() {
  if (submitting || selected.size !== 3) return; if (!state || alreadyVoted()) { confirming = false; notice = 'Ya votaste desde este navegador. Tu voto ya está registrado.'; render(); return; } let waDigits = String(whatsapp || '').replace(/\D/g, ''); if (waDigits.length === 13 && waDigits.startsWith('521')) waDigits = waDigits.slice(3); else if (waDigits.length === 12 && waDigits.startsWith('52')) waDigits = waDigits.slice(2); if (!/^[2-9]\d{9}$/.test(waDigits)) { whatsappError = 'Escribe tu WhatsApp a 10 dígitos para votar. Solo se permite un voto por número.'; renderModal(); return; } whatsappError = '';
  submitting = true;
  renderModal();
  renderSelectionBar();
  try {
    // El token se genera y se guarda ANTES de enviar: si la red falla
    // después de que el servidor registró el voto, al volver el token
    // ya está en el dispositivo y lo reconoce como ya votado.
    if (!deviceToken) deviceToken = ensureDeviceToken();
    const result = await postAction('castVote', {
      fingerprint,
      deviceToken,
      nomineeKeys: [...selected], whatsapp: waDigits,
    });
    state = result.state;
    confirming = false;
    if (!result.counted) {
      const names = (state.myVotes || []).map((key) => nomineeByKey(key)?.name).filter(Boolean);
      notice = names.length
        ? `Este dispositivo ya había votado por ${names.join(', ')}. Solo se cuenta un envío por dispositivo.`
        : 'Este dispositivo ya había votado. Solo se cuenta un envío por dispositivo.';
    } else {
      notice = '';
    }
    selected = new Set(state.myVotes || []);
  } catch (error) {
    confirming = false;
    if (error.message && error.message.includes('WhatsApp')) { confirming = true; whatsappError = error.message; notice = ''; } else { notice = error.message || 'No se pudo registrar tu voto. Revisa tu conexión e inténtalo otra vez.'; }
  } finally {
    submitting = false;
    render();
  }
}

loadState();
