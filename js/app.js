import * as db from './db.js';
import { balloon, ask, prompt, toast, progress, esc } from './ui.js';
import { startCamera, stopCamera, grabFrame, makeAnalyzer } from './camera.js';
import { makePdf } from './pdf.js';
import { zipParts, unzip } from './zip.js';
import * as ocr from './ocr.js';
import { isBook, bookFromQuad, bookQuad, cloneBook, mixBook, bookDiff, moveBookPoint, smoothCurve, FULL_QUAD } from './book.js';

export const VERSION = '0.3.0';
const app = document.getElementById('app');
const S = { screen: 'home', pid: null, project: null, pages: [], cur: 0, retakeShotId: null, updateReady: null };
const prefs = Object.assign({ fontSize: 28, dark: false, rate: 1, multi: true, sens: 'mid', theme: 'auto', hand: 'R' }, JSON.parse(localStorage.getItem('bs-prefs') || '{}'));
function applyThemeDarkNow() { return prefs.theme === 'dark' || (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches); }
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f1830' : '#f3f7fb');
  return dark;
}
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
const savePrefs = () => localStorage.setItem('bs-prefs', JSON.stringify(prefs));

// ---------- 그림 주소(blob URL) 정리 ----------
let liveUrls = [];
function url(blob) { if (!blob) return ''; const u = URL.createObjectURL(blob); liveUrls.push(u); return u; }
function freeUrls() { liveUrls.forEach((u) => URL.revokeObjectURL(u)); liveUrls = []; }

// ---------- 그림 처리 일꾼 ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let seq = 0; const waiting = new Map();
worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (!w) return; waiting.delete(e.data.id); e.data.ok ? w.res(e.data) : w.rej(new Error(e.data.error)); };
function runWorker(imageData, opts) {
  return new Promise((res, rej) => {
    const id = ++seq; waiting.set(id, { res, rej });
    worker.postMessage({ id, rgba: imageData.data.buffer, w: imageData.width, h: imageData.height, ...opts }, [imageData.data.buffer]);
  });
}
function toBlob(canvas, type = 'image/jpeg', q = 0.88) { return new Promise((r) => canvas.toBlob(r, type, q)); }
// 아이폰 사파리는 다 쓴 캔버스 메모리를 늦게 돌려줘서, 크기를 0으로 만들어 바로 비움
const freeCanvas = (...cs) => cs.forEach((c) => { if (c) { c.width = 0; c.height = 0; } });
async function encodePages(pages) {
  const out = [];
  for (const p of pages) {
    const c = document.createElement('canvas'); c.width = p.w; c.height = p.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.rgba), p.w, p.h), 0, 0);
    const img = await toBlob(c, 'image/jpeg', 0.88);
    const t = document.createElement('canvas'); const s = 240 / Math.max(p.w, p.h);
    t.width = Math.round(p.w * s); t.height = Math.round(p.h * s);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    const thumb = await toBlob(t, 'image/jpeg', 0.8);
    freeCanvas(c, t);
    out.push({ id: db.uid(), half: p.half, w: p.w, h: p.h, img, thumb, text: null });
  }
  return out;
}
async function shotImageData(shot) {
  const bmp = await createImageBitmap(shot.blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
  bmp.close && bmp.close();
  const d = ctx.getImageData(0, 0, c.width, c.height);
  freeCanvas(c);
  return d;
}
async function reprocessShot(project, shot) {
  const data = await shotImageData(shot);
  const r = isBook(shot.curve)
    ? await runWorker(data, { curve: shot.curve, flip: !!shot.flip, kind: 'book', split: shot.split !== false, enhance: project.enhance || 'bw' })
    : await runWorker(data, { quad: shot.quad, rotate: shot.rotate || 0, kind: project.type, split: project.type === 'book' && shot.split !== false, enhance: project.enhance || 'bw' });
  const pages = await encodePages(r.pages);
  await db.replacePagesOfShot(project.id, shot.id, pages);
  return pages;
}

// ---------- 아이콘 ----------
const I = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true" style="stroke-width:1.7"><path d="M10.3 2.5h3.4l.5 2.6 1.8.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.8 2.6.5v3.4l-2.6.5-.8 1.8 1.5 2.2-2.4 2.4-2.2-1.5-1.8.8-.5 2.6h-3.4l-.5-2.6-1.8-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.8-2.6-.5v-3.4l2.6-.5.8-1.8-1.5-2.2 2.4-2.4 2.2 1.5 1.8-.8z"/><circle cx="12" cy="12" r="3"/></svg>',
  update: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></svg>',
  fit: '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:28px;height:28px;stroke-width:2.2"><path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/><rect x="8" y="8" width="8" height="8" rx="1"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6v14"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  cam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" class="fill"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" class="fill"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" class="fill"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" class="fill"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
};
const iconBtn = (act, icon, label, extra = '') => `<button class="icon-btn" data-act="${act}" aria-label="${label}" ${extra}>${icon}</button>`;
function headerRight() {
  const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  return `<div class="head-icons">${iconBtn('theme', dark ? I.sun : I.moon, dark ? '밝은 화면으로' : '어두운 화면으로')}${iconBtn('update', I.update, '업데이트', S.updateReady ? 'data-dot="1"' : '')}${iconBtn('settings', I.gear, '설정')}</div>`;
}
const fmtDate = (t) => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };

// ---------- 화면 전환 ----------
let cleanup = null;
async function go(screen, opts = {}) {
  if (cleanup) { const c = cleanup; cleanup = null; await c(); }
  // 한 장도 안 찍고 나간 새 묶음은 지움(목록에 빈 게 쌓이지 않게)
  if (S.screen === 'capture' && screen !== 'capture' && S.project && !(await db.listPages(S.project.id)).length) { await db.deleteProject(S.project.id); if (screen !== 'home') screen = 'home'; opts = { ...opts, pid: null }; S.project = null; }
  window.speechSynthesis?.cancel();
  freeUrls();
  Object.assign(S, { screen }, opts);
  if (S.pid) { S.project = await db.getProject(S.pid); S.pages = S.project ? await db.listPages(S.pid) : []; }
  if (screen !== 'home' && !S.project) screen = S.screen = 'home';
  app.dataset.screen = screen;
  ({ home: renderHome, capture: renderCapture, export: renderExport, result: renderResult })[screen]();
}

// ================= 처음 화면 =================
async function renderHome() {
  const projects = await db.listProjects();
  const firstThumb = {};
  for (const p of projects.slice(0, 20)) { const pg = await db.listPages(p.id); firstThumb[p.id] = pg[0]?.thumb; }
  const resume = projects.find((p) => p.type === 'book' && p.count > 0);
  const lastBackup = +localStorage.getItem('bs-last-backup') || 0;
  app.innerHTML = `<div class="screen home">
    <header class="top"><img class="app-icon" src="icons/icon.svg" alt=""><h1 class="app-title">한장한장</h1>${headerRight()}</header>
    <div class="home-body">
      <div class="home-main">
        <div class="modes">
          <button class="mode-card" data-act="new-scan"><span class="mode-ico sky">${I.doc}</span><span class="mode-name">일반 스캔</span><span class="mode-desc">문서·종이를 한 장이나 여러 장</span><span class="mode-tag">JPG · PDF</span></button>
          <button class="mode-card" data-act="new-book"><span class="mode-ico mint">${I.book}</span><span class="mode-name">북스캔</span><span class="mode-desc">책을 펼쳐 넘기며 연속으로</span><span class="mode-tag">PDF · 큰 글씨</span></button>
        </div>
        ${resume ? `<div class="resume">
          <div class="resume-head"><span class="chip-mint">북스캔</span><span>${fmtDate(resume.updatedAt)}에 여기까지 찍었어요</span></div>
          <div class="resume-title">${esc(resume.title)}</div>
          <div class="resume-sub">${resume.count}쪽 저장됨</div>
          <button class="big-btn bright" data-act="resume" data-id="${resume.id}">${resume.count + 1}쪽부터 이어서 찍기</button>
        </div>` : `<div class="resume empty"><div class="resume-title">처음이시군요</div><div class="resume-sub">위에서 일반 스캔이나 북스캔을 골라 시작하세요. 찍은 건 이 폰 안에 저장되고, 중간에 닫아도 이어서 할 수 있어요.</div></div>`}
      </div>
      <div class="home-side">
        <div class="list-head"><h2>최근 스캔</h2><span>${projects.length}개</span></div>
        <div class="recent scroll">
          ${projects.length ? projects.map((p) => `<div class="row">
            <button class="row-main" data-act="open" data-id="${p.id}">
              <span class="row-thumb ${p.type}">${firstThumb[p.id] ? `<img src="${url(firstThumb[p.id])}" alt="">` : ''}</span>
              <span class="row-text"><span class="row-title">${esc(p.title)}</span><span class="row-sub">${p.type === 'book' ? '북스캔' : '일반 스캔'} · ${p.count || 0}${p.type === 'book' ? '쪽' : '장'} · ${fmtDate(p.updatedAt)}</span></span>
              <span class="row-tag ${p.type}">${p.type === 'book' ? '읽기' : '내보내기'}</span>
            </button>
            ${iconBtn('proj-menu', I.more, '이름 바꾸기·지우기', `data-id="${p.id}"`)}
          </div>`).join('') : '<div class="empty-note">아직 스캔한 게 없어요</div>'}
        </div>
        <div class="backup-row">
          <span class="backup-ico">${I.shield}</span>
          <span class="backup-text"><b>이 폰 안에 저장돼요</b><span>${lastBackup ? `마지막 백업 ${fmtDate(lastBackup)}` : '아직 백업하지 않았어요'}</span></span>
          <button class="pill" data-act="backup">백업</button>
        </div>
      </div>
    </div>
  </div>`;
}

// ================= 찍기 화면 =================
const SENS = { low: { move: 14, still: 3.5, hold: 900 }, mid: { move: 10, still: 4.5, hold: 650 }, high: { move: 8, still: 5.5, hold: 500 } };
const FULL_REGION = FULL_QUAD;
const quadWideOf = (q, aspect) => {
  const d = (a, b) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
  return (d(q[0], q[1]) + d(q[3], q[2])) >= (d(q[0], q[3]) + d(q[1], q[2])) * 0.95;
};
// 0.2까지 찍은 장(네 점 + 돌리기) → 0.3 책 영역과 뒤집기
function legacyBook(shot) {
  const q = shot.quad || FULL_REGION, aspect = (shot.w || 4) / (shot.h || 3);
  const wide = quadWideOf(q, aspect), rot = shot.rotate || 0;
  return { curve: bookFromQuad(q, aspect), flip: wide ? rot === 2 : rot === 1 };
}
function lastThumbHtml(p) { return p ? `<img src="${url(p.thumb)}" alt="">` : ''; }
async function renderCapture() {
  const P = S.project, book = P.type === 'book';
  const lastPage = S.pages[S.pages.length - 1];
  const locked = () => (book ? S.project.lock !== false : !!S.scanLock);
  app.innerHTML = `<div class="screen capture ${book ? 'book' : 'scan'} hand-${prefs.hand === 'L' ? 'L' : 'R'}">
    <div class="cam">
      <video playsinline muted autoplay></video>
      <div class="region-layer"></div>
      <div class="cam-top">
        ${iconBtn('cap-back', I.back, '뒤로', 'data-dark="1"')}
        <span class="cam-pill strong">${book ? '북스캔' : '일반 스캔'}</span>
        ${S.retakeShotId ? '<span class="cam-pill warn">다시 찍기</span>' : ''}
        <span class="grow"></span>
        ${book ? `<button class="toggle sm" data-act="t-split" aria-pressed="${P.split !== false}">두 쪽 나누기 ${P.split !== false ? '켬' : '끔'}</button>`
    : `<div class="seg dark sm"><button data-act="one" aria-pressed="${!prefs.multi}">한 장</button><button data-act="multi" aria-pressed="${prefs.multi}">여러 장</button></div>`}
      </div>
      <div class="cam-status"><span>카메라를 켜고 있어요</span></div>
      <div class="flash"></div>
    </div>
    <div class="cam-controls">
      <div class="c-left">
        ${book ? `<button class="last-thumb" data-act="cap-fix" aria-label="방금 찍은 쪽 고치기" ${lastPage ? '' : 'disabled'}><span class="lt-img">${lastThumbHtml(lastPage)}</span></button>
          <button class="c-finish" data-act="cap-result" ${lastPage ? '' : 'disabled'}><span class="saved-count">${P.count || 0}쪽</span><span>다 찍었어요</span></button>`
    : `<span class="last-thumb"><span class="lt-img">${lastThumbHtml(lastPage)}</span></span><span class="c-finish"><span class="saved-count">${S.pages.length}장</span><span>찍었어요</span></span>`}
      </div>
      <button class="toggle c-lock" data-act="t-lock" aria-pressed="${locked()}">${locked() ? '영역 고정' : '영역 따라가기'}</button>
      ${book ? `<button class="toggle c-auto" data-act="t-auto" aria-pressed="${P.auto !== false}">자동 찍기 ${P.auto !== false ? '켬' : '끔'}</button>`
    : `<button class="done-btn c-auto" data-act="cap-done" ${S.pages.length ? '' : 'disabled'}>완료</button>`}
      <div class="c-fit"><button class="fit-btn" data-act="fit" aria-label="자동 맞추기">${I.fit}</button><span>맞추기</span></div>
      <button class="shutter" data-act="shoot" aria-label="지금 찍기"></button>
    </div>
  </div>`;
  const video = app.querySelector('video'), layer = app.querySelector('.region-layer'), status = app.querySelector('.cam-status span');
  const setStatus = (t) => { if (status.textContent !== t) status.textContent = t; };
  try { await startCamera(video); }
  catch (e) {
    setStatus('카메라를 켜지 못했어요');
    balloon({ title: '카메라를 켜지 못했어요', html: `<p>사파리가 카메라를 쓰도록 허락해 주세요. 설정 › 앱 › Safari › 카메라에서 "허용"으로 바꾼 뒤 다시 열면 돼요.</p><p class="small">${esc(e.message || e.name || '')}</p>`, actions: [{ label: '처음 화면으로', kind: 'primary', onClick: () => { go('home'); } }] });
    return;
  }
  const analyze = makeAnalyzer(video);
  const aspect = () => (video.videoWidth || 3) / (video.videoHeight || 4);
  // 스캔 영역: 북스캔은 책마다 기억(곡선 두 개 + 가운데), 일반 스캔은 네 모서리
  let region = book ? (isBook(P.region) ? P.region : P.region ? bookFromQuad(P.region, aspect()) : null) : (S.scanRegion || null);
  const fallback = () => (book ? bookFromQuad(FULL_REGION, aspect()) : FULL_REGION);
  let lastDrag = 0, saveTimer = 0, anim = 0;
  const saveRegion = (r) => { if (book) { clearTimeout(saveTimer); saveTimer = setTimeout(async () => { S.project = await db.touchProject(P.id, { region: r }); }, 400); } else S.scanRegion = r; };
  const editor = makeRegionEditor(layer, video, () => region || fallback(), (r) => { region = r; lastDrag = Date.now(); saveRegion(r); });
  const moveTo = (target, ms = 260) => {
    cancelAnimationFrame(anim);
    const from = region || fallback(), t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      region = book ? mixBook(from, target, e) : from.map((p, i) => [p[0] + (target[i][0] - p[0]) * e, p[1] + (target[i][1] - p[1]) * e]);
      editor.draw();
      if (k < 1) anim = requestAnimationFrame(step); else { region = target; saveRegion(target); }
    };
    anim = requestAnimationFrame(step);
  };
  S._fit = () => {
    lastDrag = Date.now();
    if (book) {
      const res = analyze.detectBook(region || fallback(), 'fit');
      if (res && (res.found || res.score > 0.35)) { moveTo(res.r); toast(res.found ? '책 테두리에 맞췄어요. 어긋난 곳은 초록 점을 끌어 고쳐요' : '가까운 가장자리에 붙였어요. 어긋난 곳은 초록 점을 끌어 고쳐요', 2600); }
      else toast('책 테두리를 찾지 못했어요. 초록 점을 끌어 직접 맞춰 주세요', 3000);
      return;
    }
    const q = analyze.detect();
    if (q) { moveTo(q); toast('종이 테두리에 맞췄어요. 모서리를 끌어 고칠 수 있어요'); }
    else toast('테두리를 찾지 못했어요. 초록 동그라미를 끌어 직접 맞춰 주세요', 3000);
  };
  let ready = false, busy = false, armed = false, stillSince = 0;
  const t0 = Date.now(); let lastDetect = 0; const recent = [];
  const sens = () => SENS[prefs.sens] || SENS.mid;
  editor.draw();
  const timer = setInterval(() => {
    if (busy || document.hidden || S.fixOpen) return;
    const r = analyze(); if (!r) return;
    const now = Date.now();
    if (!ready) {
      if (r.bright > 14 && now - t0 > 700) {
        ready = true; editor.draw();
        if (!region) {
          if (book) { const res = analyze.detectBook(null, 'fit'); if (res && (res.found || res.score > 0.5)) moveTo(res.r); else { region = fallback(); editor.draw(); } }
          else { const q = analyze.detect(); if (q) moveTo(q); else { region = FULL_REGION.map((p) => p.slice()); editor.draw(); } }
        }
      } else { setStatus('카메라를 켜고 있어요'); return; }
    }
    // 영역 따라가기: 북스캔은 지금 자리 근처의 가장자리만 살짝, 일반 스캔은 같은 테두리가 세 번 이어 잡히면
    if (!locked() && now - lastDetect > (book ? 600 : 450) && now - lastDrag > 3000 && !editor.dragging()) {
      lastDetect = now;
      if (book) {
        const res = analyze.detectBook(region || fallback(), 'follow');
        if (res && res.score > 0.5) { const dv = bookDiff(res.r, region || fallback()); if (dv > 0.006 && dv < 0.08) moveTo(res.r, 180); }
      } else {
        const q = analyze.detect();
        if (q) { recent.push(q); if (recent.length > 3) recent.shift(); } else recent.length = 0;
        if (recent.length === 3 && recent.every((a) => quadDiff(a, recent[2]) < 0.03) && quadDiff(region || FULL_REGION, recent[2]) > 0.02) moveTo(recent[2]);
      }
    }
    if (!book) { setStatus('초록 테두리 안이 찍혀요. 모서리를 끌어 고칠 수 있어요'); return; }
    const auto = S.project.auto !== false, sv = sens();
    if (!S.pages.length) { setStatus('초록 점을 책 가장자리에 맞추고 동그란 버튼을 눌러 주세요'); return; }
    if (!auto) { setStatus('동그란 버튼을 눌러 찍어요'); return; }
    if (editor.dragging() || now - lastDrag < 1500) { stillSince = 0; setStatus('테두리를 맞추고 있어요'); return; }
    if (r.motion > sv.move) { armed = true; stillSince = 0; setStatus('넘기는 중이에요'); return; }
    if (r.motion < sv.still) { if (!stillSince) stillSince = now; } else stillSince = 0;
    if (armed && stillSince && now - stillSince > sv.hold) { armed = false; shoot(); return; }
    setStatus(armed ? '멈추면 찰칵 찍어요' : '다음 장을 넘기세요. 손을 떼면 찍어요');
  }, 200);
  const onResize = () => editor.draw();
  window.addEventListener('resize', onResize);
  S._redrawRegion = onResize;
  cleanup = () => { clearInterval(timer); cancelAnimationFrame(anim); clearTimeout(saveTimer); window.removeEventListener('resize', onResize); stopCamera(); S._fit = null; S._shoot = null; S._redrawRegion = null; };

  async function shoot() {
    if (busy) return;
    if (!ready) { toast('카메라가 아직 켜지는 중이에요'); return; }
    busy = true;
    const fl = app.querySelector('.flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    setStatus('찰칵! 정리하고 있어요');
    try {
      let frame, tries = 0;
      // 화면이 까만 순간은 건너뜀
      for (;;) {
        frame = grabFrame(video, 3200);
        const smp = frame.ctx.getImageData(0, 0, frame.w, frame.h).data;
        let sum = 0, cnt = 0; for (let i = 0; i < smp.length; i += 4 * 997) { sum += smp[i] + smp[i + 1] + smp[i + 2]; cnt++; }
        if (sum / cnt / 3 > 12 || tries >= 5) break;
        freeCanvas(frame.canvas); tries++; await new Promise((r) => setTimeout(r, 250));
      }
      const { canvas, ctx, w, h } = frame;
      const orig = await toBlob(canvas, 'image/jpeg', 0.85);
      const data = ctx.getImageData(0, 0, w, h);
      freeCanvas(canvas);
      const Pp = S.project;
      const split = book && Pp.split !== false;
      let shot, pages;
      if (book) {
        const curve = cloneBook(region || fallback()), flip = !!Pp.flip;
        const r = await runWorker(data, { curve, snap: true, flip, kind: 'book', split, enhance: Pp.enhance || 'bw' });
        pages = await encodePages(r.pages);
        shot = { id: db.uid(), blob: orig, w, h, curve: r.curve, quad: bookQuad(r.curve), flip, split, auto: false, createdAt: Date.now() };
      } else {
        const quad = (region || FULL_REGION).map((p) => p.slice());
        const r = await runWorker(data, { quad, rotate: 0, kind: Pp.type, split: false, enhance: Pp.enhance || 'bw' });
        pages = await encodePages(r.pages);
        shot = { id: db.uid(), blob: orig, w, h, quad, auto: false, rotate: 0, split: false, createdAt: Date.now() };
      }
      const replacing = S.retakeShotId;
      await db.saveShot(Pp.id, shot, pages, replacing);
      S.project = await db.getProject(Pp.id); S.pages = await db.listPages(Pp.id);
      if (replacing) {
        S.retakeShotId = null;
        const idx = S.pages.findIndex((p) => p.shotId === shot.id);
        toast('다시 찍은 쪽으로 바꿨어요');
        return go(book ? 'result' : 'export', { cur: Math.max(0, idx) });
      }
      if (!book && !prefs.multi) return go('export');
      updateCaptureCounts(pages);
      setStatus(book ? '저장했어요. 다음 장을 넘기세요' : '저장했어요. 다음 장을 놓으세요');
    } catch (e) {
      toast('찍은 사진을 정리하지 못했어요: ' + (e.message || e));
    } finally { busy = false; stillSince = 0; }
  }
  S._shoot = shoot;
}
function quadDiff(a, b) { let m = 0; for (let i = 0; i < 4; i++) m = Math.max(m, Math.abs(a[i][0] - b[i][0]), Math.abs(a[i][1] - b[i][1])); return m; }
// 미리보기(동영상·사진) 위에서 점을 끌어 영역 맞추기. 북스캔은 점 10개(위·아래 곡선 + 가운데), 일반 스캔은 네 모서리
const BOOK_KEYS = ['A0', 'A1', 'A2', 'A3', 'A4', 'B0', 'B1', 'B2', 'B3', 'B4'];
function makeRegionEditor(layer, media, get, set) {
  let built = null, drag = null;
  const hs = () => [...layer.querySelectorAll('.rg-handle')];
  function build() {
    const b = isBook(get()); if (built === b) return; built = b;
    const keys = b ? BOOK_KEYS : ['0', '1', '2', '3'];
    layer.innerHTML = `<svg class="rg-svg" aria-hidden="true"><path class="rg-dim" fill-rule="evenodd"/><path class="rg-line"/>${b ? '<line class="rg-gutter"/>' : ''}</svg>${keys.map((k, i) => {
      const cls = b ? (k[1] === '1' || k[1] === '3' ? ' mini' : k[1] === '2' ? ' mid' : '') : '';
      return `<div class="rg-handle${cls}" data-h="${k}" role="slider" aria-label="${b ? `초록 점 ${i + 1}` : `스캔 영역 모서리 ${i + 1}`}" tabindex="0"></div>`;
    }).join('')}`;
  }
  const box = () => {
    const r = layer.getBoundingClientRect(), vw = media.videoWidth || media.naturalWidth || 3, vh = media.videoHeight || media.naturalHeight || 4;
    const s = Math.min(r.width / vw, r.height / vh), w = vw * s, h = vh * s;
    return { W: r.width, H: r.height, x: (r.width - w) / 2, y: (r.height - h) / 2, w, h, left: r.left, top: r.top };
  };
  const ptOf = (r, k) => (isBook(r) ? r[k[0]][+k[1]] : r[+k]);
  function draw() {
    build();
    const b = box(), r = get(), P = ([x, y]) => [b.x + x * b.w, b.y + y * b.h];
    const svg = layer.querySelector('svg'); svg.setAttribute('viewBox', `0 0 ${b.W} ${b.H}`);
    const outline = isBook(r) ? smoothCurve(r.A).concat(smoothCurve(r.B).reverse()).map(P) : r.map(P);
    const d = 'M' + outline.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') + ' Z';
    layer.querySelector('.rg-line').setAttribute('d', d);
    layer.querySelector('.rg-dim').setAttribute('d', `M0 0H${b.W}V${b.H}H0Z ${d}`);
    if (isBook(r)) { const g = layer.querySelector('.rg-gutter'), a = P(r.A[2]), c = P(r.B[2]); g.setAttribute('x1', a[0]); g.setAttribute('y1', a[1]); g.setAttribute('x2', c[0]); g.setAttribute('y2', c[1]); }
    hs().forEach((h) => { const p = P(ptOf(r, h.dataset.h)); h.style.transform = `translate(${p[0]}px, ${p[1]}px)`; });
  }
  const moveTo = (k, p) => {
    const r = get();
    if (isBook(r)) set(moveBookPoint(r, k[0], +k[1], p));
    else { const q = r.map((v) => v.slice()); q[+k] = [Math.min(1, Math.max(0, p[0])), Math.min(1, Math.max(0, p[1]))]; set(q); }
    draw();
  };
  layer.addEventListener('pointerdown', (e) => { const h = e.target.closest('.rg-handle'); if (!h) return; drag = h.dataset.h; h.setPointerCapture(e.pointerId); h.classList.add('on'); e.preventDefault(); });
  layer.addEventListener('pointermove', (e) => { if (drag == null) return; const b = box(); moveTo(drag, [(e.clientX - b.left - b.x) / b.w, (e.clientY - b.top - b.y) / b.h]); });
  const end = () => { if (drag != null) { hs().forEach((h) => h.classList.remove('on')); drag = null; } };
  layer.addEventListener('pointerup', end); layer.addEventListener('pointercancel', end);
  layer.addEventListener('keydown', (e) => {
    const h = e.target.closest('.rg-handle'); if (!h) return;
    const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key]; if (!d) return;
    const p = ptOf(get(), h.dataset.h); moveTo(h.dataset.h, [p[0] + d[0], p[1] + d[1]]); e.preventDefault();
  });
  return { draw, dragging: () => drag != null };
}
function updateCaptureCounts(newPages) {
  const P = S.project, book = P.type === 'book';
  const sc = app.querySelector('.saved-count'); if (sc) sc.textContent = book ? `${P.count}쪽` : `${S.pages.length}장`;
  const lt = app.querySelector('.last-thumb');
  if (lt) { lt.disabled = false; lt.querySelector('.lt-img').innerHTML = lastThumbHtml(newPages[newPages.length - 1]); }
  const fin = app.querySelector('.c-finish'); if (fin) fin.disabled = false;
  const done = app.querySelector('.done-btn'); if (done) done.disabled = !S.pages.length;
}

// ---------- 휜 쪽 고치기 (북스캔 한 장) ----------
async function bookFixer(shotId, from) {
  const shot = await db.getShot(shotId); if (!shot) return;
  const P = S.project;
  let curve, flip;
  if (isBook(shot.curve)) { curve = cloneBook(shot.curve); flip = !!shot.flip; } else ({ curve, flip } = legacyBook(shot));
  const shotPages = S.pages.filter((p) => p.shotId === shotId);
  const idx = shotPages.map((p) => S.pages.indexOf(p) + 1);
  const name = idx.length > 1 ? `${idx[0]}~${idx[idx.length - 1]}쪽` : idx.length ? `${idx[0]}쪽` : '이 장';
  let changed = !isBook(shot.curve), preview = null, mode = 'after', busyFx = false;
  S.fixOpen = true;
  const ov = document.createElement('div'); ov.className = `fix-screen hand-${prefs.hand === 'L' ? 'L' : 'R'}`;
  ov.innerHTML = `<div class="fx-main">
      <div class="fx-head">${iconBtn('fx-back', I.back, '닫기', 'data-dark="1"')}<span>${name} 고치기</span></div>
      <div class="fx-stage"><img class="fx-photo" alt=""><div class="region-layer"></div><div class="fx-after"></div></div>
    </div>
    <div class="fx-side">
      <div class="seg dark fx-seg"><button data-fx="before" aria-pressed="false">펴기 전 · 점 고치기</button><button data-fx="after" aria-pressed="true">펴기 후</button></div>
      <p class="fx-hint"></p>
      <div class="fx-btns"><button class="pill ghost" data-fx="retake">다시 찍기</button><button class="pill mint" data-fx="ok">${from === 'capture' ? '좋아요, 계속 찍기' : '좋아요'}</button></div>
    </div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  const img = ov.querySelector('.fx-photo'), layer = ov.querySelector('.region-layer'), after = ov.querySelector('.fx-after'), hint = ov.querySelector('.fx-hint');
  img.src = url(shot.blob);
  const editor = makeRegionEditor(layer, img, () => curve, (c) => { curve = c; changed = true; });
  img.onload = () => editor.draw();
  const onResize = () => editor.draw(); window.addEventListener('resize', onResize);
  const showImgs = (srcs) => { after.innerHTML = srcs.map((s) => `<img src="${s}" alt="">`).join(''); };
  async function renderPreview() {
    if (!changed || (preview && bookDiff(preview.curve, curve) < 1e-9)) return;
    busyFx = true; after.innerHTML = '<span class="fx-wait">펴는 중이에요</span>';
    try {
      const data = await shotImageData(shot);
      const r = await runWorker(data, { curve: cloneBook(curve), flip, kind: 'book', split: shot.split !== false && P.split !== false, enhance: P.enhance || 'bw' });
      const srcs = [];
      for (const p of r.pages) {
        const c = document.createElement('canvas'); c.width = p.w; c.height = p.h;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.rgba), p.w, p.h), 0, 0);
        srcs.push(url(await toBlob(c, 'image/jpeg', 0.8))); freeCanvas(c);
      }
      preview = { curve: cloneBook(curve), pages: r.pages };
      if (mode === 'after') showImgs(srcs);
      preview.srcs = srcs;
    } catch (err) { after.innerHTML = `<span class="fx-wait">펴지 못했어요: ${esc(err.message || err)}</span>`; }
    finally { busyFx = false; }
  }
  function setMode(m) {
    mode = m;
    ov.querySelectorAll('[data-fx="before"],[data-fx="after"]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.fx === m));
    ov.classList.toggle('after', m === 'after');
    if (m === 'before') { hint.textContent = '초록 점을 책 가장자리에 맞추면 그 모양대로 펴요. 가운데 점은 책 가운데 접힌 곳에 맞춰요.'; requestAnimationFrame(() => editor.draw()); }
    else {
      hint.textContent = '휜 줄을 곧게 폈어요. 어색하면 "펴기 전"에서 초록 점을 끌어 고쳐요.';
      if (changed && !(preview && bookDiff(preview.curve, curve) < 1e-9)) renderPreview();
      else if (preview?.srcs) showImgs(preview.srcs);
      else showImgs(shotPages.map((p) => url(p.img)));
    }
  }
  setMode('after');
  const close = () => { window.removeEventListener('resize', onResize); S.fixOpen = false; ov.classList.remove('show'); setTimeout(() => ov.remove(), 240); };
  ov.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-fx]')?.dataset.fx || (e.target.closest('[data-act="fx-back"]') ? 'back' : null); if (!f || busyFx) return;
    if (f === 'before' || f === 'after') return setMode(f);
    if (f === 'back') return close();
    if (f === 'retake') { close(); return go('capture', { retakeShotId: shotId }); }
    if (f === 'ok') {
      if (!changed) return close();
      const pr = progress('다시 정리하는 중');
      try {
        let pagesRaw;
        if (preview && bookDiff(preview.curve, curve) < 1e-9) pagesRaw = preview.pages;
        else { const data = await shotImageData(shot); pagesRaw = (await runWorker(data, { curve: cloneBook(curve), flip, kind: 'book', split: shot.split !== false && P.split !== false, enhance: P.enhance || 'bw' })).pages; }
        shot.curve = cloneBook(curve); shot.quad = bookQuad(curve); shot.flip = flip;
        await db.importProject(S.project, [shot], []);
        const pages = await encodePages(pagesRaw);
        await db.replacePagesOfShot(S.project.id, shot.id, pages);
        // 다음 장부터도 이 모양으로
        if (from === 'capture') S.project = await db.touchProject(S.project.id, { region: cloneBook(curve) });
      } catch (err) { toast('다시 정리하지 못했어요: ' + (err.message || err)); }
      finally { pr.close(); }
      close();
      S.pages = await db.listPages(S.project.id);
      if (from === 'capture') { updateCaptureCounts(S.pages.slice(-1)); toast('고쳤어요'); }
      else await go(S.screen);
    }
  });
}

// ================= 일반 스캔 내보내기 =================
function renderExport() {
  const P = S.project, pages = S.pages;
  app.innerHTML = `<div class="screen export">
    <header class="top">${iconBtn('home', I.back, '처음 화면으로')}<h1 class="page-title" data-act="rename">${esc(P.title)}</h1>${headerRight()}</header>
    <div class="export-body">
      <div class="export-main">
        <div class="sub-head"><span>${pages.length}장 · 눌러서 고치거나 순서 바꾸기</span><button class="link-btn" data-act="more-shots">+ 더 찍기</button></div>
        <div class="grid scroll">${pages.map((p, i) => `<button class="sheet" data-act="sheet" data-i="${i}"><img src="${url(p.thumb)}" alt="${i + 1}번째 장"><span class="sheet-no">${i + 1}</span></button>`).join('') || '<div class="empty-note">찍은 장이 없어요</div>'}</div>
      </div>
      <div class="export-side">
        <div class="opt-label">보정</div>
        <div class="chips"><button class="chip" data-act="enh" data-v="bw" aria-pressed="${(P.enhance || 'bw') === 'bw'}">흑백 문서</button><button class="chip" data-act="enh" data-v="color" aria-pressed="${P.enhance === 'color'}">컬러 그대로</button></div>
        <button class="out-btn" data-act="jpg" ${pages.length ? '' : 'disabled'}><span class="out-ico peach">JPG</span><span><b>JPG로 내보내기</b><span>한 장씩 ${pages.length}개 파일로 저장</span></span></button>
        <button class="out-btn primary" data-act="pdf" ${pages.length ? '' : 'disabled'}><span class="out-ico white">PDF</span><span><b>PDF로 내보내기</b><span>${pages.length}장을 한 파일로 묶기</span></span></button>
      </div>
    </div>
  </div>`;
}

// ================= 북스캔 결과 =================
let reading = null;
function renderResult() {
  const P = S.project, pages = S.pages;
  if (!pages.length) return go('capture');
  S.cur = Math.min(Math.max(0, S.cur || 0), pages.length - 1);
  const p = pages[S.cur];
  app.innerHTML = `<div class="screen result">
    <header class="top">${iconBtn('home', I.back, '처음 화면으로')}<h1 class="page-title" data-act="rename">${esc(P.title)}</h1>${iconBtn('continue', I.cam, '이어서 찍기')}${headerRight()}</header>
    <div class="result-body">
      <div class="strip scroll">${pages.map((pg, i) => `<button class="strip-item ${i === S.cur ? 'on' : ''}" data-act="goto" data-i="${i}"><img src="${url(pg.thumb)}" alt=""><span>${i + 1}</span></button>`).join('')}</div>
      <div class="viewer">
        <button class="page-img" data-act="page-menu" aria-label="이 쪽 고치기"><img src="${url(p.img)}" alt="${S.cur + 1}쪽"></button>
        <div class="viewer-nav">${iconBtn('prev-page', I.left, '앞 쪽', S.cur ? '' : 'disabled')}<span>${S.cur + 1} / ${pages.length}쪽</span>${iconBtn('next-page', I.right, '다음 쪽', S.cur < pages.length - 1 ? '' : 'disabled')}</div>
      </div>
      <div class="reader">
        <div class="seg"><button data-act="tab-big" aria-pressed="${S.tab !== 'read'}">큰 글씨</button><button data-act="tab-read" aria-pressed="${S.tab === 'read'}">읽어 주기</button></div>
        <div class="reader-panel">${readerPanel(p)}</div>
        <div class="result-actions"><button class="pill big" data-act="retake">이 쪽 다시 찍기</button><button class="pill big primary" data-act="pdf">PDF 만들기</button></div>
      </div>
    </div>
  </div>`;
  const on = app.querySelector('.strip-item.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function readerPanel(p) {
  if (p.text == null) {
    return `<div class="ocr-empty"><p>이 쪽 글자를 읽어 내면 크게 보거나 소리로 들을 수 있어요.</p><button class="pill big primary" data-act="ocr">이 쪽 글자 읽어 내기</button><button class="pill" data-act="ocr-all">모든 쪽 한꺼번에</button><p class="small">처음 한 번은 글자 인식 엔진(약 10MB)을 내려받아요. 글자 읽는 일은 이 폰 안에서 해요.</p></div>`;
  }
  if (S.tab === 'read') {
    const sents = ocr.splitSentences(p.text);
    return `<div class="read-text scroll">${sents.map((s, i) => `<span data-s="${i}">${esc(s)} </span>`).join('') || '이 쪽에서 읽을 글자를 찾지 못했어요.'}</div>
      <div class="read-ctrl">${iconBtn('r-prev', I.prev, '앞 문장')}<button class="play" data-act="r-play" aria-label="읽어 주기">${reading ? I.pause : I.play}</button>${iconBtn('r-next', I.next, '다음 문장')}</div>
      <div class="chips center">${[[0.8, '느리게'], [1, '보통'], [1.25, '빠르게']].map(([v, l]) => `<button class="chip" data-act="rate" data-v="${v}" aria-pressed="${prefs.rate === v}">${l}</button>`).join('')}</div>`;
  }
  return `<div class="big-text scroll ${prefs.dark ? 'dark' : ''}" style="font-size:${prefs.fontSize}px">${p.text ? esc(p.text).replace(/\n\n/g, '<br><br>') : '이 쪽에서 글자를 찾지 못했어요. 그림만 있는 쪽일 수 있어요.'}</div>
    <div class="size-ctrl"><button class="pill" data-act="font-" aria-label="글자 작게">가 작게</button><button class="pill bigger" data-act="font+" aria-label="글자 크게">가 크게</button><button class="pill navy" data-act="theme">${prefs.dark ? '밝게' : '어둡게'}</button></div>`;
}

// ---------- 글자 읽어 내기 ----------
async function ocrPages(indices) {
  const pr = progress(indices.length > 1 ? '모든 쪽 글자 읽어 내기' : '글자 읽어 내기');
  try {
    for (let k = 0; k < indices.length; k++) {
      const p = S.pages[indices[k]];
      if (p.text != null && indices.length > 1) continue;
      pr.set(k / indices.length, `${indices[k] + 1}쪽 읽는 중 (${k + 1}/${indices.length})`);
      const text = await ocr.recognize(p.img, (st, f) => {
        const label = st.includes('load') || st.includes('download') || st.includes('initializ') ? '글자 인식 엔진 준비 중' : `${indices[k] + 1}쪽 읽는 중 (${k + 1}/${indices.length})`;
        pr.set((k + (st.includes('recogniz') ? f : 0)) / indices.length, label);
      });
      p.text = text; await db.putPage(p);
    }
    pr.close();
  } catch (e) { pr.close(); balloon({ title: '글자를 읽지 못했어요', html: `<p>${esc(e.message || e)}</p>`, actions: [{ label: '닫기', kind: 'primary' }] }); }
  renderResult();
}

// ---------- 읽어 주기 ----------
function koVoice() { const vs = speechSynthesis.getVoices(); return vs.find((v) => v.lang === 'ko-KR') || vs.find((v) => v.lang?.startsWith('ko')); }
function speakFrom(i) {
  const p = S.pages[S.cur]; const sents = ocr.splitSentences(p.text || '');
  window.speechSynthesis?.cancel();
  if (i >= sents.length) {
    if (S.cur < S.pages.length - 1) {
      S.cur++; renderResult();
      const np = S.pages[S.cur];
      if (np.text == null) { reading = null; renderResult(); toast('다음 쪽은 아직 글자를 읽어 내지 않았어요'); return; }
      return speakFrom(0);
    }
    reading = null; renderResult(); return;
  }
  reading = { i };
  app.querySelectorAll('.read-text span').forEach((s) => s.classList.toggle('now', +s.dataset.s === i));
  app.querySelector('.read-text span.now')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const pl = app.querySelector('.play'); if (pl) pl.innerHTML = I.pause;
  const u = new SpeechSynthesisUtterance(sents[i]);
  u.lang = 'ko-KR'; u.rate = prefs.rate; const v = koVoice(); if (v) u.voice = v;
  u.onend = () => { if (reading && reading.i === i) speakFrom(i + 1); };
  speechSynthesis.speak(u);
}

// ---------- 쪽(장) 하나 고치기 ----------
function pageMenu(index) {
  const P = S.project, p = S.pages[index], book = P.type === 'book';
  const b = balloon({ title: `${index + 1}${book ? '쪽' : '번째 장'}`, wide: true, html: `<div class="pm-preview"><img src="${url(p.img)}" alt=""></div>`, actions: [
    { label: book ? '휜 쪽·모서리 고치기' : '모서리 고치기', onClick: () => { if (book) bookFixer(p.shotId, 'result'); else cornerEditor(p); } },
    { label: book ? '책 전체 뒤집기' : '돌리기', onClick: async () => { if (book) await rotateBook(); else await rotateShot(p); } },
    ...(!book ? [{ label: '앞으로', onClick: async () => { await movePage(index, -1); } }, { label: '뒤로', onClick: async () => { await movePage(index, 1); } }] : []),
    { label: '지우기', kind: 'danger', onClick: async () => {
      if (await ask('이 장을 지울까요?', '<p>지우면 되돌릴 수 없어요.</p>', '지우기', 'danger')) { await db.deletePage(p); toast('지웠어요'); await go(S.screen, { cur: Math.max(0, index - 1) }); }
    } }
  ] });
  return b;
}
async function movePage(i, d) {
  const j = i + d; const pages = S.pages;
  if (j < 0 || j >= pages.length) return;
  const a = pages[i], b = pages[j]; [a.order, b.order] = [b.order, a.order];
  await db.putPage(a); await db.putPage(b);
  await go(S.screen);
}
async function rotateShot(p) {
  const shot = await db.getShot(p.shotId);
  shot.rotate = ((shot.rotate || 0) + 1) % 4;
  const pr = progress('돌리는 중');
  try { await db.importProject(S.project, [shot], []); await reprocessShot(S.project, shot); } finally { pr.close(); }
  await go(S.screen);
}
async function rotateBook() {
  // 책이 거꾸로 나왔을 때: 모든 장을 뒤집고(위아래·좌우 쪽 순서) 다음 장도 그렇게
  const P = S.project;
  S.project = await db.touchProject(P.id, { flip: !P.flip });
  const shots = await db.getAllShots(P.id);
  const pr = progress('책 전체 돌리는 중');
  try {
    for (let k = 0; k < shots.length; k++) {
      pr.set(k / shots.length, `${k + 1} / ${shots.length}장`);
      const sh = shots[k];
      if (!isBook(sh.curve)) { const lb = legacyBook(sh); sh.curve = lb.curve; sh.quad = bookQuad(lb.curve); sh.flip = lb.flip; }
      sh.flip = !sh.flip;
      await db.importProject(S.project, [sh], []); await reprocessShot(S.project, sh);
    }
  } finally { pr.close(); }
  toast('뒤집었어요. 다음에 찍는 쪽도 이 방향이에요', 2600);
  await go(S.screen);
}
async function cornerEditor(p) {
  const shot = await db.getShot(p.shotId);
  const src = url(shot.blob);
  let q = (shot.quad || [[0, 0], [1, 0], [1, 1], [0, 1]]).map((v) => v.slice());
  const ov = document.createElement('div'); ov.className = 'corner-editor';
  ov.innerHTML = `<div class="ce-stage"><img src="${src}" alt=""><svg class="ce-lines"><polygon/></svg>${[0, 1, 2, 3].map((i) => `<div class="ce-handle" data-h="${i}" role="slider" aria-label="모서리 ${i + 1}" tabindex="0"></div>`).join('')}</div>
    <div class="ce-bar"><span>동그라미를 끌어 종이 네 모서리에 맞추세요</span><div class="ce-btns"><button class="pill" data-ce="full">전체</button><button class="pill" data-ce="cancel">취소</button><button class="pill primary" data-ce="ok">적용</button></div></div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  const img = ov.querySelector('img'), stage = ov.querySelector('.ce-stage');
  const box = () => { const r = img.getBoundingClientRect(), sr = stage.getBoundingClientRect(); return { x: r.left - sr.left, y: r.top - sr.top, w: r.width, h: r.height }; };
  const place = () => {
    const b = box();
    ov.querySelectorAll('.ce-handle').forEach((h, i) => { h.style.left = b.x + q[i][0] * b.w + 'px'; h.style.top = b.y + q[i][1] * b.h + 'px'; });
    ov.querySelector('polygon').setAttribute('points', q.map(([x, y]) => `${b.x + x * b.w},${b.y + y * b.h}`).join(' '));
  };
  img.onload = place; window.addEventListener('resize', place);
  let drag = -1;
  stage.addEventListener('pointerdown', (e) => { const h = e.target.closest('.ce-handle'); if (!h) return; drag = +h.dataset.h; h.setPointerCapture(e.pointerId); e.preventDefault(); });
  stage.addEventListener('pointermove', (e) => {
    if (drag < 0) return; const b = box(), sr = stage.getBoundingClientRect();
    q[drag] = [Math.min(1, Math.max(0, (e.clientX - sr.left - b.x) / b.w)), Math.min(1, Math.max(0, (e.clientY - sr.top - b.y) / b.h))];
    place();
  });
  stage.addEventListener('pointerup', () => { drag = -1; });
  const close = () => { window.removeEventListener('resize', place); ov.classList.remove('show'); setTimeout(() => ov.remove(), 240); };
  ov.querySelector('.ce-bar').addEventListener('click', async (e) => {
    const a = e.target.closest('[data-ce]')?.dataset.ce; if (!a) return;
    if (a === 'full') { q = [[0, 0], [1, 0], [1, 1], [0, 1]]; place(); return; }
    if (a === 'cancel') return close();
    close();
    const pr = progress('다시 정리하는 중');
    try { shot.quad = q; await db.importProject(S.project, [shot], []); await reprocessShot(S.project, shot); }
    catch (err) { toast('다시 정리하지 못했어요: ' + err.message); }
    finally { pr.close(); }
    await go(S.screen);
  });
}

// ---------- 내보내기 ----------
async function shareOrDownload(files) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  for (const f of files) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    await new Promise((r) => setTimeout(r, 350));
  }
  return true;
}
const safeName = (s) => (s || '스캔').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
async function exportJpg() {
  const pages = S.pages, name = safeName(S.project.title);
  const files = pages.map((p, i) => new File([p.img], `${name}_${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
  await shareOrDownload(files);
}
async function exportPdf() {
  const pages = S.pages, name = safeName(S.project.title);
  const pr = progress('PDF 만드는 중');
  try {
    const items = [];
    for (let i = 0; i < pages.length; i++) {
      pr.set(i / pages.length, `${i + 1} / ${pages.length}쪽 넣는 중`);
      items.push({ jpeg: new Uint8Array(await pages[i].img.arrayBuffer()), w: pages[i].w, h: pages[i].h });
    }
    const pdf = makePdf(items, { title: S.project.title });
    pr.close();
    const file = new File([pdf], `${name}.pdf`, { type: 'application/pdf' });
    balloon({ title: 'PDF가 준비됐어요', html: `<p>${pages.length}쪽, ${(pdf.length / 1048576).toFixed(1)}MB예요. 아래 버튼을 누르면 파일 앱이나 책 앱에 저장할 수 있어요.</p>`, actions: [
      { label: '닫기' }, { label: '저장·보내기', kind: 'primary', onClick: () => { shareOrDownload([file]); } }
    ] });
  } catch (e) { pr.close(); toast('PDF를 만들지 못했어요: ' + e.message); }
}

// ---------- 백업 ----------
async function backupExport() {
  const projects = await db.listProjects();
  if (!projects.length) return toast('아직 백업할 게 없어요');
  const pr = progress('백업 파일 만드는 중');
  try {
    const entries = [], man = { app: 'book-scanner', version: VERSION, at: Date.now(), projects: [], shots: [], pages: [] };
    for (let k = 0; k < projects.length; k++) {
      const p = projects[k]; man.projects.push(p);
      pr.set(k / projects.length, `${esc(p.title)} 담는 중`);
      for (const s of await db.getAllShots(p.id)) {
        const f = `shots/${s.id}.jpg`; entries.push({ name: f, data: new Uint8Array(await s.blob.arrayBuffer()) });
        const { blob, ...rest } = s; man.shots.push({ ...rest, file: f });
      }
      for (const pg of await db.listPages(p.id)) {
        const f = `pages/${pg.id}.jpg`, t = `thumbs/${pg.id}.jpg`;
        entries.push({ name: f, data: new Uint8Array(await pg.img.arrayBuffer()) }, { name: t, data: new Uint8Array(await pg.thumb.arrayBuffer()) });
        const { img, thumb, ...rest } = pg; man.pages.push({ ...rest, file: f, thumbFile: t });
      }
    }
    entries.unshift({ name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(man)) });
    const d = new Date(); const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const file = new File(zipParts(entries), `한장한장백업_${stamp}.zip`, { type: 'application/zip' });
    pr.close();
    balloon({ title: '백업 파일이 준비됐어요', html: `<p>${projects.length}개, ${(file.size / 1048576).toFixed(1)}MB예요. 파일 앱의 iCloud Drive에 저장해 두면 폰을 바꿔도 불러올 수 있어요.</p>`, actions: [
      { label: '닫기' }, { label: '저장하기', kind: 'primary', onClick: async () => { if (await shareOrDownload([file])) { localStorage.setItem('bs-last-backup', Date.now()); if (S.screen === 'home') renderHome(); } } }
    ] });
  } catch (e) { pr.close(); toast('백업을 만들지 못했어요: ' + e.message); }
}
function backupImport() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.zip,application/zip';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const pr = progress('백업 불러오는 중');
    try {
      const files = unzip(new Uint8Array(await f.arrayBuffer()));
      const byName = new Map(files.map((e) => [e.name, e.data]));
      const man = JSON.parse(new TextDecoder().decode(byName.get('manifest.json')));
      if (man.app !== 'book-scanner') throw new Error('이 앱의 백업 파일이 아니에요');
      const blob = (n) => new Blob([byName.get(n)], { type: 'image/jpeg' });
      for (let k = 0; k < man.projects.length; k++) {
        const p = man.projects[k]; pr.set(k / man.projects.length, `${esc(p.title)} 불러오는 중`);
        const shots = man.shots.filter((s) => s.projectId === p.id).map(({ file, ...s }) => ({ ...s, blob: blob(file) }));
        const pages = man.pages.filter((s) => s.projectId === p.id).map(({ file, thumbFile, ...s }) => ({ ...s, img: blob(file), thumb: blob(thumbFile) }));
        await db.importProject(p, shots, pages);
      }
      pr.close(); toast(`${man.projects.length}개를 불러왔어요`); go('home');
    } catch (e) { pr.close(); balloon({ title: '불러오지 못했어요', html: `<p>${esc(e.message)}</p>`, actions: [{ label: '닫기', kind: 'primary' }] }); }
  };
  inp.click();
}

// ---------- 설정·업데이트 ----------
document.addEventListener('click', (e) => {
  const c = e.target.closest('.balloon [data-set]'); if (!c) return;
  prefs[c.dataset.set] = c.dataset.v; savePrefs();
  c.parentElement.querySelectorAll('[data-set]').forEach((x) => x.setAttribute('aria-pressed', x === c));
  if (c.dataset.set === 'theme') { applyTheme(); if (S.screen !== 'capture') go(S.screen); }
  if (c.dataset.set === 'hand') { const sc = document.querySelector('.screen.capture'); if (sc) { sc.classList.toggle('hand-L', c.dataset.v === 'L'); sc.classList.toggle('hand-R', c.dataset.v !== 'L'); S._redrawRegion?.(); } }
});
async function settings() {
  const info = await db.storageInfo();
  const mb = (v) => v == null ? '알 수 없음' : v > 1073741824 ? (v / 1073741824).toFixed(1) + 'GB' : (v / 1048576).toFixed(0) + 'MB';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  balloon({ title: '설정', html: `
    <div class="set-row"><b>쓰는 공간</b><span>${mb(info.usage)} / 쓸 수 있는 공간 ${mb(info.quota)}</span></div>
    <div class="set-row"><b>오래 보관</b><span>${info.persisted ? '켜져 있어요. 사파리가 마음대로 지우지 않아요.' : standalone ? '아직 허락받지 못했어요. 가끔 백업해 두세요.' : '홈 화면에 추가해서 열면 더 안전하게 보관돼요. (공유 버튼 › 홈 화면에 추가)'}</span></div>
    <div class="set-row"><b>화면</b><div class="chips">${[['auto', '기기 따라'], ['light', '밝게'], ['dark', '어둡게']].map(([v, l]) => `<button class="chip" data-set="theme" data-v="${v}" aria-pressed="${prefs.theme === v}">${l}</button>`).join('')}</div></div>
    <div class="set-row"><b>찍는 손</b><span>찍기·맞추기 버튼을 찍는 손 엄지 쪽에 모아요</span><div class="chips">${[['R', '오른손'], ['L', '왼손']].map(([v, l]) => `<button class="chip" data-set="hand" data-v="${v}" aria-pressed="${(prefs.hand || 'R') === v}">${l}</button>`).join('')}</div></div>
    <div class="set-row"><b>자동 찍기 민감도</b><span>손이 멈춘 걸 얼마나 빨리 알아챌지 골라요</span><div class="chips">${[['low', '느긋하게'], ['mid', '보통'], ['high', '빠르게']].map(([v, l]) => `<button class="chip" data-set="sens" data-v="${v}" aria-pressed="${prefs.sens === v}">${l}</button>`).join('')}</div></div>
    <div class="set-row"><b>버전</b><span>${VERSION}</span></div>`, actions: [
    { label: '백업 불러오기', onClick: () => { backupImport(); } },
    { label: '백업 내보내기', kind: 'primary', onClick: () => { backupExport(); } }
  ] });
}
function updateBalloon() {
  if (!S.updateReady) return balloon({ title: '최신 버전이에요', html: `<p>지금 ${VERSION}을 쓰고 있어요.</p>`, actions: [{ label: '확인', kind: 'primary' }] });
  balloon({ title: '새 버전이 있어요', html: '<p>업데이트하면 잠깐 다시 열려요. 찍어 둔 건 그대로 남아요.</p>', actions: [
    { label: '나중에' }, { label: '업데이트', kind: 'primary', onClick: () => { S.updateReady.postMessage('skip-waiting'); } }
  ] });
}

// ---------- 새로 시작 ----------
async function newProject(type) {
  const now = Date.now();
  let title = type === 'book' ? `책 ${fmtDate(now)}` : `문서 ${fmtDate(now)}`;
  if (type === 'book') { const t = await prompt('책 제목을 적어 주세요', title, '찍기 시작'); if (t == null) return; title = t; }
  const p = { id: db.uid(), type, title, createdAt: now, updatedAt: now, count: 0, enhance: 'bw', auto: true, split: true };
  await db.putProject(p);
  db.askPersist();
  go('capture', { pid: p.id, retakeShotId: null, firstShotDone: false });
}

// ---------- 누르기 처리 ----------
app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const a = el.dataset.act, id = el.dataset.id, i = el.dataset.i != null ? +el.dataset.i : null;
  switch (a) {
    case 'settings': return settings();
    case 'theme': { prefs.theme = applyThemeDarkNow() ? 'light' : 'dark'; savePrefs(); applyTheme(); return go(S.screen); }
    case 'update': return updateBalloon();
    case 'backup': return backupExport();
    case 'new-scan': return newProject('scan');
    case 'new-book': return newProject('book');
    case 'resume': return go('capture', { pid: id, retakeShotId: null, firstShotDone: true });
    case 'open': { const p = await db.getProject(id); return go(p.type === 'book' ? 'result' : 'export', { pid: id, cur: 0, tab: 'big' }); }
    case 'proj-menu': {
      const p = await db.getProject(id);
      return balloon({ title: p.title, actions: [
        { label: '지우기', kind: 'danger', onClick: async () => { if (await ask(`"${p.title}"을 지울까요?`, '<p>찍은 사진이 모두 지워지고 되돌릴 수 없어요.</p>', '지우기', 'danger')) { await db.deleteProject(id); toast('지웠어요'); renderHome(); } } },
        { label: '이름 바꾸기', kind: 'primary', onClick: async () => { const t = await prompt('새 이름', p.title); if (t) { await db.touchProject(id, { title: t }); renderHome(); } } }
      ] });
    }
    case 'home': return go('home', { pid: null });
    case 'rename': { const t = await prompt('새 이름', S.project.title); if (t) { await db.touchProject(S.pid, { title: t }); go(S.screen); } return; }
    case 'cap-back': if (!S.retakeShotId && S.pages.length) toast('찍은 건 저장돼 있어요. 언제든 이어서 찍을 수 있어요', 2600);
      return go(S.retakeShotId ? (S.project.type === 'book' ? 'result' : 'export') : 'home', { retakeShotId: null });
    case 'cap-result': return go('result', { cur: S.pages.length - 1 });
    case 'cap-fix': { const lp = S.pages[S.pages.length - 1]; if (lp) bookFixer(lp.shotId, 'capture'); return; }
    case 't-lock': {
      let on;
      if (S.project.type === 'book') { S.project = await db.touchProject(S.pid, { lock: S.project.lock === false }); on = S.project.lock !== false; }
      else { S.scanLock = !S.scanLock; on = S.scanLock; }
      el.setAttribute('aria-pressed', on); el.textContent = on ? '영역 고정' : '영역 따라가기';
      toast(on ? '초록 영역이 그 자리에 있어요' : '책이 조금 움직이면 영역이 따라가요');
      return;
    }
    case 'cap-done': return go('export');
    case 'shoot': return S._shoot && S._shoot();
    case 'fit': return S._fit && S._fit();
    case 't-auto': case 't-split': {
      const key = a === 't-auto' ? 'auto' : 'split';
      S.project = await db.touchProject(S.pid, { [key]: S.project[key] === false });
      const on = S.project[key] !== false;
      el.setAttribute('aria-pressed', on); el.textContent = `${key === 'auto' ? '자동 찍기' : '두 쪽 나누기'} ${on ? '켬' : '끔'}`;
      return;
    }
    case 'one': case 'multi': {
      prefs.multi = a === 'multi'; savePrefs();
      app.querySelectorAll('.seg [data-act]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.act === a));
      app.querySelector('.tray')?.classList.toggle('hidden', !prefs.multi);
      return;
    }
    case 'more-shots': return go('capture');
    case 'continue': return go('capture', { firstShotDone: true });
    case 'sheet': return pageMenu(i);
    case 'page-menu': return pageMenu(S.cur);
    case 'enh': {
      const v = el.dataset.v; if ((S.project.enhance || 'bw') === v) return;
      S.project = await db.touchProject(S.pid, { enhance: v });
      const shots = await db.getAllShots(S.pid);
      const pr = progress('보정 바꾸는 중');
      try { for (let k = 0; k < shots.length; k++) { pr.set(k / shots.length, `${k + 1} / ${shots.length}장`); await reprocessShot(S.project, shots[k]); } } finally { pr.close(); }
      return go(S.screen);
    }
    case 'jpg': return exportJpg();
    case 'pdf': return exportPdf();
    case 'goto': reading = null; window.speechSynthesis?.cancel(); S.cur = i; return renderResult();
    case 'prev-page': reading = null; window.speechSynthesis?.cancel(); S.cur--; return renderResult();
    case 'next-page': reading = null; window.speechSynthesis?.cancel(); S.cur++; return renderResult();
    case 'tab-big': case 'tab-read': reading = null; window.speechSynthesis?.cancel(); S.tab = a === 'tab-read' ? 'read' : 'big'; return renderResult();
    case 'ocr': return ocrPages([S.cur]);
    case 'ocr-all': return ocrPages(S.pages.map((_, k) => k));
    case 'font-': prefs.fontSize = Math.max(18, prefs.fontSize - 3); savePrefs(); return renderResult();
    case 'font+': prefs.fontSize = Math.min(48, prefs.fontSize + 3); savePrefs(); return renderResult();
    case 'theme': prefs.dark = !prefs.dark; savePrefs(); return renderResult();
    case 'rate': prefs.rate = +el.dataset.v; savePrefs(); if (reading) speakFrom(reading.i); return renderResult();
    case 'r-play': if (reading) { reading = null; window.speechSynthesis?.cancel(); el.innerHTML = I.play; app.querySelectorAll('.read-text span.now').forEach((s) => s.classList.remove('now')); } else speakFrom(0); return;
    case 'r-prev': return speakFrom(Math.max(0, (reading?.i ?? 1) - 1));
    case 'r-next': return speakFrom((reading?.i ?? -1) + 1);
    case 'retake': return go('capture', { retakeShotId: S.pages[S.cur].shotId });
  }
});

// ---------- 시작 ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const mark = (w) => { S.updateReady = w; document.querySelectorAll('[data-act="update"]').forEach((b) => b.dataset.dot = '1'); };
    if (reg.waiting && navigator.serviceWorker.controller) mark(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) mark(w); }); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && S.screen === 'capture') go('home', {}); });
go('home');
