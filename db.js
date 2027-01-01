// ที่เก็บข้อมูลในเครื่อง (IndexedDB) รูปใบเสร็จแยก store เพื่อไม่ต้องโหลดทุกครั้งที่เปิดแอป
window.DB = (() => {
  const STORES = ['charges', 'receipts', 'maint', 'visits', 'photos', 'meta', 'tombs', 'odos', 'places'];
  let dbp;
  const open = () => (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('ora5-charge-log', 4);
    r.onupgradeneeded = () => STORES.forEach((s) => r.result.objectStoreNames.contains(s) || r.result.createObjectStore(s, { keyPath: 'id' }));
    // อีกหน้าต่างที่ใช้แอปรุ่นใหม่ต้องอัปเกรดฐานข้อมูลได้
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
    r.onerror = () => no(r.error);
  }));
  const ask = async (store, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      const r = fn(db.transaction(store).objectStore(store));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  };
  // ops: [store, 'put'|'delete', ค่า] ทำทั้งหมดใน transaction เดียว สำเร็จครบหรือไม่เปลี่ยนเลย
  const write = async (ops) => {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction(STORES, 'readwrite');
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => no(t.error);
      for (const [store, op, v] of ops) t.objectStore(store)[op](v);
    });
  };
  return { all: (s) => ask(s, (o) => o.getAll()), get: (s, id) => ask(s, (o) => o.get(id)), write };
})();
