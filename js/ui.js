// 풍선창·알림 (윈도우식 알림창 대신 부드럽게 올라오는 창)
let layer;
function ensure() {
  if (!layer) { layer = document.createElement('div'); layer.className = 'balloon-layer'; document.body.appendChild(layer); }
  return layer;
}
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// opts: { title, html, actions:[{label, kind:'primary'|'danger'|'', onClick(close) -> bool|void}], wide, onClose }
export function balloon(opts) {
  const L = ensure();
  const wrap = document.createElement('div'); wrap.className = 'balloon-wrap';
  wrap.innerHTML = `<div class="balloon ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    ${opts.title ? `<div class="balloon-title">${esc(opts.title)}</div>` : ''}
    <div class="balloon-body">${opts.html || ''}</div>
    ${opts.actions?.length ? `<div class="balloon-actions">${opts.actions.map((a, i) => `<button class="pill ${a.kind || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
  </div>`;
  L.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('show'));
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    wrap.classList.remove('show'); wrap.classList.add('hide');
    setTimeout(() => wrap.remove(), 240);
    document.removeEventListener('keydown', onKey);
    opts.onClose && opts.onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', async (e) => {
    if (e.target === wrap && !opts.modal) return close();
    const b = e.target.closest('.balloon-actions button');
    if (!b) return;
    const a = opts.actions[+b.dataset.i];
    const r = a.onClick ? await a.onClick(close, wrap) : undefined;
    if (r !== false) close();
  });
  return { el: wrap.querySelector('.balloon'), close };
}
export function ask(title, html, okLabel = '확인', kind = 'primary') {
  return new Promise((res) => {
    balloon({ title, html, onClose: () => res(false), actions: [
      { label: '취소', onClick: () => { res(false); } },
      { label: okLabel, kind, onClick: () => { res(true); } }
    ] });
  });
}
export function prompt(title, value = '', okLabel = '확인') {
  return new Promise((res) => {
    let done = false;
    const b = balloon({ title, html: `<input class="field" type="text" value="${esc(value)}" maxlength="60">`, onClose: () => { if (!done) res(null); }, actions: [
      { label: '취소' },
      { label: okLabel, kind: 'primary', onClick: (c, w) => { done = true; res(w.querySelector('input').value.trim() || value); } }
    ] });
    const inp = b.el.querySelector('input');
    setTimeout(() => { inp.focus(); inp.select(); }, 280);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; res(inp.value.trim() || value); b.close(); } });
  });
}
let toastTimer;
export function toast(text, ms = 2200) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = text; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
// 진행 표시 풍선
export function progress(title) {
  const b = balloon({ title, modal: true, html: `<div class="prog"><div class="prog-bar"><i></i></div><div class="prog-text">준비하고 있어요</div></div>` });
  return {
    set(frac, text) { b.el.querySelector('.prog-bar i').style.width = Math.round(frac * 100) + '%'; if (text) b.el.querySelector('.prog-text').textContent = text; },
    close: b.close
  };
}
