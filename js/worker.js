// 무거운 그림 처리는 여기서 (화면이 멈추지 않게)
import * as ip from './imgproc.js';
import { dewarpBook, refineBook, traceBook, grayOf, isBook } from './book.js';

function detect(img) {
  const s = Math.max(1, Math.round(Math.max(img.w, img.h) / 360));
  const sw = Math.floor(img.w / s), sh = Math.floor(img.h / s);
  const g = new Uint8Array(sw * sh);
  const d = img.data;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const o = ((y * s) * img.w + x * s) * 4;
    g[y * sw + x] = (d[o] * 77 + d[o + 1] * 150 + d[o + 2] * 29) >> 8;
  }
  return ip.detectQuad(g, sw, sh);
}
function insetQuad(q, k) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  return q.map(([x, y]) => [x + (cx - x) * k, y + (cy - y) * k]);
}

self.onmessage = (e) => {
  const { id, rgba, w, h, quad, split, enhance, kind, maxSide } = e.data;
  try {
    const img = { data: new Uint8ClampedArray(rgba), w, h };
    // 0.3 북스캔: 곡선 두 개로 휜 쪽 펴기
    if (isBook(e.data.curve)) {
      let curve = e.data.curve;
      const G = grayOf(img.data, w, h, 640);
      if (e.data.snap) curve = refineBook(G.g, G.w, G.h, curve, 0.03).r;
      const dense = traceBook(G.g, G.w, G.h, curve, 0.03);
      const outp = dewarpBook(img, curve, { maxSide: maxSide || 2400, split: split !== false, flip: !!e.data.flip, dense });
      const res = outp.map(({ half, img }) => {
        const im = enhance === 'none' ? img : ip.cleanEdges(ip.enhance(img, enhance || 'bw'));
        return { half, w: im.w, h: im.h, rgba: im.data.buffer };
      });
      self.postMessage({ id, ok: true, curve, pages: res }, res.map((r) => r.rgba));
      return;
    }
    let q = quad || detect(img);
    const auto = !quad;
    const used = q || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const qi = auto && q ? insetQuad(used, 0.008) : used;
    const qp = qi.map(([x, y]) => [x * (w - 1), y * (h - 1)]);
    const [ow, oh] = ip.outputSize(qp, maxSide || (kind === 'book' && split ? 3200 : 2400));
    let flat = ip.warpQuad(img, qp, ow, oh);
    let rot = e.data.rotate || 0;
    for (let r = 0; r < rot; r++) flat = ip.rotate90(flat, true);
    const out = [];
    if (kind === 'book' && split && flat.w > flat.h * 1.05) {
      const gx = ip.findGutter(flat);
      const trim = Math.round(flat.w * 0.02);
      const L = ip.crop(flat, 0, 0, Math.max(8, gx - trim), flat.h);
      const R = ip.crop(flat, Math.min(flat.w - 8, gx + trim), 0, flat.w - Math.min(flat.w - 8, gx + trim), flat.h);
      out.push({ half: 'L', img: L }, { half: 'R', img: R });
    } else out.push({ half: null, img: flat });
    const res = out.map(({ half, img }) => {
      const im = enhance === 'none' ? img : ip.cleanEdges(ip.enhance(img, enhance || 'bw'));
      return { half, w: im.w, h: im.h, rgba: im.data.buffer };
    });
    self.postMessage({ id, ok: true, quad: used, auto: auto && !!q, pages: res }, res.map((r) => r.rgba));
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
