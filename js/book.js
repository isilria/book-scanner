// 0.3: 펼친 책 = 긴 가장자리 곡선 두 개(A·B, 점 다섯 개씩) + 가운데 접힌 곳(A[2]–B[2]).
// A는 책의 위쪽 가장자리(결과에서 위가 되는 쪽), 점 순서는 책의 왼쪽 → 오른쪽.
// 좌표는 사진 크기에 대한 0~1 비율.
import { homography, rotate90, crop } from './imgproc.js';

export const isBook = (r) => !!(r && r.A && r.B);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const five = (a, b) => [0, 0.25, 0.5, 0.75, 1].map((t) => lerp(a, b, t));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const FULL_QUAD = [[0.08, 0.1], [0.92, 0.1], [0.92, 0.9], [0.08, 0.9]];

// 네 점(왼위·오른위·오른아래·왼아래) → 책 영역. aspect = 사진 가로/세로
export function bookFromQuad(q, aspect) {
  const d = (a, b) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
  const wide = (d(q[0], q[1]) + d(q[3], q[2])) >= (d(q[0], q[3]) + d(q[1], q[2])) * 0.95;
  // 넓으면 책등이 세로(위 가장자리 = 위쪽), 길쭉하면 책을 옆으로 놓은 것(책 위쪽 = 사진 오른쪽)
  return wide ? { A: five(q[0], q[1]), B: five(q[3], q[2]) } : { A: five(q[1], q[2]), B: five(q[0], q[3]) };
}
export function bookQuad(r) { return [r.A[0], r.A[4], r.B[4], r.B[0]]; }
export function cloneBook(r) { return { A: r.A.map((p) => p.slice()), B: r.B.map((p) => p.slice()) }; }
export function bookDiff(a, b) {
  let m = 0;
  for (const k of ['A', 'B']) for (let i = 0; i < 5; i++) m = Math.max(m, Math.abs(a[k][i][0] - b[k][i][0]), Math.abs(a[k][i][1] - b[k][i][1]));
  return m;
}
export function mixBook(a, b, t) { return { A: a.A.map((p, i) => lerp(p, b.A[i], t)), B: a.B.map((p, i) => lerp(p, b.B[i], t)) }; }

// 점 하나 옮기기: 모서리나 가운데 점을 옮기면 사이의 점도 반만큼 따라감(곡선 모양 유지)
export function moveBookPoint(r, k, i, p) {
  const o = cloneBook(r), c = o[k], d = [p[0] - c[i][0], p[1] - c[i][1]];
  c[i] = [clamp(p[0], 0, 1), clamp(p[1], 0, 1)];
  const nudge = (j) => { c[j] = [clamp(c[j][0] + d[0] / 2, 0, 1), clamp(c[j][1] + d[1] / 2, 0, 1)]; };
  if (i === 0) nudge(1); else if (i === 4) nudge(3); else if (i === 2) { nudge(1); nudge(3); }
  return o;
}

// 다섯 점을 지나는 부드러운 선(캣멀-롬) → 그리기용 점들
export function smoothCurve(pts, seg = 8) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

// ---------- 가장자리에 붙이기 ----------
function samp(g, w, h, x, y) {
  if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  const a = g[i] + (g[i + 1] - g[i]) * fx, b = g[i + w] + (g[i + w + 1] - g[i + w]) * fx;
  return a + (b - a) * fy;
}
const norm = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
// p에서 n(바깥쪽) 방향으로 ±R 안에서 "안쪽 밝고 바깥 어두운" 경계 찾기
function bestStep(g, w, h, p, n, t, R) {
  const K = Math.max(2, Math.ceil(R)), prof = [];
  for (let k = -K - 5; k <= K + 5; k++) {
    let s = 0; for (const j of [-3, 0, 3]) s += samp(g, w, h, p[0] + n[0] * k + t[0] * j, p[1] + n[1] * k + t[1] * j);
    prof.push(s / 3);
  }
  let bk = 0, bs = -1e9;
  for (let k = -K; k <= K; k++) {
    const c = k + K + 5; let inn = 0, out = 0;
    for (let j = 1; j <= 5; j++) { inn += prof[c - j]; out += prof[c + j]; }
    const s = (inn - out) / 5 - 0.15 * Math.abs(k) * (12 / Math.max(12, K));
    if (s > bs) { bs = s; bk = k; }
  }
  return { k: bk, s: bs };
}
// g: 회색 그림(w×h), r: 책 영역(0~1), rad: 찾는 거리(책 높이에 대한 비율)
export function refineBook(g, w, h, r, rad = 0.1) {
  const P = { A: r.A.map(([x, y]) => [x * (w - 1), y * (h - 1)]), B: r.B.map(([x, y]) => [x * (w - 1), y * (h - 1)]) };
  const dd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const D = (dd(P.A[0], P.B[0]) + dd(P.A[4], P.B[4])) / 2 || Math.min(w, h) / 2;
  const R = Math.max(3, D * rad), TH = 10;
  let hits = 0, tries = 0;
  for (let it = 0; it < 2; it++) {
    // 긴 가장자리(곡선) 점들
    for (const k of ['A', 'B']) {
      const o = k === 'A' ? 'B' : 'A', C = P[k];
      for (let i = 0; i < 5; i++) {
        const t = norm([C[Math.min(4, i + 1)][0] - C[Math.max(0, i - 1)][0], C[Math.min(4, i + 1)][1] - C[Math.max(0, i - 1)][1]]);
        let n = [-t[1], t[0]];
        if ((C[i][0] - P[o][i][0]) * n[0] + (C[i][1] - P[o][i][1]) * n[1] < 0) n = [-n[0], -n[1]];
        const b = bestStep(g, w, h, C[i], n, t, R); tries++;
        if (b.s > TH) { C[i] = [C[i][0] + n[0] * b.k, C[i][1] + n[1] * b.k]; hits++; }
      }
    }
    // 양옆 가장자리(모서리 점)
    for (const i of [0, 4]) {
      const t = norm([P.B[i][0] - P.A[i][0], P.B[i][1] - P.A[i][1]]);
      let n = [-t[1], t[0]];
      if ((P.A[i][0] - P.A[2][0]) * n[0] + (P.A[i][1] - P.A[2][1]) * n[1] < 0) n = [-n[0], -n[1]];
      for (const k of ['A', 'B']) {
        const b = bestStep(g, w, h, P[k][i], n, t, R); tries++;
        if (b.s > TH) { P[k][i] = [P[k][i][0] + n[0] * b.k, P[k][i][1] + n[1] * b.k]; hits++; }
      }
    }
    // 가운데 접힌 곳: 두 점을 잇는 선을 옆으로 옮겨 가며 가장 어두운 줄 찾기
    if (it === 0) {
      const u = norm([P.A[3][0] - P.A[1][0] + P.B[3][0] - P.B[1][0], P.A[3][1] - P.A[1][1] + P.B[3][1] - P.B[1][1]]);
      const half = (dd(P.A[0], P.A[2]) + dd(P.A[2], P.A[4])) / 2;
      const G = Math.max(3, Math.round(half * 0.15)), vals = [];
      for (let k = -G; k <= G; k++) {
        let s = 0;
        for (let j = 0; j < 24; j++) { const q = lerp(P.A[2], P.B[2], 0.2 + 0.6 * j / 23); s += samp(g, w, h, q[0] + u[0] * k, q[1] + u[1] * k); }
        vals.push(s / 24);
      }
      let bi = G, bv = 1e9; const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      for (let i = 2; i < vals.length - 2; i++) { const v = (vals[i - 1] + vals[i] + vals[i + 1]) / 3 + Math.abs(i - G) * 0.05; if (v < bv) { bv = v; bi = i; } }
      if (bv < mean - 6) { const k = bi - G; for (const c of ['A', 'B']) P[c][2] = [P[c][2][0] + u[0] * k, P[c][2][1] + u[1] * k]; hits++; }
      tries++;
    }
  }
  // 사이 점이 너무 멀리 가지 않게
  for (const k of ['A', 'B']) for (const [i, a, b] of [[1, 0, 2], [3, 2, 4]]) {
    const A = P[k][a], B = P[k][b], p = P[k][i], L = dd(A, B) || 1, t = norm([B[0] - A[0], B[1] - A[1]]), n = [-t[1], t[0]];
    let along = ((p[0] - A[0]) * t[0] + (p[1] - A[1]) * t[1]) / L, off = ((p[0] - A[0]) * n[0] + (p[1] - A[1]) * n[1]) / L;
    along = clamp(along, 0.3, 0.7); off = clamp(off, -0.15, 0.15);
    P[k][i] = [A[0] + t[0] * along * L + n[0] * off * L, A[1] + t[1] * along * L + n[1] * off * L];
  }
  const to = (p) => [clamp(p[0] / (w - 1), 0, 1), clamp(p[1] / (h - 1), 0, 1)];
  return { r: { A: P.A.map(to), B: P.B.map(to) }, score: tries ? hits / tries : 0 };
}

// 곡선을 촘촘히 따라가며 실제 가장자리에 붙이기(가운데 접힌 곳의 좁은 꺼짐까지) → 점 49개씩
export function traceBook(g, w, h, r, rad = 0.035) {
  const out = {};
  const D = Math.hypot((r.A[0][0] - r.B[0][0]) * (w - 1), (r.A[0][1] - r.B[0][1]) * (h - 1));
  const R = Math.max(2, D * rad);
  for (const k of ['A', 'B']) {
    const o = k === 'A' ? 'B' : 'A';
    const C = smoothCurve(r[k], 12).map(([x, y]) => [x * (w - 1), y * (h - 1)]);
    const O = smoothCurve(r[o], 12).map(([x, y]) => [x * (w - 1), y * (h - 1)]);
    const off = C.map((p, i) => {
      if (i === 0 || i === C.length - 1) return 0;
      const t = norm([C[i + 1][0] - C[i - 1][0], C[i + 1][1] - C[i - 1][1]]);
      let n = [-t[1], t[0]];
      if ((p[0] - O[i][0]) * n[0] + (p[1] - O[i][1]) * n[1] < 0) n = [-n[0], -n[1]];
      const b = bestStep(g, w, h, p, n, t, R);
      return b.s > 12 ? b.k : null;
    });
    // 못 찾은 곳은 양옆으로 메우고, 튀는 값은 가운데값으로
    for (let i = 0; i < off.length; i++) if (off[i] == null) {
      let a = i - 1; while (a >= 0 && off[a] == null) a--;
      let b = i + 1; while (b < off.length && off[b] == null) b++;
      const va = a >= 0 ? off[a] : 0, vb = b < off.length ? off[b] : 0;
      off[i] = a < 0 ? vb : b >= off.length ? va : va + (vb - va) * (i - a) / (b - a);
    }
    const med = off.map((_, i) => { const win = off.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y); return win[win.length >> 1]; });
    med[0] = 0; med[med.length - 1] = 0;
    out[k] = C.map((p, i) => {
      const t = norm([C[Math.min(C.length - 1, i + 1)][0] - C[Math.max(0, i - 1)][0], C[Math.min(C.length - 1, i + 1)][1] - C[Math.max(0, i - 1)][1]]);
      let n = [-t[1], t[0]];
      if ((p[0] - O[i][0]) * n[0] + (p[1] - O[i][1]) * n[1] < 0) n = [-n[0], -n[1]];
      return [clamp((p[0] + n[0] * med[i]) / (w - 1), 0, 1), clamp((p[1] + n[1] * med[i]) / (h - 1), 0, 1)];
    });
    // 가운데 접힌 곳 점은 사용자가 맞춘 자리 그대로(꺼짐이 시작되는 곳)
    out[k][24] = r[k][2].slice();
  }
  return out;
}

// ---------- 휜 쪽 펴기 ----------
const ap = (H, x, y) => { const d = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d]; };
function curveTable(pts, N) {
  // 펴진 좌표의 점들(x 순서) → x마다 y
  pts = pts.slice().sort((u, v) => u[0] - v[0]);
  const y = new Float64Array(N + 1); let j = 0;
  for (let i = 0; i <= N; i++) {
    const x = i / N; while (j < pts.length - 2 && pts[j + 1][0] < x) j++;
    const a = pts[j], b = pts[j + 1], f = b[0] - a[0] > 1e-9 ? clamp((x - a[0]) / (b[0] - a[0]), 0, 1) : 0;
    y[i] = a[1] + (b[1] - a[1]) * f;
  }
  return y;
}
// 한 쪽: top·bot = 그 쪽 위·아래 가장자리를 따라간 점들(픽셀, 한쪽 모서리 → 반대쪽 모서리)
function planPage(top, bot) {
  const A3 = [top[0], null, top[top.length - 1]], B3 = [bot[0], null, bot[bot.length - 1]];
  const corners = [A3[0], A3[2], B3[2], B3[0]];
  const H = homography([[0, 0], [1, 0], [1, 1], [0, 1]], corners);
  const Hi = homography(corners, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const R = (p, y0) => { const r = ap(Hi, p[0], p[1]); return [r[0], clamp(r[1], y0 - 0.35, y0 + 0.35)]; };
  const N = 240;
  const yT = curveTable(top.map((p) => R(p, 0)), N), yB = curveTable(bot.map((p) => R(p, 1)), N);
  yT[0] = 0; yT[N] = 0; yB[0] = 1; yB[N] = 1;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const Wp = (d(A3[0], A3[2]) + d(B3[0], B3[2])) / 2, Hp = (d(A3[0], B3[0]) + d(A3[2], B3[2])) / 2;
  // 가장자리가 바깥으로 불룩한 만큼 종이가 들려 있다고 보고, 들린 곳은 가로로 늘려 줌
  const L = new Float64Array(N + 1), GAIN = 1.5;
  const z = (i) => (-yT[i] + (yB[i] - 1)) / 2;
  for (let i = 1; i <= N; i++) { const dx = Wp / N, dz = (z(i) - z(i - 1)) * Hp * GAIN; L[i] = L[i - 1] + Math.hypot(dx, dz); }
  return { H, yT, yB, L, N, Wp, Hp, len: L[N] };
}
function renderPage(src, pl, ow, oh) {
  const { data, w, h } = src, { H, yT, yB, L, N } = pl;
  const out = new Uint8ClampedArray(ow * oh * 4);
  const xs = new Float64Array(ow); let j = 0;
  for (let u = 0; u < ow; u++) {
    const target = (u / Math.max(1, ow - 1)) * L[N];
    while (j < N && L[j + 1] < target) j++;
    const seg = L[j + 1] - L[j] || 1; xs[u] = (j + (target - L[j]) / seg) / N;
  }
  for (let u = 0; u < ow; u++) {
    const x = xs[u], fi = x * N, i0 = Math.min(N - 1, fi | 0), ff = fi - i0;
    const yt = yT[i0] + (yT[i0 + 1] - yT[i0]) * ff, yb = yB[i0] + (yB[i0 + 1] - yB[i0]) * ff;
    for (let v = 0; v < oh; v++) {
      const yr = yt + (yb - yt) * (v / Math.max(1, oh - 1));
      let [sx, sy] = ap(H, x, yr);
      if (sx < 0) sx = 0; else if (sx > w - 1.001) sx = w - 1.001;
      if (sy < 0) sy = 0; else if (sy > h - 1.001) sy = h - 1.001;
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4, o = (v * ow + u) * 4;
      for (let c = 0; c < 3; c++) {
        const a = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * fx, b = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * fx;
        out[o + c] = a + (b - a) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, w: ow, h: oh };
}
// r: 책 영역(0~1). 돌려주는 값: [{half, img}]
export function dewarpBook(src, r, { maxSide = 2400, split = true, flip = false, dense = null } = {}) {
  const px = (p) => [p[0] * (src.w - 1), p[1] * (src.h - 1)];
  const dA = (dense ? dense.A : smoothCurve(r.A, 12)).map(px), dB = (dense ? dense.B : smoothCurve(r.B, 12)).map(px);
  const m = (dA.length - 1) >> 1;
  const Lp = planPage(dA.slice(0, m + 1), dB.slice(0, m + 1)), Rp = planPage(dA.slice(m), dB.slice(m));
  let oh = (Lp.Hp + Rp.Hp) / 2;
  const s = Math.min(1, maxSide / Math.max(oh, Lp.len, Rp.len));
  oh = Math.max(16, Math.round(oh * s));
  let L = renderPage(src, Lp, Math.max(16, Math.round(Lp.len * s)), oh);
  let R = renderPage(src, Rp, Math.max(16, Math.round(Rp.len * s)), oh);
  // 가운데 접힌 곳의 그늘은 조금 잘라 냄(양쪽 2%)
  if (split) {
    const tl = Math.round(L.w * 0.02), tr = Math.round(R.w * 0.02);
    L = crop(L, 0, 0, L.w - tl, L.h); R = crop(R, tr, 0, R.w - tr, R.h);
  }
  if (flip) { L = rotate90(rotate90(L)); R = rotate90(rotate90(R)); [L, R] = [R, L]; }
  if (split) return [{ half: 'L', img: L }, { half: 'R', img: R }];
  const w = L.w + R.w, out = new Uint8ClampedArray(w * oh * 4);
  for (let y = 0; y < oh; y++) { out.set(L.data.subarray(y * L.w * 4, (y + 1) * L.w * 4), y * w * 4); out.set(R.data.subarray(y * R.w * 4, (y + 1) * R.w * 4), (y * w + L.w) * 4); }
  return [{ half: null, img: { data: out, w, h: oh } }];
}
export function grayOf(rgba, w, h, maxSide) {
  const s = Math.max(1, Math.ceil(Math.max(w, h) / maxSide)), gw = Math.floor(w / s), gh = Math.floor(h / s), g = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let sum = 0, n = 0;
    for (let yy = 0; yy < s; yy += Math.max(1, s >> 1)) for (let xx = 0; xx < s; xx += Math.max(1, s >> 1)) { const o = ((y * s + yy) * w + x * s + xx) * 4; sum += (rgba[o] * 77 + rgba[o + 1] * 150 + rgba[o + 2] * 29) >> 8; n++; }
    g[y * gw + x] = sum / n;
  }
  return { g, w: gw, h: gh };
}
