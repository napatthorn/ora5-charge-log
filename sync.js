// สำรองอัตโนมัติไปที่ GitHub repo ส่วนตัวของผู้ใช้
// data.json เก็บรายการ, photos/ เก็บรูปแยกไฟล์ตั้งชื่อตามเนื้อหา แต่ละครั้งเป็น commit เดียว
window.Sync = (() => {
  const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };
  const MIME = { jpg: 'jpeg', png: 'png', webp: 'webp' };
  const b64 = (dataUrl) => dataUrl.slice(dataUrl.indexOf(',') + 1);
  const fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  const config = () => DB.get('meta', 'sync');

  async function call(cfg, method, path, body) {
    let r;
    try {
      r = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
        method, cache: 'no-store',
        headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        body: body && JSON.stringify(body),
      });
    } catch { throw new Error('ต่อ GitHub ไม่ได้ จะลองใหม่เมื่อมีเน็ต'); }
    if (r.ok) return r.json();
    const e = new Error(r.status === 401 ? 'โทเคนใช้ไม่ได้หรือหมดอายุ' : r.status === 403 || r.status === 404 ? 'เข้า repo ไม่ได้ ตรวจชื่อ repo และสิทธิ์ Contents ของโทเคน' : `GitHub ตอบผิดพลาด (${r.status})`);
    e.status = r.status;
    throw e;
  }

  async function connect(repo, token) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('ชื่อ repo ต้องเป็นแบบ ชื่อบัญชี/ชื่อ-repo');
    if (!token) throw new Error('ใส่โทเคนด้วย');
    const info = await call({ repo, token }, 'GET', '');
    if (info.private !== true) throw new Error('repo นี้เป็นสาธารณะ ใช้เก็บข้อมูลส่วนตัวไม่ได้');
    await DB.write([['meta', 'put', { id: 'sync', repo, token, branch: info.default_branch, last: 0 }]]);
  }
  const disconnect = () => DB.write([['meta', 'delete', 'sync']]);

  async function fileName(dataUrl) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataUrl));
    return [...new Uint8Array(h)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('') + '.' + EXT[dataUrl.match(/^data:image\/(\w+)/)[1]];
  }
  // รายการที่มีรูปแต่ยังไม่มีชื่อไฟล์ (ของเดิม ของที่เพิ่งบันทึก หรือที่นำเข้า)
  async function nameFiles() {
    for (const c of await DB.all('charges')) {
      if (!c.hasReceipt || c.receiptFile || c.id.startsWith('demo-')) continue;
      const r = await DB.get('receipts', c.id);
      const now = await DB.get('charges', c.id);
      if (now?.updatedAt !== c.updatedAt) continue; // ผู้ใช้เพิ่งแก้ รอบหน้าค่อยทำ
      await DB.write([['charges', 'put', { ...c, receiptFile: r ? await fileName(r.data) : '', hasReceipt: !!r, updatedAt: c.updatedAt || 1 }]]);
    }
    for (const v of await DB.all('visits')) {
      if (!v.photoCount || v.photoFiles?.length || v.id.startsWith('demo-')) continue;
      const r = await DB.get('photos', v.id);
      const files = await Promise.all((r?.data || []).map(fileName));
      const now = await DB.get('visits', v.id);
      if (now?.updatedAt !== v.updatedAt) continue;
      await DB.write([['visits', 'put', { ...v, photoFiles: files, photoCount: files.length, updatedAt: v.updatedAt || 1 }]]);
    }
  }
  const snapshot = async () => {
    const [charges, visits, odos, places, tombs] = await Promise.all(['charges', 'visits', 'odos', 'places', 'tombs'].map(DB.all));
    return { charges, visits, odos, places, tombs };
  };

  async function once(cfg) {
    const head = (await call(cfg, 'GET', `/git/ref/heads/${cfg.branch}`)).object.sha;
    const baseTree = (await call(cfg, 'GET', `/git/commits/${head}`)).tree.sha;
    const tree = (await call(cfg, 'GET', `/git/trees/${baseTree}?recursive=1`)).tree;
    const inRepo = new Map(tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
    const blob = async (path) => (await call(cfg, 'GET', `/git/blobs/${inRepo.get(path)}`)).content;
    const oldText = inRepo.has('data.json') ? fromB64(await blob('data.json')) : null;
    const remote = oldText ? Core.parseSync(oldText) : { charges: [], visits: [], odos: [], places: [], tombs: [] };

    await nameFiles();
    let m = Core.mergeSync(await snapshot(), remote);

    // ดึงรูปที่เครื่องนี้ยังไม่มี แล้วเขียนรายการกับรูปพร้อมกัน
    const fetchImg = async (f) => (inRepo.has('photos/' + f) ? `data:image/${MIME[f.split('.')[1]]};base64,${(await blob('photos/' + f)).replace(/\s/g, '')}` : null);
    let changed = false;
    for (const c of m.toLocal.charges) {
      const old = await DB.get('charges', c.id), ops = [['charges', 'put', c]];
      if (!c.receiptFile) ops.push(['receipts', 'delete', c.id]);
      else if (old?.receiptFile !== c.receiptFile) { const data = await fetchImg(c.receiptFile); if (data) ops.push(['receipts', 'put', { id: c.id, data }]); }
      if (((await DB.get('charges', c.id))?.updatedAt ?? -1) < c.updatedAt) { await DB.write(ops); changed = true; }
    }
    for (const v of m.toLocal.visits) {
      const old = await DB.get('visits', v.id), ops = [['visits', 'put', v]];
      if (!v.photoFiles.length) ops.push(['photos', 'delete', v.id]);
      else if (old?.photoFiles?.join() !== v.photoFiles.join()) { const data = (await Promise.all(v.photoFiles.map(fetchImg))).filter(Boolean); if (data.length) ops.push(['photos', 'put', { id: v.id, data }]); }
      if (((await DB.get('visits', v.id))?.updatedAt ?? -1) < v.updatedAt) { await DB.write(ops); changed = true; }
    }
    for (const k of ['odos', 'places']) for (const o of m.toLocal[k]) if (((await DB.get(k, o.id))?.updatedAt ?? -1) < o.updatedAt) { await DB.write([[k, 'put', o]]); changed = true; }
    // ข้อมูลจากรถ: ตัวเชื่อมเป็นคนเขียน แอปอ่านอย่างเดียว โหลดเฉพาะเดือนที่ไฟล์เปลี่ยน
    for (const [path, sha] of inRepo) {
      const month = path.match(/^car\/(\d{4}-\d{2})\.jsonl$/)?.[1];
      if (!month || (await DB.get('meta', 'car:' + month))?.sha === sha) continue;
      await DB.write([['meta', 'put', { id: 'car:' + month, sha, samples: Core.parseCar(fromB64(await blob(path))) }]]);
      changed = true;
    }
    const health = inRepo.get('car/status.json');
    if (health && (await DB.get('meta', 'carHealth'))?.sha !== health) {
      await DB.write([['meta', 'put', { id: 'carHealth', sha: health, ...Core.parseHealth(fromB64(await blob('car/status.json'))) }]]);
      changed = true;
    }
    if (m.toLocal.del.length) {
      await DB.write(m.toLocal.del.flatMap(([k, id]) => [[k, 'delete', id], ...(k === 'odos' || k === 'places' ? [] : [[k === 'charges' ? 'receipts' : 'photos', 'delete', id]])]));
      changed = true;
    }
    if (m.tombs.length) await DB.write(m.tombs.map((t) => ['tombs', 'put', t]));

    // อัปโหลดเฉพาะรูปที่ repo ยังไม่มี โหลดทีละรูปเพื่อไม่กินหน่วยความจำ
    const entries = [], want = new Set();
    const upload = async (file, load) => {
      const path = 'photos/' + file;
      if (want.has(path)) return;
      want.add(path);
      if (inRepo.has(path)) return;
      const data = await load();
      if (data) entries.push({ path, mode: '100644', type: 'blob', sha: (await call(cfg, 'POST', '/git/blobs', { content: b64(data), encoding: 'base64' })).sha });
    };
    for (const c of m.charges) if (c.receiptFile) await upload(c.receiptFile, async () => (await DB.get('receipts', c.id))?.data);
    for (const v of m.visits) for (const [i, f] of v.photoFiles.entries()) await upload(f, async () => (await DB.get('photos', v.id))?.data[i]);
    for (const path of inRepo.keys()) if (path.startsWith('photos/') && !want.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });

    const text = Core.syncText(m);
    if (text !== oldText) entries.push({ path: 'data.json', mode: '100644', type: 'blob', content: text });
    let at = head;
    if (entries.length) {
      const t = await call(cfg, 'POST', '/git/trees', { base_tree: baseTree, tree: entries });
      const c = await call(cfg, 'POST', '/git/commits', { message: 'Sync from app', tree: t.sha, parents: [head] });
      await call(cfg, 'PATCH', `/git/refs/heads/${cfg.branch}`, { sha: c.sha, force: false });
      at = c.sha;
    }
    return { changed, head: at };
  }

  // คืน { off } ถ้ายังไม่ตั้งค่า หรือ { changed } บอกว่าข้อมูลในเครื่องเปลี่ยนไหม
  async function run() {
    const cfg = await config();
    if (!cfg) return { off: true };
    let changed = false, head;
    for (let i = 0; ; i++) {
      try { const r = await once(cfg); changed = r.changed || changed; head = r.head; break; }
      // อีกเครื่องเพิ่ง commit ไป (409/422) ให้ดึงใหม่แล้วรวมอีกรอบ
      catch (e) { if (!(e.status === 409 || e.status === 422) || i >= 2) throw e; }
    }
    if (await config()) await DB.write([['meta', 'put', { ...cfg, head, last: Date.now() }]]);
    return { changed };
  }
  // ถามสั้นๆ ว่าอีกเครื่องหรือตัวอ่านรถส่งอะไรใหม่ไหม โดยไม่โหลดข้อมูล
  async function hasNews() {
    const cfg = await config();
    return !!cfg && (await call(cfg, 'GET', `/git/ref/heads/${cfg.branch}`)).object.sha !== cfg.head;
  }
  return { config, connect, disconnect, run, hasNews };
})();
