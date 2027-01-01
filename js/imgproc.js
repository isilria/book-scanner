// 그림 처리 (DOM 없이 돌아가는 순수 함수들). {data, w, h} 형태를 씀.
// data: RGBA는 Uint8ClampedArray(w*h*4), 회색은 Uint8Array(w*h)

export function toGray(rgba, w, h) {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return g;
}

export function boxBlur(g, w, h, r = 1) {
  const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += g[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / n;
      const a = Math.min(w - 1, x + r + 1), b = Math.max(0, x - r);
      s += g[y * w + a] - g[y * w + b];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      const a = Math.min(h - 1, y + r + 1), b = Math.max(0, y - r);
      s += tmp[a * w + x] - tmp[b * w + x];
    }
  }
  return out;
}

export function otsu(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const total = g.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = t; }
  }
  return th;
}

// 종이(밝은 덩어리)의 네 모서리 찾기. 결과는 0~1 비율 좌표 [TL, TR, BR, BL] 또는 null
export function detectQuad(g0, w, h) {
  const g = boxBlur(g0, w, h, 2);
  const th = otsu(g);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < g.length; i++) mask[i] = g[i] > th ? 1 : 0;
  // 가장 큰 밝은 덩어리
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let bestId = 0, bestArea = 0, id = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || label[i]) continue;
    id++; let sp = 0, area = 0;
    stack[sp++] = i; label[i] = id;
    while (sp) {
      const p = stack[--sp]; area++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && mask[p - 1] && !label[p - 1]) { label[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !label[p + 1]) { label[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !label[p - w]) { label[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !label[p + w]) { label[p + w] = id; stack[sp++] = p + w; }
    }
    if (area > bestArea) { bestArea = area; bestId = id; }
  }
  const frac = bestArea / (w * h);
  if (!bestId || frac < 0.12 || frac > 0.97) return null;
  let tl = [0, 0, Infinity], br = [0, 0, -Infinity], tr = [0, 0, -Infinity], bl = [0, 0, Infinity];
  let edgeTouch = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (label[y * w + x] !== bestId) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edgeTouch++;
    const s = x + y, d = x - y;
    if (s < tl[2]) tl = [x, y, s];
    if (s > br[2]) br = [x, y, s];
    if (d > tr[2]) tr = [x, y, d];
    if (d < bl[2]) bl = [x, y, d];
  }
  // 종이가 화면 테두리에 많이 닿아 있으면 믿기 어려움
  if (edgeTouch > (w + h) * 0.9) return null;
  const q = [tl, tr, br, bl].map(([x, y]) => [x / (w - 1), y / (h - 1)]);
  if (quadArea(q) < 0.1) return null;
  return q;
}

export function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

// 네 점 → 네 점 투영 변환 행렬(3x3, h33=1)
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // 가우스 소거
  for (let c = 0; c < 8; c++) {
    let piv = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const hh = b.map((v, i) => v / A[i][i]);
  return [hh[0], hh[1], hh[2], hh[3], hh[4], hh[5], hh[6], hh[7], 1];
}

function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

// 모서리(픽셀 좌표) 크기로 결과 크기 정하기
export function outputSize(quadPx, maxSide) {
  const wTop = dist(quadPx[0], quadPx[1]), wBot = dist(quadPx[3], quadPx[2]);
  const hL = dist(quadPx[0], quadPx[3]), hR = dist(quadPx[1], quadPx[2]);
  let ow = Math.max(wTop, wBot), oh = Math.max(hL, hR);
  const s = Math.min(1, maxSide / Math.max(ow, oh));
  return [Math.max(8, Math.round(ow * s)), Math.max(8, Math.round(oh * s))];
}

// 기울어진 종이를 반듯하게 펴기 (양선형 보간)
export function warpQuad(src, quadPx, ow, oh) {
  const { data, w, h } = src;
  const H = homography([[0, 0], [ow - 1, 0], [ow - 1, oh - 1], [0, oh - 1]], quadPx);
  const out = new Uint8ClampedArray(ow * oh * 4);
  let o = 0;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++, o += 4) {
      const d = H[6] * x + H[7] * y + 1;
      let sx = (H[0] * x + H[1] * y + H[2]) / d;
      let sy = (H[3] * x + H[4] * y + H[5]) / d;
      if (sx < 0) sx = 0; else if (sx > w - 1.001) sx = w - 1.001;
      if (sy < 0) sy = 0; else if (sy > h - 1.001) sy = h - 1.001;
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * fx;
        const bot = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * fx;
        out[o + c] = top + (bot - top) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, w: ow, h: oh };
}

// 종이 밝기 고르게 + 글씨 진하게. mode: 'bw'(흑백 문서) | 'color'(컬러 그대로)
export function enhance(img, mode = 'bw') {
  const { data, w, h } = img;
  const L = toGray(data, w, h);
  // 바탕(종이) 밝기 지도: 칸마다 밝은 쪽 값을 잡고 부드럽게
  const cell = Math.max(8, Math.round(Math.max(w, h) / 40));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const grid = new Uint8Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    hist.fill(0); let n = 0;
    const x1 = Math.min(w, (gx + 1) * cell), y1 = Math.min(h, (gy + 1) * cell);
    for (let y = gy * cell; y < y1; y += 2) for (let x = gx * cell; x < x1; x += 2) { hist[L[y * w + x]]++; n++; }
    // 상위 10% 밝기 = 종이색
    let acc = 0, v = 255;
    for (; v > 0; v--) { acc += hist[v]; if (acc >= n * 0.1) break; }
    grid[gy * gw + gx] = Math.max(v, 40);
  }
  // 칸 지도 한 번 더 키워서(글씨만 있는 칸 보정) 흐리게
  const grown = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) m = Math.max(m, grid[yy * gw + xx]);
    }
    grown[y * gw + x] = m;
  }
  const bgGrid = boxBlur(grown, gw, gh, 1);
  const out = new Uint8ClampedArray(w * h * 4);
  // 검은 점 정하기
  const lut = new Uint8Array(256);
  const blackPoint = 35, gamma = mode === 'bw' ? 1.5 : 1.2;
  for (let v = 0; v < 256; v++) {
    let t = (v - blackPoint) / (250 - blackPoint);
    t = Math.min(1, Math.max(0, t));
    lut[v] = Math.round(Math.pow(t, gamma) * 255);
  }
  for (let y = 0; y < h; y++) {
    const gyf = Math.min(gh - 1.001, Math.max(0, y / cell - 0.5));
    const gy0 = gyf | 0, fy = gyf - gy0;
    for (let x = 0; x < w; x++) {
      const gxf = Math.min(gw - 1.001, Math.max(0, x / cell - 0.5));
      const gx0 = gxf | 0, fx = gxf - gx0;
      const a = bgGrid[gy0 * gw + gx0], b = bgGrid[gy0 * gw + gx0 + 1] ?? a;
      const c = bgGrid[(gy0 + 1) * gw + gx0] ?? a, d = bgGrid[(gy0 + 1) * gw + gx0 + 1] ?? a;
      const bg = (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
      const i = y * w + x, o = i * 4;
      const k = 255 / Math.max(bg, 1);
      if (mode === 'bw') {
        const v = lut[Math.min(255, L[i] * k) | 0];
        out[o] = out[o + 1] = out[o + 2] = v;
      } else {
        for (let ch = 0; ch < 3; ch++) out[o + ch] = lut[Math.min(255, data[o + ch] * k) | 0];
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, w, h };
}

// 펼친 두 쪽 사이(가운데 접힌 그늘) 찾기 → 나눌 x 위치
export function findGutter(img) {
  const { data, w, h } = img;
  const x0 = Math.floor(w * 0.38), x1 = Math.ceil(w * 0.62);
  const col = new Float64Array(x1 - x0);
  const ys = Math.floor(h * 0.1), ye = Math.ceil(h * 0.9), step = Math.max(1, Math.floor(h / 300));
  for (let x = x0; x < x1; x++) {
    let s = 0, n = 0;
    for (let y = ys; y < ye; y += step) { const o = (y * w + x) * 4; s += data[o] + data[o + 1] + data[o + 2]; n++; }
    col[x - x0] = s / n;
  }
  const r = Math.max(2, Math.round(w * 0.005));
  let best = Infinity, bx = Math.round(w / 2), mean = 0;
  for (let i = 0; i < col.length; i++) mean += col[i];
  mean /= col.length;
  for (let i = r; i < col.length - r; i++) {
    let s = 0; for (let k = -r; k <= r; k++) s += col[i + k];
    if (s < best) { best = s; bx = x0 + i; }
  }
  // 그늘이 뚜렷하지 않으면 가운데
  if (best / (2 * r + 1) > mean * 0.97) return Math.round(w / 2);
  return bx;
}

export function crop(img, x, y, cw, ch) {
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let r = 0; r < ch; r++) {
    const s = ((y + r) * img.w + x) * 4;
    out.set(img.data.subarray(s, s + cw * 4), r * cw * 4);
  }
  return { data: out, w: cw, h: ch };
}

export function rotate90(img, clockwise = true) {
  const { data, w, h } = img;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = clockwise ? h - 1 - y : y, ny = clockwise ? x : w - 1 - x;
    const s = (y * w + x) * 4, d = (ny * h + nx) * 4;
    out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = 255;
  }
  return { data: out, w: h, h: w };
}

// 움직임 정도 (작은 회색 그림 두 장의 평균 차이)
export function frameDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 255;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

// ---------- 0.2: 색까지 보는 종이 찾기 ----------
// 바깥 테두리 띠의 색을 '바탕'으로 보고, 그보다 밝고 색이 다른 큰 덩어리를 종이로 봄.
// 덩어리의 볼록 껍질에서 가장 넓은 사각형을 고르고, 모양이 사각형답지 않으면 null.
export function detectPaper(rgba, w, h) {
  const n = w * h;
  const L = new Uint8Array(n), A = new Int16Array(n), B = new Int16Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
    L[i] = (r * 77 + g * 150 + b * 29) >> 8;
    A[i] = r - g; B[i] = ((r + g) >> 1) - b;
  }
  const Lb = boxBlur(L, w, h, 1);
  // 테두리 띠(6%)의 중앙값 = 바탕색
  const ring = Math.max(2, Math.round(Math.min(w, h) * 0.06));
  const sL = [], sA = [], sB = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
    const i = y * w + x; sL.push(Lb[i]); sA.push(A[i]); sB.push(B[i]);
  }
  const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const bgL = med(sL), bgA = med(sA), bgB = med(sB);
  const th = otsu(Lb);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const dist = Math.abs(Lb[i] - bgL) + 1.6 * Math.abs(A[i] - bgA) + 1.6 * Math.abs(B[i] - bgB);
    const bright = Lb[i] >= Math.min(th, bgL + 12) || Lb[i] > bgL + 18;
    if (bright && dist > 22 && Lb[i] > 70) mask[i] = 1;
  }
  return quadFromMask(mask, w, h);
}
export function quadFromMask(mask, w, h) {
  const n = w * h;
  const k = Math.max(1, Math.round(Math.min(w, h) / 120));
  let m = dilate(mask, w, h, k + 1); m = erode(m, w, h, k + 1);
  m = erode(m, w, h, k + 1); m = dilate(m, w, h, k + 1);
  const comp = largestComponent(m, w, h);
  if (!comp || comp.area < n * 0.12) return null;
  const pts = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (comp.label[y * w + x]) { if (a < 0) a = x; b = x; }
    if (a >= 0) { pts.push([a, y]); if (b !== a) pts.push([b, y]); }
  }
  let hull = convexHull(pts);
  if (hull.length < 4) return null;
  if (hull.length > 36) { const step = hull.length / 36; hull = Array.from({ length: 36 }, (_, i) => hull[Math.floor(i * step)]); }
  const hullA = polyArea(hull);
  let best = null, bestA = 0;
  const H = hull.length;
  for (let a = 0; a < H; a++) for (let b = a + 1; b < H; b++) for (let c = b + 1; c < H; c++) for (let d = c + 1; d < H; d++) {
    const q = [hull[a], hull[b], hull[c], hull[d]];
    const ar = polyArea(q);
    if (ar > bestA) { bestA = ar; best = q; }
  }
  if (!best) return null;
  const frac = bestA / n;
  if (frac < 0.15 || frac > 0.985) return null;
  if (bestA / hullA < 0.85) return null;
  if (comp.area / bestA < 0.72) return null;
  const q = orderQuad(best);
  for (let i = 0; i < 4; i++) { const ang = angleAt(q[(i + 3) % 4], q[i], q[(i + 1) % 4]); if (ang < 60 || ang > 120) return null; }
  return q.map(([x, y]) => [x / (w - 1), y / (h - 1)]);
}
function dilate(m, w, h, r) { return morph(m, w, h, r, 1); }
function erode(m, w, h, r) { return morph(m, w, h, r, 0); }
function morph(m, w, h, r, isDilate) {
  // 가로 → 세로 두 번에 나눠 사각 창으로
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let cnt = 0; const row = y * w;
    for (let x = -r; x <= r; x++) if (x >= 0 && x < w && m[row + x]) cnt++;
    for (let x = 0; x < w; x++) {
      const win = Math.min(w - 1, x + r) - Math.max(0, x - r) + 1;
      t[row + x] = isDilate ? (cnt > 0 ? 1 : 0) : (cnt === win ? 1 : 0);
      const add = x + r + 1, rem = x - r;
      if (add < w && m[row + add]) cnt++;
      if (rem >= 0 && m[row + rem]) cnt--;
    }
  }
  for (let x = 0; x < w; x++) {
    let cnt = 0;
    for (let y = -r; y <= r; y++) if (y >= 0 && y < h && t[y * w + x]) cnt++;
    for (let y = 0; y < h; y++) {
      const win = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1;
      o[y * w + x] = isDilate ? (cnt > 0 ? 1 : 0) : (cnt === win ? 1 : 0);
      const add = y + r + 1, rem = y - r;
      if (add < h && t[add * w + x]) cnt++;
      if (rem >= 0 && t[rem * w + x]) cnt--;
    }
  }
  return o;
}
function largestComponent(m, w, h) {
  const label = new Int32Array(w * h), stack = new Int32Array(w * h);
  let id = 0, best = 0, bestArea = 0;
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || label[i]) continue;
    id++; let sp = 0, area = 0; stack[sp++] = i; label[i] = id;
    while (sp) {
      const p = stack[--sp]; area++;
      const x = p % w;
      if (x > 0 && m[p - 1] && !label[p - 1]) { label[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && m[p + 1] && !label[p + 1]) { label[p + 1] = id; stack[sp++] = p + 1; }
      if (p >= w && m[p - w] && !label[p - w]) { label[p - w] = id; stack[sp++] = p - w; }
      if (p < m.length - w && m[p + w] && !label[p + w]) { label[p + w] = id; stack[sp++] = p + w; }
    }
    if (area > bestArea) { bestArea = area; best = id; }
  }
  if (!best) return null;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if (label[i] === best) out[i] = 1;
  return { label: out, area: bestArea };
}
function convexHull(p) {
  p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  up.pop(); lo.pop();
  return lo.concat(up);
}
function polyArea(q) { let a = 0; for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; }
function orderQuad(q) {
  // [왼위, 오른위, 오른아래, 왼아래]
  const s = q.map(([x, y]) => x + y), d = q.map(([x, y]) => x - y);
  const tl = q[s.indexOf(Math.min(...s))], br = q[s.indexOf(Math.max(...s))];
  const tr = q[d.indexOf(Math.max(...d))], bl = q[d.indexOf(Math.min(...d))];
  const set = new Set([tl, tr, br, bl]);
  if (set.size === 4) return [tl, tr, br, bl];
  // 45도 가까이 돌아간 경우: 가운데 기준 각도로 정렬
  const cx = q.reduce((a, p) => a + p[0], 0) / 4, cy = q.reduce((a, p) => a + p[1], 0) / 4;
  const sorted = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0, m = Infinity; sorted.forEach((p, i) => { if (p[0] + p[1] < m) { m = p[0] + p[1]; k = i; } });
  return [0, 1, 2, 3].map((i) => sorted[(k + i) % 4]);
}
function angleAt(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
  return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
}

// 펼친 책이 세로로 길면(책을 옆으로 놓고 찍음) 가로 접힌 곳 찾기
export function findGutterH(img) {
  const t = rotate90(img, true);
  const x = findGutter(t);
  return img.h - 1 - x; // 시계 방향으로 돌렸으니 원래 y로
}

// 손떨림에 덜 민감한 움직임 재기: 큰 칸 평균끼리 비교
export function blockMeans(gray, w, h, bw = 16, bh = 12) {
  const out = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0, c = 0;
    const x0 = Math.floor(bx * w / bw), x1 = Math.floor((bx + 1) * w / bw), y0 = Math.floor(by * h / bh), y1 = Math.floor((by + 1) * h / bh);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += gray[y * w + x]; c++; }
    out[by * bw + bx] = s / Math.max(1, c);
  }
  return out;
}

// 가장자리에 남은 책 밖 어두운 띠를 하얗게 지우기 (깔끔한 가장자리)
export function cleanEdges(img, frac = 0.045, dark = 140) {
  const { w, h, data: d } = img;
  const lum = (o) => (d[o] * 77 + d[o + 1] * 150 + d[o + 2] * 29) >> 8;
  const rowMean = (y) => { let s = 0; for (let x = 0; x < w; x += 2) s += lum((y * w + x) * 4); return s / Math.ceil(w / 2); };
  const colMean = (x) => { let s = 0; for (let y = 0; y < h; y += 2) s += lum((y * w + x) * 4); return s / Math.ceil(h / 2); };
  const walk = (n, mean, idx) => {
    const lim = Math.max(3, Math.round(n * frac)); let last = -1;
    for (let i = 0; i < lim; i++) { if (mean(idx(i)) < dark) last = i; else if (i - last > 3) break; }
    return last;
  };
  const paint = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = 255; } };
  const t = walk(h, rowMean, (i) => i), b = walk(h, rowMean, (i) => h - 1 - i);
  const l = walk(w, colMean, (i) => i), r = walk(w, colMean, (i) => w - 1 - i);
  if (t >= 0) paint(0, 0, w, t + 2);
  if (b >= 0) paint(0, h - b - 2, w, h);
  if (l >= 0) paint(0, 0, l + 2, h);
  if (r >= 0) paint(w - r - 2, 0, w, h);
  return img;
}
