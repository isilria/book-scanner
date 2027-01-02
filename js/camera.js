// 카메라 켜기·끄기, 한 장 찍기, 미리보기에서 종이 찾기·움직임 보기
import { detectPaper, blockMeans } from './imgproc.js';
import { bookFromQuad, refineBook, grayOf, FULL_QUAD } from './book.js';

let stream = null;
// 시험용 가짜 카메라(?fakecam=1): 그려 둔 책 그림을 살짝 흔들며 보여 주고, window.__turn()으로 넘기는 흉내
function fakeStream() {
  const c = document.createElement('canvas'); c.width = 960; c.height = 1280;
  const ctx = c.getContext('2d'); const img = new Image(); img.src = './test/fake-book.jpg';
  let turnUntil = 0, page = 1;
  window.__turn = () => { turnUntil = performance.now() + 900; page++; };
  const draw = () => {
    const t = performance.now();
    ctx.fillStyle = '#5a4637'; ctx.fillRect(0, 0, c.width, c.height);
    const jx = (Math.random() - 0.5) * 2, jy = (Math.random() - 0.5) * 2;
    if (img.complete && img.naturalWidth) { ctx.save(); ctx.translate(480 + jx, 640 + jy); ctx.rotate(Math.PI / 2 + 0.03); ctx.drawImage(img, -520, -360, 1040, 720); ctx.restore(); }
    ctx.fillStyle = '#333'; ctx.font = 'bold 40px sans-serif'; ctx.fillText('p' + page, 60 + jx, 1220);
    if (t < turnUntil) { const k = 1 - (turnUntil - t) / 900; ctx.fillStyle = 'rgba(230,220,200,0.95)'; ctx.beginPath(); ctx.ellipse(480, 640, 420 * Math.sin(k * Math.PI), 560, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#c9a68b'; ctx.fillRect(700 - k * 500, 300, 140, 200); }
    requestAnimationFrame(draw);
  };
  draw();
  return c.captureStream(20);
}
export async function startCamera(video) {
  stopCamera();
  if (/[?&]fakecam=1/.test(location.search)) { stream = fakeStream(); video.srcObject = stream; video.muted = true; await video.play().catch(() => {}); await new Promise((r) => { if (video.videoWidth) r(); else video.onloadedmetadata = () => r(); }); return { w: video.videoWidth, h: video.videoHeight }; }
  const tries = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } }, audio: false },
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false },
    { video: true, audio: false }
  ];
  let lastErr;
  for (const c of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) { lastErr = e; }
  }
  if (!stream) throw lastErr || new Error('카메라를 켜지 못했어요');
  video.setAttribute('playsinline', ''); video.muted = true;
  video.srcObject = stream;
  await video.play().catch(() => {});
  await new Promise((r) => { if (video.videoWidth) r(); else video.onloadedmetadata = () => r(); });
  return { w: video.videoWidth, h: video.videoHeight };
}
export function stopCamera() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
}
export const cameraOn = () => !!stream;

// 지금 화면을 큰 그림으로 (긴 변 maxSide까지)
export function grabFrame(video, maxSide = 3200) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.min(1, maxSide / Math.max(vw, vh));
  const w = Math.round(vw * s), h = Math.round(vh * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, w, h);
  return { canvas: c, ctx, w, h };
}

// 미리보기 분석기: 움직임(큰 칸 평균 비교, 손떨림에 덜 민감) + 밝기. 종이 찾기는 detect()로 따로
export function makeAnalyzer(video) {
  const m = document.createElement('canvas'); m.width = 96; m.height = 72;
  const mctx = m.getContext('2d', { willReadFrequently: true });
  let prev = null;
  function analyze() {
    const vw = video.videoWidth; if (!vw) return null;
    const portrait = video.videoHeight > vw;
    const w = portrait ? 72 : 96, h = portrait ? 96 : 72;
    if (m.width !== w) { m.width = w; m.height = h; prev = null; }
    mctx.drawImage(video, 0, 0, w, h);
    const d = mctx.getImageData(0, 0, w, h).data;
    const g = new Uint8Array(w * h); let sum = 0;
    for (let i = 0, j = 0; i < g.length; i++, j += 4) { g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8; sum += g[i]; }
    const bm = blockMeans(g, w, h, portrait ? 12 : 16, portrait ? 16 : 12);
    let motion = 255;
    if (prev) { motion = 0; for (let k = 0; k < bm.length; k++) motion += Math.abs(bm[k] - prev[k]); motion /= bm.length; }
    prev = bm;
    return { motion, bright: sum / g.length };
  }
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  analyze.detect = () => {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
    const s = 240 / Math.max(vw, vh); const w = Math.round(vw * s), h = Math.round(vh * s);
    if (c.width !== w) { c.width = w; c.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    return detectPaper(d, w, h);
  };
  // 0.3 북스캔: 책 영역 찾기. mode 'fit' = 새로 찾고 가장자리에 붙이기, 'follow' = 지금 자리 근처만
  const c2 = document.createElement('canvas');
  const ctx2 = c2.getContext('2d', { willReadFrequently: true });
  analyze.detectBook = (prev, mode = 'fit') => {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
    const s = 360 / Math.max(vw, vh); const w = Math.round(vw * s), h = Math.round(vh * s);
    if (c2.width !== w) { c2.width = w; c2.height = h; }
    ctx2.drawImage(video, 0, 0, w, h);
    const d = ctx2.getImageData(0, 0, w, h).data;
    const G = grayOf(d, w, h, 360);
    let base = prev, found = false;
    if (mode === 'fit') {
      const q = detectPaper(d, w, h);
      if (q) { base = bookFromQuad(q, w / h); found = true; }
      if (!base) base = bookFromQuad(FULL_QUAD, w / h);
    }
    if (!base) return null;
    const r = refineBook(G.g, G.w, G.h, base, mode === 'fit' ? 0.12 : 0.04);
    return { r: r.r, score: r.score, found };
  };
  return analyze;
}
