// 카메라 켜기·끄기, 한 장 찍기, 미리보기에서 종이 찾기·움직임 보기
import { detectQuad, frameDiff } from './imgproc.js';

let stream = null;
export async function startCamera(video) {
  stopCamera();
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

// 미리보기 분석기: 작은 그림으로 종이 찾기 + 움직임
export function makeAnalyzer(video) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const m = document.createElement('canvas'); m.width = 64; m.height = 48;
  const mctx = m.getContext('2d', { willReadFrequently: true });
  let prev = null;
  return function analyze() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return null;
    const s = 240 / Math.max(vw, vh);
    const w = Math.round(vw * s), h = Math.round(vh * s);
    if (c.width !== w) { c.width = w; c.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const g = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    const quad = detectQuad(g, w, h);
    mctx.drawImage(video, 0, 0, 64, 48);
    const md = mctx.getImageData(0, 0, 64, 48).data;
    const mg = new Uint8Array(64 * 48);
    for (let i = 0, j = 0; i < mg.length; i++, j += 4) mg[i] = (md[j] * 77 + md[j + 1] * 150 + md[j + 2] * 29) >> 8;
    const motion = frameDiff(prev, mg);
    prev = mg;
    return { quad, motion };
  };
}
