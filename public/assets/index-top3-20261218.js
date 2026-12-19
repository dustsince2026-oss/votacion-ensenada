// Votación Fotógrafos de Ensenada — top 3 por dispositivo.
// Tres votos que valen igual, un solo envío por huella del aparato.

const root = document.querySelector('[data-generated-space-root]');

let fingerprint = null;
let state = null;
let selected = new Set();
let notice = '';
let loadError = false;
let submitting = false;
let confirming = false;

root.innerHTML = `
  <div class="page">
    <header>
      <div class="header-inner">
        <span class="badge">Votación abierta</span>
        <h1>Fotógrafo deportivo <span class="gold">de Ensenada</span></h1>
        <p class="intro">Elige tu <strong>top 3</strong> entre los 16 nominados. Cada voto vale igual y solo se permite un envío por dispositivo, sin cuentas ni contraseñas.</p>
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

// Misma huella de la versión anterior: canvas, WebGL, pantalla, zona horaria, etc.
async function deviceFingerprint() {
  const nav = navigator;
  const parts = [
    nav.userAgent,
    nav.language,
    (nav.languages ?? []).join(','),
    String(nav.hardwareConcurrency ?? ''),
    String(nav.deviceMemory ?? ''),
    String(nav.maxTouchPoints ?? ''),
    nav.platform ?? '',
    `${screen.width}x${screen.height}x${screen.colorDepth}`,
    String(window.devicePixelRatio ?? ''),
    Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
  ];
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.textBaseline = 'top';
      ctx.font = "16px 'Barlow', sans-serif";
      ctx.fillStyle = '#f60';
      ctx.fillRect(0, 0, 120, 30);
      ctx.fillStyle = '#069';
      ctx.fillText('Ensenada 🏃📸', 4, 6);
      ctx.fillStyle = 'rgba(102,204,0,0.7)';
      ctx.fillText('Ensenada 🏃📸', 8, 22);
      parts.push(canvas.toDataURL());
    }
  } catch {}
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && ext) parts.push(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? ''));
  } catch {}
  const raw = parts.join('|');
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `fnv-${(hash >>> 0).toString(16).padStart(8, '0')}-${raw.length}`;
  }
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
      html += `<span class="rank top" aria-label="Lugar ${nominee.rank}">#${nominee.rank}</span>`;
    }
    if (isSelected || isMine) html += '<span class="check" aria-hidden="true">✓</span>';
    html += `<span class="avatar" aria-hidden="true" style="border-color:${escapeHtml(nominee.color)};color:${escapeHtml(nominee.color)};background-color:${escapeHtml(nominee.color)}1f">${escapeHtml(nominee.initials)}</span>`;
    html += `<h2>${escapeHtml(nominee.name)}</h2>`;

    if (nominee.rank !== null && nominee.rank !== undefined && nominee.votes !== null) {
      const width = maxVisibleVotes > 0 ? Math.round((nominee.votes / maxVisibleVotes) * 100) : 0;
      html += `<div class="result"><div class="result-line">${nominee.votes.toLocaleString('es-MX')} ${nominee.votes === 1 ? 'voto' : 'votos'} · ${formatPercent(nominee.percent)}</div><div class="bar" aria-hidden="true"><span style="width:${width}%"></span></div></div>`;
    } else if (state.totalVotes > 0) {
      html += '<div class="result outside">Por el momento fuera del top 3</div>';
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
        <p>Cada uno recibe un voto y valen igual. Solo puedes enviar una vez desde este dispositivo.</p>
        <ul>
          ${chosen.map((n) => `<li><span class="mini-avatar" aria-hidden="true" style="border-color:${escapeHtml(n.color)};color:${escapeHtml(n.color)};background-color:${escapeHtml(n.color)}1f">${escapeHtml(n.initials)}</span>${escapeHtml(n.name)}</li>`).join('')}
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
  document.getElementById('send-vote')?.addEventListener('click', sendVote);
  document.getElementById('send-vote')?.focus();
}

function toggleSelection(key) {
  if (alreadyVoted() || submitting) return;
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
    state = await postAction('getState', { fingerprint });
    if (alreadyVoted()) selected = new Set(state.myVotes);
  } catch {
    loadError = true;
  }
  render();
}

async function sendVote() {
  if (submitting || selected.size !== 3) return;
  submitting = true;
  renderModal();
  renderSelectionBar();
  try {
    const result = await postAction('castVote', {
      fingerprint,
      nomineeKeys: [...selected],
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
    notice = error.message || 'No se pudo registrar tu voto. Revisa tu conexión e inténtalo otra vez.';
  } finally {
    submitting = false;
    render();
  }
}

loadState();
