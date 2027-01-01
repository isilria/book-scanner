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
