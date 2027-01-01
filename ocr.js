// อ่านข้อความจากรูปในเครื่อง (Tesseract) รูปไม่ถูกส่งออกไปไหน โหลดตัวอ่านเมื่อใช้ครั้งแรกเท่านั้น
window.OCR = (() => {
  const base = new URL('ocr/', document.baseURI).href;
  let workerP, onProgress = () => {}, idle;

  const loadScript = (src) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => { s.remove(); no(new Error('โหลดตัวอ่านไม่ได้ ครั้งแรกต้องต่อเน็ต')); };
    document.head.append(s);
  });
  // โมดูล wasm เล็กที่สุดที่มีคำสั่ง SIMD ใช้เช็กว่าเครื่องรองรับไหม
  const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

  function getWorker() {
    return (workerP ||= (async () => {
      if (!window.Tesseract) await loadScript(base + 'tesseract.min.js');
      return Tesseract.createWorker(['tha', 'eng'], 1, {
        workerPath: base + 'worker.min.js', workerBlobURL: false,
        corePath: base + (WebAssembly.validate(SIMD) ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
        langPath: base.replace(/\/$/, ''),
        logger: (m) => onProgress(m.status === 'recognizing text' ? m.progress : null),
      });
    })().catch((e) => { workerP = null; throw e instanceof Error ? e : new Error('โหลดตัวอ่านไม่ได้ ครั้งแรกต้องต่อเน็ต'); }));
  }

  // ขาวดำ กลับสีถ้าเป็นภาพโหมดมืด และขยายภาพเล็กให้ตัวหนังสือใหญ่พออ่าน
  async function prepare(src, hard) {
    const img = new Image();
    // ใช้ onload ไม่ใช่ decode() เพราะ decode() ค้างถ้าผู้ใช้สลับไปแอปอื่นระหว่างอ่าน
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('เปิดรูปนี้ไม่ได้')); img.src = src; });
    const k = Math.min(hard ? 3 : 2, Math.max(1, (hard ? 2000 : 1500) / img.naturalWidth));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) sum += (p[i] = p[i + 1] = p[i + 2] = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]);
    if (sum / (p.length / 4) < 110) for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - p[i];
    // รอบสอง: ดึงตัวหนังสือสีจางหรือภาพมืดให้ตัดกับพื้น
    if (hard) for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, (p[i] - 90) * 2));
    x.putImageData(d, 0, 0);
    return c;
  }

  // ชื่อปั๊มของ EV Station PluZ มีโลโก้นำหน้า อ่านรวมแล้วเพี้ยน จึงตัดเฉพาะบรรทัดนั้นมาอ่านด้วยภาษาไทยอย่างเดียว
  async function stationLine(w, c, data) {
    const line = (data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).find((l) => /สเต\s?ชั่?น/.test(l.text));
    if (!line) return data.text;
    const { y0, y1 } = line.bbox, x0 = Math.round(c.width * 0.18), pad = 14, q = document.createElement('canvas');
    q.width = c.width - x0 - 20; q.height = y1 - y0 + pad * 2;
    const x = q.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, q.width, q.height);
    x.drawImage(c, x0, y0 - pad, q.width, q.height, 0, 0, q.width, q.height);
    try {
      await w.reinitialize('tha', 1);
      const t = (await w.recognize(q)).data.text.replace(/\s+/g, ' ').trim();
      return /สเต\s?ชั่?น\s*\S{3}/.test(t) ? data.text.replace(line.text.trim(), t) : data.text;
    } finally { await w.reinitialize('tha+eng', 1); }
  }

  async function read(src, progress, hard = false) {
    clearTimeout(idle);
    onProgress = progress || (() => {});
    try {
      const [w, c] = await Promise.all([getWorker(), prepare(src, hard)]);
      return await stationLine(w, c, (await w.recognize(c, {}, { text: true, blocks: true })).data);
    } finally {
      // คืนหน่วยความจำเมื่อไม่ได้ใช้สักพัก สำคัญกับ iPhone
      idle = setTimeout(() => { const old = workerP; workerP = null; old?.then((w) => w.terminate()).catch(() => {}); }, 60000);
    }
  }
  return { read };
})();
