// 폰 안 저장소(IndexedDB). 책·문서 묶음(projects), 찍은 원본(shots), 정리된 쪽(pages)
const DB_NAME = 'book-scanner', DB_VER = 1;
let dbp;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('shots', { keyPath: 'id' }).createIndex('byProject', 'projectId');
      db.createObjectStore('pages', { keyPath: 'id' }).createIndex('byProject', 'projectId');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode);
    let out;
    Promise.resolve(fn(t)).then((v) => { out = v; }, rej);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('저장이 취소됐어요'));
  });
}
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function listProjects() {
  const all = await tx(['projects'], 'readonly', (t) => req(t.objectStore('projects').getAll()));
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
export const getProject = (id) => tx(['projects'], 'readonly', (t) => req(t.objectStore('projects').get(id)));
export const putProject = (p) => tx(['projects'], 'readwrite', (t) => req(t.objectStore('projects').put(p)));
export async function touchProject(id, patch = {}) {
  return tx(['projects'], 'readwrite', async (t) => {
    const s = t.objectStore('projects');
    const p = await req(s.get(id));
    if (!p) return null;
    Object.assign(p, patch, { updatedAt: Date.now() });
    await req(s.put(p));
    return p;
  });
}
export async function listPages(projectId) {
  const all = await tx(['pages'], 'readonly', (t) => req(t.objectStore('pages').index('byProject').getAll(projectId)));
  return all.sort((a, b) => a.order - b.order);
}
export const getPage = (id) => tx(['pages'], 'readonly', (t) => req(t.objectStore('pages').get(id)));
export const putPage = (p) => tx(['pages'], 'readwrite', (t) => req(t.objectStore('pages').put(p)));
export const getShot = (id) => tx(['shots'], 'readonly', (t) => req(t.objectStore('shots').get(id)));

// 찍은 한 장(원본)과 거기서 나온 쪽들을 한 번에 저장. replaceShotId면 그 자리를 바꿈
export async function saveShot(projectId, shot, pages, replaceShotId) {
  return tx(['shots', 'pages', 'projects'], 'readwrite', async (t) => {
    const ps = t.objectStore('pages'), ss = t.objectStore('shots'), pj = t.objectStore('projects');
    let baseOrder;
    if (replaceShotId) {
      const old = (await req(ps.index('byProject').getAll(projectId))).filter((p) => p.shotId === replaceShotId);
      baseOrder = old.length ? Math.min(...old.map((p) => p.order)) : Date.now();
      for (const p of old) await req(ps.delete(p.id));
      await req(ss.delete(replaceShotId));
    } else {
      const all = await req(ps.index('byProject').getAll(projectId));
      baseOrder = all.length ? Math.max(...all.map((p) => p.order)) + 1 : 1;
    }
    await req(ss.put({ ...shot, projectId }));
    pages.forEach((p, i) => { p.order = baseOrder + i * 0.001; p.projectId = projectId; p.shotId = shot.id; });
    for (const p of pages) await req(ps.put(p));
    const proj = await req(pj.get(projectId));
    const count = (await req(ps.index('byProject').count(projectId)));
    Object.assign(proj, { count, updatedAt: Date.now() });
    await req(pj.put(proj));
    return pages;
  });
}
export async function replacePagesOfShot(projectId, shotId, pages, shotPatch) {
  return tx(['shots', 'pages'], 'readwrite', async (t) => {
    const ps = t.objectStore('pages'), ss = t.objectStore('shots');
    const old = (await req(ps.index('byProject').getAll(projectId))).filter((p) => p.shotId === shotId).sort((a, b) => a.order - b.order);
    const base = old.length ? old[0].order : 1;
    for (const p of old) await req(ps.delete(p.id));
    pages.forEach((p, i) => { p.order = base + i * 0.001; p.projectId = projectId; p.shotId = shotId; if (old[i] && old[i].text && !p.text) p.text = null; });
    for (const p of pages) await req(ps.put(p));
    if (shotPatch) { const s = await req(ss.get(shotId)); Object.assign(s, shotPatch); await req(ss.put(s)); }
  });
}
export async function deletePage(page) {
  return tx(['shots', 'pages', 'projects'], 'readwrite', async (t) => {
    const ps = t.objectStore('pages');
    await req(ps.delete(page.id));
    const rest = (await req(ps.index('byProject').getAll(page.projectId)));
    if (!rest.some((p) => p.shotId === page.shotId)) await req(t.objectStore('shots').delete(page.shotId));
    const pj = t.objectStore('projects'); const proj = await req(pj.get(page.projectId));
    if (proj) { proj.count = rest.length; proj.updatedAt = Date.now(); await req(pj.put(proj)); }
  });
}
export async function deleteProject(id) {
  return tx(['shots', 'pages', 'projects'], 'readwrite', async (t) => {
    for (const s of ['pages', 'shots']) {
      const keys = await req(t.objectStore(s).index('byProject').getAllKeys(id));
      for (const k of keys) await req(t.objectStore(s).delete(k));
    }
    await req(t.objectStore('projects').delete(id));
  });
}
export const getAllShots = (projectId) => tx(['shots'], 'readonly', (t) => req(t.objectStore('shots').index('byProject').getAll(projectId)));

export async function importProject(project, shots, pages) {
  return tx(['shots', 'pages', 'projects'], 'readwrite', async (t) => {
    await req(t.objectStore('projects').put(project));
    for (const s of shots) await req(t.objectStore('shots').put(s));
    for (const p of pages) await req(t.objectStore('pages').put(p));
  });
}

export async function storageInfo() {
  const out = { persisted: null, usage: null, quota: null };
  try { if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted(); } catch {}
  try { if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); out.usage = e.usage; out.quota = e.quota; } } catch {}
  return out;
}
export async function askPersist() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch {}
  return false;
}
