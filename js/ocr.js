// 글자 읽어 내기(OCR). 처음 쓸 때 글자 인식 엔진을 한 번 내려받고, 읽는 일은 폰 안에서 함.
const SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let workerP = null;
function loadScript() {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = SRC; s.onload = res;
    s.onerror = () => rej(new Error('글자 인식 엔진을 내려받지 못했어요. 인터넷 연결을 확인해 주세요.'));
    document.head.appendChild(s);
  });
}
export async function getWorker(onProgress) {
  if (!workerP) {
    workerP = (async () => {
      await loadScript();
      return window.Tesseract.createWorker(['kor', 'eng'], 1, {
        logger: (m) => { if (onProgress && m.status) onProgress(m.status, m.progress || 0); }
      });
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}
// 줄바꿈 정리: 문장 중간에서 끊긴 줄은 이어 붙이고, 빈 줄은 문단으로
export function tidy(text) {
  const paras = text.replace(/\r/g, '').split(/\n\s*\n/);
  return paras.map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).reduce((acc, line) => {
    if (!acc) return line;
    if (/[-‐]$/.test(acc)) return acc.slice(0, -1) + line;
    return acc + ' ' + line;
  }, '')).filter(Boolean).join('\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}
export async function recognize(blob, onProgress) {
  const w = await getWorker(onProgress);
  const { data } = await w.recognize(blob);
  return tidy(data.text || '');
}
export function splitSentences(text) {
  return (text.match(/[^.!?。…\n]+[.!?。…]*["”’)]*\s*|\n+/g) || []).map((s) => s.trim()).filter(Boolean);
}
