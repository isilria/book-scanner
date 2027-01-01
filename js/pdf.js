// JPEG 그림들을 PDF 한 파일로 묶기 (외부 라이브러리 없이)
// pages: [{ jpeg: Uint8Array, w, h }]  →  Uint8Array (PDF)
export function makePdf(pages, { title = '스캔' } = {}) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const offsets = [];
  const push = (d) => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); offset += b.length; };
  const n = pages.length;
  // 개체 번호: 1 카탈로그, 2 페이지 목록, 3 정보, 그다음 페이지마다 3개(페이지, 그림, 내용)
  const pageObj = (i) => 4 + i * 3;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (num, body) => { offsets[num] = offset; push(`${num} 0 obj\n`); if (typeof body === 'function') body(); else push(body); push('\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Producer (BookScanner) /Title <FEFF${utf16hex(title)}> >>`);
  pages.forEach((p, i) => {
    const pw = 595.28, ph = Math.round(pw * p.h / p.w * 100) / 100;
    const num = pageObj(i);
    obj(num, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im${i} ${num + 1} 0 R >> >> /Contents ${num + 2} 0 R >>`);
    obj(num + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push('\nendstream');
    });
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    obj(num + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const total = 4 + n * 3;
  const xref = offset;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(offset);
  let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
function utf16hex(s) {
  let h = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) { const v = cp - 0x10000; h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0'); }
    else h += cp.toString(16).padStart(4, '0');
  }
  return h.toUpperCase();
}
