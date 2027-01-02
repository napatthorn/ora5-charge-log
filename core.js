// ตรรกะล้วน ไม่แตะหน้าจอหรือฐานข้อมูล ใช้ได้ทั้งในเบราว์เซอร์ (window.Core) และ Node (ทดสอบ)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const has = (v) => v !== null && v !== undefined;
  const monthOf = (c) => c.date.slice(0, 7);
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.odo ?? 0) - (b.odo ?? 0));
  const isPending = (c) => !has(c.kwh) || !has(c.cost);

  function parseNum(s) {
    const t = String(s ?? '').replace(/,/g, '').trim();
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }

  function shiftMonth(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const i = y * 12 + (m - 1) + n;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  }

  const shiftDay = (ymd, n) => new Date(Date.parse(ymd) + n * 864e5).toISOString().slice(0, 10);

  // ราคาต่อ kWh คิดเฉพาะรายการที่มีทั้งค่าใช้จ่ายและพลังงาน ไม่งั้นค่าเฉลี่ยจะเพี้ยน
  function summarize(list) {
    const s = { count: list.length, cost: 0, kwh: 0, pending: 0, perKwh: null };
    let c2 = 0, k2 = 0;
    for (const c of list) {
      s.cost += c.cost ?? 0;
      s.kwh += c.kwh ?? 0;
      if (isPending(c)) s.pending++;
      else if (c.kwh > 0) { c2 += c.cost; k2 += c.kwh; }
    }
    if (k2 > 0) s.perKwh = c2 / k2;
    return s;
  }

  // ค่าไฟต่อกิโลเมตร จากเลขไมล์สองจุด (ตอนชาร์จ หรือที่จดแยกใน odos)
  // นับค่าชาร์จหลังจุดตั้งต้นถึงจุดจบ ถ้ารู้ % แบตทั้งสองจุด จะชดเชยไฟที่เหลือในแบตต่างกัน
  // ถ้าไม่รู้ % แบต จุดจบต้องเป็นการชาร์จ ไม่งั้นไฟที่ใช้ไปแล้วแต่ยังไม่ได้เติมจะหายไปจากการคำนวณ
  function distanceStats(charges, { odos = [], month = '', pack = 58.3, share = 0.92 } = {}) {
    const pts = [
      ...charges.filter((c) => has(c.odo)).map((c) => ({ date: c.date, odo: c.odo, soc: c.socAfter, charge: true })),
      ...odos.map((o) => ({ date: o.date, odo: o.odo, soc: o.soc, charge: false })),
    ].sort(byDate);
    const scope = month ? pts.filter((p) => p.date.slice(0, 7) === month) : pts;
    const before = month ? pts.filter((p) => p.date.slice(0, 7) < month) : [];
    const start = before[before.length - 1] || scope[0];
    const end = [...scope].reverse().find((p) => p.charge || (has(p.soc) && has(start.soc)));
    if (!end || end === start || end.odo <= start.odo) return null;
    const km = end.odo - start.odo;
    const used = charges.filter((c) => c.date > start.date && c.date <= end.date);
    const sum = (k) => (used.every((c) => has(c[k])) ? used.reduce((a, c) => a + c[k], 0) : null);
    let cost = sum('cost'), kwh = sum('kwh');
    const corrected = has(start.soc) && has(end.soc) && kwh !== null;
    if (corrected) {
      const real = kwh + (((start.soc - end.soc) / 100) * pack) / share;
      const rate = kwh > 0 && cost !== null ? cost / kwh : used.length ? null : summarize(charges).perKwh;
      if (real <= 0) return null;
      if (rate === null) cost = null; else cost = real * rate;
      kwh = real;
    }
    return {
      km, corrected,
      perKm: cost === null ? null : cost / km,
      kwhPer100: kwh === null ? null : (kwh / km) * 100,
      missingCost: used.filter((c) => !has(c.cost)).length,
    };
  }

  function monthlySeries(charges, endMonth, n) {
    const groups = {};
    for (const c of charges) (groups[monthOf(c)] ||= []).push(c);
    return Array.from({ length: n }, (_, i) => {
      const month = shiftMonth(endMonth, i - n + 1);
      return { month, ...summarize(groups[month] || []) };
    });
  }

  // จัดอันดับจากถูกไปแพง key = 'provider' | 'station'
  function rankBy(charges, key) {
    const groups = new Map();
    for (const c of charges) {
      if (!c[key]) continue;
      const id = key === 'station' ? JSON.stringify([c.provider, c.station]) : c.provider;
      if (!groups.has(id)) groups.set(id, { name: c[key], provider: c.provider, list: [] });
      groups.get(id).list.push(c);
    }
    return [...groups.values()]
      .map(({ name, provider, list }) => ({ name, provider, ...summarize(list) }))
      .filter((g) => g.perKwh !== null)
      .sort((a, b) => a.perKwh - b.perKwh);
  }

  // สถานที่ที่ใช้บ่อย เรียงตามจำนวนครั้ง แล้วตามครั้งล่าสุด
  function frequentPlaces(charges, limit) {
    const m = new Map();
    for (const c of charges) {
      if (!c.provider) continue;
      const id = JSON.stringify([c.provider, c.station || '']);
      const g = m.get(id) || { provider: c.provider, station: c.station || '', n: 0, last: '' };
      g.n++;
      if (c.date > g.last) g.last = c.date;
      m.set(id, g);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || (a.last < b.last ? 1 : -1)).slice(0, limit);
  }

  function currentOdo(list) {
    const v = list.map((c) => c.odo).filter(has);
    return v.length ? Math.max(...v) : null;
  }

  // คืนข้อความผิดปกติของเลขไมล์เทียบกับรายการก่อน/หลัง หรือ null
  function odoConflict(charges, entry) {
    if (!has(entry.odo)) return null;
    const others = charges.filter((c) => c.id !== entry.id && has(c.odo));
    const lo = Math.max(-1, ...others.filter((c) => c.date < entry.date).map((c) => c.odo));
    const hi = Math.min(Infinity, ...others.filter((c) => c.date > entry.date).map((c) => c.odo));
    if (entry.odo < lo) return { kind: 'low', km: lo };
    if (entry.odo > hi) return { kind: 'high', km: hi };
    return null;
  }

  function csvCell(v) {
    if (!has(v)) return '';
    let s = String(v);
    // กันข้อความที่ขึ้นต้นด้วย = + - @ ถูก Excel ตีความเป็นสูตร
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const csvText = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  function toCSV(charges) {
    const head = ['วันที่', 'เวลา', 'ค่าย', 'สถานี', 'พลังงาน (kWh)', 'ค่าใช้จ่าย (บาท)', 'บาท/kWh', 'เลขไมล์ (กม.)', 'แบตก่อน (%)', 'แบตหลัง (%)', 'เวลาจบ', 'กำลังเฉลี่ย (kW)', 'ราคาก่อนลด (บาท)', 'ช่วงค่าไฟ', 'รหัสตู้', 'เลขอ้างอิง', 'หมายเหตุ'];
    const rows = [...charges].sort(byDate).map((c) => [
      c.date.slice(0, 10), c.date.slice(11, 16), c.provider, c.station, c.kwh, c.cost,
      !isPending(c) && c.kwh > 0 ? Number((c.cost / c.kwh).toFixed(2)) : null,
      c.odo, c.socBefore, c.socAfter, (c.end || '').replace('T', ' '), has(avgKw(c)) ? Number(avgKw(c).toFixed(1)) : null, c.listPrice,
      c.peak === 'on' ? 'On-peak' : c.peak === 'off' ? 'Off-peak' : '', c.charger, c.ref ? 'เลขที่ ' + c.ref : '', c.note,
    ]);
    return csvText([head, ...rows]);
  }

  // ---------- การเดินทาง ----------
  const KINDS = { sight: 'ที่เที่ยว', stay: 'ที่พัก', food: 'ร้านอาหาร', stop: 'จุดแวะ', other: 'อื่น ๆ' };
  const lastDay = (v) => (v.kind === 'stay' && v.endDate > v.date ? v.endDate : v.date);
  const nightsOf = (v) => (v.kind === 'stay' ? Math.round((Date.parse(lastDay(v)) - Date.parse(v.date)) / 864e5) : 0);
  const visitOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

  // ทริป = บันทึกที่ใช้ชื่อทริปเดียวกัน ค่าชาร์จนับจากการชาร์จที่อยู่ในช่วงวันของทริป
  function trips(visits, charges, odos = []) {
    const g = new Map();
    for (const v of visits) if (v.trip) g.set(v.trip, [...(g.get(v.trip) || []), v]);
    return [...g].map(([name, list]) => {
      list.sort(visitOrder);
      const start = list[0].date;
      const end = list.map(lastDay).sort().at(-1);
      const during = charges.filter((c) => c.date.slice(0, 10) >= start && c.date.slice(0, 10) <= end);
      const near = odos.filter((o) => o.date.slice(0, 10) >= start && o.date.slice(0, 10) <= end);
      const odo = [...during, ...list, ...near].map((x) => x.odo).filter(has);
      const km = odo.length > 1 ? Math.max(...odo) - Math.min(...odo) : 0;
      const spent = list.reduce((a, v) => a + (v.cost ?? 0), 0);
      const charge = summarize(during);
      return {
        name, visits: list, start, end, spent, km: km > 0 ? km : null,
        nights: list.reduce((a, v) => a + nightsOf(v), 0),
        chargeCost: charge.cost, chargeCount: charge.count, total: spent + charge.cost,
      };
    }).sort((a, b) => (a.start < b.start ? 1 : -1));
  }

  // รวมการไปที่เดิมหลายครั้งเป็นสถานที่เดียว เรียงจากไปล่าสุด
  function landmarks(visits, query) {
    const q = (query || '').trim().toLowerCase();
    const g = new Map();
    for (const v of visits) {
      const k = v.name.trim().toLowerCase();
      g.set(k, [...(g.get(k) || []), v]);
    }
    return [...g.values()]
      .filter((l) => !q || l.some((v) => [v.name, v.trip, v.note, KINDS[v.kind]].join(' ').toLowerCase().includes(q)))
      .map((l) => { l.sort(visitOrder).reverse(); return { name: l[0].name, last: l[0], visits: l, count: l.length }; })
      .sort((a, b) => visitOrder(b.last, a.last));
  }

  function visitsCSV(visits) {
    return csvText([['วันที่', 'ถึงวันที่', 'สถานที่', 'ประเภท', 'ทริป', 'ค่าใช้จ่าย (บาท)', 'เลขไมล์ (กม.)', 'ละติจูด', 'ลองจิจูด', 'บันทึก'],
      ...[...visits].sort(visitOrder).map((v) => [v.date, lastDay(v), v.name, KINDS[v.kind], v.trip, v.cost, v.odo, v.lat, v.lng, v.note])]);
  }

  // ---------- ตรวจข้อมูลที่มาจากนอกแอป รับเฉพาะฟิลด์ที่รู้จัก ----------
  const numOr = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const strOr = (v) => (typeof v === 'string' ? v : '');
  const okId = (v) => typeof v === 'string' && v !== '';
  const isStamp = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v);
  const isDay = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
  const isImg = (s) => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
  const isFile = (v) => typeof v === 'string' && /^[a-f0-9]{24}\.(jpg|png|webp)$/.test(v);
  const coord = (v, max) => (typeof v === 'number' && Math.abs(v) <= max ? v : null);

  function cleanCharge(c) {
    if (!c || !okId(c.id) || !isStamp(c.date)) return null;
    const receiptFile = isFile(c.receiptFile) ? c.receiptFile : '';
    return {
      id: c.id, date: c.date, end: isStamp(c.end) ? c.end : '', provider: strOr(c.provider), station: strOr(c.station), note: strOr(c.note),
      kwh: numOr(c.kwh), cost: numOr(c.cost), listPrice: numOr(c.listPrice), odo: numOr(c.odo), socBefore: numOr(c.socBefore), socAfter: numOr(c.socAfter),
      ref: strOr(c.ref), charger: strOr(c.charger), peak: c.peak === 'on' || c.peak === 'off' ? c.peak : '',
      hasReceipt: !!receiptFile, receiptFile, lat: coord(c.lat, 90), lng: coord(c.lng, 180), rescanned: c.rescanned === true, ...(c.auto === true ? { auto: true } : {}), updatedAt: numOr(c.updatedAt) ?? 0,
    };
  }
  function cleanVisit(v) {
    if (!v || !okId(v.id) || !strOr(v.name) || !isDay(v.date)) return null;
    const photoFiles = Array.isArray(v.photoFiles) ? v.photoFiles.filter(isFile) : [];
    return {
      id: v.id, name: v.name, kind: Object.hasOwn(KINDS, v.kind) ? v.kind : 'other', date: v.date, endDate: isDay(v.endDate) ? v.endDate : '',
      trip: strOr(v.trip), note: strOr(v.note), cost: numOr(v.cost), odo: numOr(v.odo), lat: coord(v.lat, 90), lng: coord(v.lng, 180),
      thumb: isImg(v.thumb) ? v.thumb : '', photoCount: photoFiles.length, photoFiles, updatedAt: numOr(v.updatedAt) ?? 0,
    };
  }
  function cleanOdo(o) {
    if (!o || !okId(o.id) || !isStamp(o.date) || !(numOr(o.odo) > 0)) return null;
    const soc = numOr(o.soc);
    return { id: o.id, date: o.date, odo: o.odo, soc: soc !== null && soc <= 100 ? soc : null, updatedAt: numOr(o.updatedAt) ?? 0 };
  }
  function cleanPlace(p) {
    const lat = coord(p?.lat, 90), lng = coord(p?.lng, 180);
    return p && okId(p.id) && strOr(p.name) && lat !== null && lng !== null ? { id: p.id, name: p.name, lat, lng, ...(numOr(p.rate) > 0 ? { rate: p.rate } : {}), updatedAt: numOr(p.updatedAt) ?? 0 } : null;
  }
  const CLEAN = { charges: cleanCharge, visits: cleanVisit, odos: cleanOdo, places: cleanPlace };
  const cleanAll = (kind, list) => (Array.isArray(list) ? list : []).map(CLEAN[kind]).filter(Boolean);

  // ไฟล์สำรองแบบกดบันทึกเอง มีรูปฝังอยู่ในไฟล์
  function parseBackup(text) {
    const d = JSON.parse(text);
    if (!d || d.app !== 'ora5-charge-log' || !Array.isArray(d.charges)) throw new Error('ไม่ใช่ไฟล์สำรองของแอปนี้');
    const arr = (v) => (Array.isArray(v) ? v : []);
    const receipts = arr(d.receipts).filter((x) => x && okId(x.id) && isImg(x.data)).map((x) => ({ id: x.id, data: x.data }));
    const photos = arr(d.photos).filter((p) => p && okId(p.id) && Array.isArray(p.data)).map((p) => ({ id: p.id, data: p.data.filter(isImg) }));
    const withImg = new Set(receipts.map((x) => x.id)), count = new Map(photos.map((p) => [p.id, p.data.length]));
    // ชื่อไฟล์รูปคำนวณใหม่ตอนซิงก์ เพราะรูปในไฟล์คือของจริง
    const charges = cleanAll('charges', d.charges).map((c) => ({ ...c, receiptFile: '', hasReceipt: withImg.has(c.id) }));
    const visits = cleanAll('visits', d.visits).map((v) => ({ ...v, photoFiles: [], photoCount: count.get(v.id) || 0 }));
    return { charges, receipts, visits, photos, odos: cleanAll('odos', d.odos), places: cleanAll('places', d.places), skipped: d.charges.length - charges.length + arr(d.visits).length - visits.length };
  }

  // ---------- ซิงก์ ----------
  const SYNC_KINDS = ['charges', 'visits', 'odos', 'places'];
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  function parseSync(text) {
    const d = JSON.parse(text);
    if (!d || d.app !== 'ora5-sync') throw new Error('ไฟล์ข้อมูลใน repo ไม่ใช่ของแอปนี้');
    if (d.version !== 1) throw new Error('ข้อมูลใน repo มาจากแอปรุ่นใหม่กว่า อัปเดตแอปก่อน');
    const tombs = (Array.isArray(d.tombs) ? d.tombs : []).filter((t) => t && /^(charges|visits|odos|places):./.test(t.id) && numOr(t.at) !== null).map((t) => ({ id: t.id, at: t.at }));
    return { charges: cleanAll('charges', d.charges), visits: cleanAll('visits', d.visits), odos: cleanAll('odos', d.odos), places: cleanAll('places', d.places), tombs };
  }
  const syncText = (m) => JSON.stringify({ app: 'ora5-sync', version: 1, charges: m.charges, visits: m.visits, odos: m.odos, places: m.places, tombs: m.tombs }, null, 1);
  // รวมทีละรายการ: แก้ล่าสุดชนะ การลบก็นับเป็นการแก้ ข้อมูลตัวอย่างไม่ซิงก์
  function mergeSync(local, remote) {
    const tomb = new Map();
    for (const t of [...local.tombs, ...remote.tombs]) tomb.set(t.id, Math.max(t.at, tomb.get(t.id) ?? 0));
    const out = { toLocal: { charges: [], visits: [], odos: [], places: [], del: [] } };
    for (const kind of SYNC_KINDS) {
      const L = new Map(cleanAll(kind, local[kind] || []).filter((x) => !x.id.startsWith('demo-')).map((x) => [x.id, x]));
      const R = new Map((remote[kind] || []).map((x) => [x.id, x]));
      out[kind] = [];
      for (const id of new Set([...L.keys(), ...R.keys()])) {
        const l = L.get(id), x = R.get(id);
        const win = !l || (x && x.updatedAt > l.updatedAt) ? x : l;
        if ((tomb.get(kind + ':' + id) ?? -1) >= win.updatedAt) { if (l) out.toLocal.del.push([kind, id]); continue; }
        out[kind].push(win);
        if (win === x) out.toLocal[kind].push(x);
      }
      out[kind].sort(byId);
    }
    out.tombs = [...tomb].map(([id, at]) => ({ id, at })).sort(byId);
    return out;
  }

  // sure = ใบเดียวกันแน่ (เลขอ้างอิงตรง หรือเวลาเริ่ม ยอดเงิน และ kWh ตรงหมด)
  // ไม่ sure = วันเดียวกันยอดเท่ากัน อาจเป็นคนละครั้งก็ได้
  function findDuplicate(charges, o) {
    const rest = charges.filter((c) => c.id !== o.id);
    const same = rest.find((c) => (o.ref && c.ref === o.ref) || (has(o.cost) && has(o.kwh) && c.date === o.date && c.cost === o.cost && c.kwh === o.kwh));
    if (same) return { charge: same, sure: true };
    const maybe = has(o.cost) && rest.find((c) => c.cost === o.cost && c.date.slice(0, 10) === o.date.slice(0, 10));
    return maybe ? { charge: maybe, sure: false } : null;
  }

  // ---------- ประวัติรถรายวัน ----------
  function metersBetween(a, b) {
    const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(h));
  }
  // samples: { t: เวลาที่รถส่ง, read: เวลาที่อ่านเจอ (ms), odo, soc, lat, lng }
  // คืนช่วงจอดกับช่วงขับสลับกัน เวลาละเอียดเท่าที่อ่านได้ ไม่เดาให้ละเอียดกว่านั้น
  function carTimeline(samples, { minStayMin = 10, nearM = 250 } = {}) {
    const list = samples.filter((x) => x && has(x.t)).sort((a, b) => a.t - b.t || (a.read ?? 0) - (b.read ?? 0));
    const spots = [];
    for (const x of list) {
      const p = spots[spots.length - 1], seen = Math.max(x.t, x.read ?? 0);
      const moved = p && ((has(x.odo) && has(p.odo) && x.odo - p.odo >= 1) || (has(x.lat) && has(p.lat) && metersBetween(p, x) > nearM));
      if (p && !moved) {
        p.to = Math.max(p.to, seen);
        p.socTo = x.soc ?? p.socTo;
        for (const k of ['lat', 'lng', 'odo']) p[k] ??= x[k];
      } else spots.push({ type: 'stay', from: x.t, to: seen, lat: x.lat, lng: x.lng, odo: x.odo, socFrom: x.soc, socTo: x.soc });
    }
    // จุดที่เห็นแวบเดียวระหว่างทาง (ติดไฟแดง) นับเป็นส่วนหนึ่งของการขับ ยกเว้นจุดแรกและจุดล่าสุด
    const stays = spots.filter((p, i) => i === 0 || i === spots.length - 1 || p.to - p.from >= minStayMin * 6e4);
    const out = [];
    for (const [i, p] of stays.entries()) {
      const q = stays[i - 1];
      if (q) out.push({
        type: 'drive', from: q.to, to: p.from, km: has(p.odo) && has(q.odo) ? p.odo - q.odo : null,
        socUsed: has(p.socFrom) && has(q.socTo) ? q.socTo - p.socFrom : null,
        path: spots.slice(spots.indexOf(q), spots.indexOf(p) + 1).filter((s) => has(s.lat)).map((s) => [s.lat, s.lng]),
      });
      out.push(p);
    }
    return out;
  }

  // ไฟล์ car/*.jsonl จากตัวเชื่อมรถ บรรทัดละหนึ่งครั้งที่อ่าน บรรทัดเสียข้ามไป
  const CAR_KEYS = ['odo', 'soc', 'range', 'charging', 'plug', 'chargeMin', 'tireFL', 'tireFR', 'tireRL', 'tireRR', 'tempFL', 'tempFR', 'tempRL', 'tempRR', 'lock', 'ac', 'trunk', 'doorFL', 'doorFR', 'doorRL', 'doorRR', 'winFL', 'winFR', 'winRL', 'winRR'];
  function parseCar(text) {
    const out = [];
    for (const line of text.split('\n')) {
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (!d || !(d.t > 0) || !(d.read > 0)) continue;
      const s = { t: d.t, read: d.read, lat: coord(d.lat, 90), lng: coord(d.lng, 180) };
      if (s.lat === null || s.lng === null) s.lat = s.lng = null;
      for (const k of CAR_KEYS) s[k] = numOr(d[k]);
      out.push(s);
    }
    return out;
  }
  // ตัวอ่านรถแจ้งว่าอ่านได้ไหม problem ว่าง = ปกติ
  function parseHealth(text) {
    let d;
    try { d = JSON.parse(text); } catch { d = null; }
    return { problem: ['login', 'gwm'].includes(d?.problem) ? d.problem : '', since: d?.since > 0 ? +d.since : 0 };
  }
  const localStamp = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  // แบ่งไทม์ไลน์เป็นรายวัน ใหม่สุดก่อน ช่วงจอดข้ามคืนอยู่ในทุกวันที่จอด การขับนับในวันที่ถึง
  function carDays(timeline) {
    const days = new Map(), get = (k) => days.get(k) || days.set(k, { day: k, km: 0, socUsed: 0, driveMs: 0, items: [] }).get(k);
    timeline.forEach((x, i) => {
      if (x.type === 'drive') {
        const d = get(localStamp(x.to).slice(0, 10)), ms = x.to - x.from;
        // ช่วงที่ตัวเชื่อมไม่ได้อ่าน เวลาออกจริงไม่รู้ จึงไม่นับเป็นเวลาขับ
        const vague = ms > 18e5 && (!has(x.km) || x.km / (ms / 36e5) < 10);
        d.km += x.km ?? 0; d.socUsed += Math.max(0, x.socUsed ?? 0);
        if (!vague) d.driveMs += ms;
        d.items.push({ ...x, vague });
        return;
      }
      const a = localStamp(x.from).slice(0, 10), b = localStamp(x.to).slice(0, 10);
      for (let k = a; k <= b; k = shiftDay(k, 1)) get(k).items.push({ ...x, before: k > a, after: k < b, open: i === timeline.length - 1 });
    });
    return [...days.values()].sort((p, q) => (p.day < q.day ? 1 : -1));
  }
  const seenAt = (x) => Math.max(x.t, x.read ?? 0);
  const timeOf = (s) => new Date(s).getTime();
  // ช่วงที่แบตเพิ่มขึ้น (ชาร์จ) รวมช่วงติดกัน from = ครั้งสุดท้ายที่ยังเห็นค่าเดิม
  function carRises(samples, minGain = 3) {
    const list = samples.filter((x) => has(x.soc)).sort((a, b) => a.t - b.t || a.read - b.read), out = [];
    for (let i = 1; i < list.length; i++) {
      const p = list[i - 1], x = list[i], last = out[out.length - 1], going = last && last.end === p;
      if (x.soc < p.soc) continue;
      if (x.soc === p.soc) { if (going) last.end = x; continue; }
      if (going) Object.assign(last, { to: x.t, socTo: x.soc, end: x }), last.members.add(x);
      else out.push({ from: Math.min(seenAt(p), x.t), to: x.t, socFrom: p.soc, socTo: x.soc, lat: x.lat, lng: x.lng, odo: x.odo, prev: p, end: x, members: new Set([x]) });
    }
    return out.filter((r) => r.socTo - r.socFrom >= minGain);
  }
  // ไฟที่จ่ายเงินต่อแบต 1% วัดจากใบเสร็จที่รู้ % ก่อนและหลัง ไม่ต้องรู้ความจุแบตจริง
  function paidPerPercent(charges, pack = 58.3) {
    const b = batteryShare(charges, pack);
    return b && b.plausible ? { kwh: pack / b.share / 100, count: b.count } : { kwh: pack / 0.92 / 100, count: 0 };
  }
  // ชาร์จที่ยังไม่มีใบเสร็จ ใบที่ใส่เวลาคลาดแต่วันเดียวกันและปริมาณตรงกัน ถือว่าเป็นใบเดียวกัน
  function missingCharges(samples, charges, { minGain = 5, nearMs = 36e5 } = {}) {
    const per = paidPerPercent(charges).kwh;
    const rises = carRises(samples, minGain), used = new Set(), paired = new Set();
    // ใบหนึ่งใช้ได้ครั้งเดียว: จับคู่ที่เวลาตรงก่อน แล้วค่อยใช้ใบที่เหลือซึ่งปริมาณตรงแต่เวลาคลาด
    const pair = (fits) => {
      for (const j of rises) {
        if (paired.has(j)) continue;
        const gap = (c) => Math.max(j.from - timeOf(c.date), timeOf(c.date) - j.to, 0);
        const c = charges.filter((x) => !used.has(x) && fits(x, j, gap(x))).sort((x, y) => gap(x) - gap(y))[0];
        if (c) { used.add(c); paired.add(j); }
      }
    };
    pair((c, j, gap) => gap === 0);
    pair((c, j, gap) => gap <= nearMs);
    pair((c, j, gap) => gap <= 432e5 && has(c.kwh) && Math.abs(c.kwh / per - (j.socTo - j.socFrom)) <= 6);
    return rises.filter((j) => !paired.has(j)).map(({ end, members, prev, ...j }) => {
      const up = [...members], a = up[0], b = up[up.length - 1], hours = (b.t - a.t) / 36e5, gain = b.soc - a.soc;
      // รถขยับก่อนที่จะเห็นแบตเพิ่ม: จุดที่เห็นอาจไม่ใช่ที่ชาร์จ จึงไม่บอกตำแหน่ง
      const moved = (has(a.odo) && has(prev.odo) && a.odo - prev.odo >= 1) || (has(a.lat) && has(prev.lat) && metersBetween(prev, a) > 250);
      if (moved && a.charging !== 1 && a.plug !== 1) j.lat = j.lng = j.odo = null;
      // กำลังไฟวัดเฉพาะช่วงที่เห็นแบตขึ้นต่อเนื่อง เห็นครั้งเดียวบอกไม่ได้ว่าช้าหรือเร็ว
      const kw = gain >= 3 && hours > 0 ? ((gain / 100) * 58.3) / hours : null;
      const done = samples.some((s) => s.t >= b.t && (s.plug === 0 || (has(s.odo) && has(b.odo) && s.odo - b.odo >= 1) || seenAt(s) - b.t > 216e5));
      return { ...j, kw, kind: kw === null ? '' : kw <= AC_MAX ? 'AC' : 'DC', done };
    });
  }
  const AC_MAX = 13; // kW ชาร์จ AC ในรถไม่เกินราว 11 ส่วนตู้ DC เฉลี่ยสูงกว่านี้
  const chargeKind = (c) => (c.auto ? 'AC' : avgKw(c) === null ? '' : avgKw(c) <= AC_MAX ? 'AC' : 'DC');
  // ชาร์จบ้านไม่มีใบเสร็จ: สร้างรายการเองเมื่อรถชาร์จเสร็จที่สถานที่ที่ตั้งค่าไฟไว้ (place.rate)
  // id กับ updatedAt มาจากข้อมูลรถ ทุกเครื่องจึงได้รายการเดียวกัน และการลบหรือแก้ของผู้ใช้ใหม่กว่าเสมอ
  function homeCharges(samples, charges, places, tombs = [], { pack = 58.3, share = 0.9 } = {}) {
    const homes = places.filter((p) => p.rate > 0), r2 = (n) => Math.round(n * 100) / 100;
    if (!homes.length) return [];
    const gone = new Set(tombs.map((t) => t.id));
    return missingCharges(samples, charges.filter((c) => !c.auto), { minGain: 3 }).flatMap((j) => {
      const home = j.done && j.kind !== 'DC' && has(j.lat) && nearestPlace(homes, j), id = 'car-' + j.from, old = charges.find((c) => c.id === id);
      if (!home || gone.has('charges:' + id) || (old && (!old.auto || old.socAfter === j.socTo))) return [];
      const kwh = r2(((j.socTo - j.socFrom) / 100) * (pack / share));
      return [cleanCharge({ id, auto: true, date: localStamp(j.from), end: localStamp(j.to), provider: HOME, kwh, cost: r2(kwh * home.rate), odo: j.odo, socBefore: j.socFrom, socAfter: j.socTo, lat: j.lat, lng: j.lng, updatedAt: j.to })];
    });
  }
  const HOME = 'ชาร์จที่บ้าน';
  // ชื่อที่ชาร์จจากแผนที่ในเครื่อง [ชนิด e=ตู้ชาร์จ f=ปั๊ม s=ห้างร้าน, ชื่อ, ค่าย, lat, lng] ตู้ชาร์จมาก่อน
  function stationAt(stations, at, provider = '') {
    const same = (a, b) => a.slice(0, 3).toLowerCase() === b.slice(0, 3).toLowerCase();
    const near = (kind, max) => nearestPlace(stations.filter((s) => s[0] === kind && !(provider && s[2] && !same(provider, s[2]))).map(([, name, prov, lat, lng]) => ({ name, provider: prov, lat, lng })), at, max);
    const ev = near('e', 120), spot = [near('f', 120), near('s', 150)].filter(Boolean).sort((a, b) => metersBetween(a, at) - metersBetween(b, at))[0];
    return ev || spot ? { name: ev?.name || spot?.name || '', provider: ev?.provider || '' } : null;
  }
  // ใบเสร็จที่ไม่มีวันที่: หาครั้งที่รถชาร์จปริมาณใกล้กันและยังไม่มีใบ คืนเวลาเริ่มเมื่อมีครั้งเดียวที่เข้าข่าย
  function undatedCharge(samples, charges, kwh) {
    if (!(kwh > 0)) return null;
    const pct = kwh / paidPerPercent(charges).kwh, hit = missingCharges(samples, charges).filter((j) => Math.abs(j.socTo - j.socFrom - pct) <= 5);
    return hit.length === 1 ? localStamp(hit[0].from) : null;
  }
  // เลขไมล์ พิกัด และ % แบตของการชาร์จ จากช่วงที่รถจอดอยู่ตอนนั้น คืน null ถ้ายังไม่แน่ใจ
  function carFacts(c, timeline, samples, charges = []) {
    const start = timeOf(c.date), end = c.end ? timeOf(c.end) : null, M = 6e4;
    const i = timeline.findIndex((x) => x.type === 'stay' && start >= x.from - 10 * M && start <= x.to), x = timeline[i];
    if (!x || !has(x.odo)) return null;
    const open = i === timeline.length - 1, live = samples[samples.length - 1];
    if (open && live.charging === 1) return null; // ชาร์จ AC อาจนานทั้งคืน
    const next = Math.min(Infinity, ...charges.filter((o) => o.id !== c.id).map((o) => timeOf(o.date)).filter((t) => t > start));
    if (open && x.to < (end ?? start + 120 * M) + 20 * M) return null; // ยังชาร์จอยู่ รอให้จบก่อน
    const inside = samples.filter((s) => has(s.soc) && s.t >= x.from && seenAt(s) <= x.to).sort((a, b) => a.t - b.t || a.read - b.read);
    const before = inside.filter((s) => s.t <= start + 3 * M).pop();
    const limit = Math.min(next, end ? end + 40 * M : Infinity), after = Math.max(-1, ...inside.filter((s) => s.t > start && s.t <= limit).map((s) => s.soc));
    const out = { odo: x.odo, lat: x.lat, lng: x.lng, socBefore: null, socAfter: null };
    if (before && after > before.soc) {
      const ratio = has(c.kwh) ? ((after - before.soc) * paidPerPercent(charges).kwh) / c.kwh : 1;
      if (ratio > 0.75 && ratio < 1.25) { out.socBefore = before.soc; out.socAfter = after; } // ไม่ตรงกับ kWh แปลว่าเห็นไม่ครบช่วง
    }
    return out;
  }
  // ค่าชาร์จทั้งหมดหารเลขไมล์รวม ใช้ได้เมื่อบันทึกครบตั้งแต่ออกรถ
  // ถ้า kWh ต่อ 100 กม. ต่ำหรือสูงเกินรถไฟฟ้าทั่วไป แปลว่าใบเสร็จไม่ครบหรือรถวิ่งมาก่อนเริ่มจด จึงไม่ตอบ
  // จ่ายไฟส่วนที่แบตติดมาตอนรับรถไม่มีใบเสร็จ ถ้ารู้ % ตอนรับรถและตอนนี้ จะคิดไฟส่วนต่างด้วยราคาเฉลี่ย
  function lifetimeCost(charges, odo, { socStart = null, socNow = null, pack = 58.3 } = {}) {
    if (!(odo >= 500) || !charges.length || charges.some(isPending)) return null;
    const s = summarize(charges), drop = has(socStart) && has(socNow) ? socStart - socNow : 0;
    const free = drop * paidPerPercent(charges, pack).kwh, extra = free * (s.perKwh ?? 0), kwh100 = ((s.kwh + free) / odo) * 100;
    return kwh100 < 10 || kwh100 > 26 ? null : { km: odo, cost: s.cost, kwh: s.kwh, count: s.count, drop, free, extra, cashPerKm: s.cost / odo, perKm: (s.cost + extra) / odo, paidPer100: kwh100 };
  }
  // ค่าไฟต่อกิโลเมตรจากแบตที่ใช้จริง: %ที่ใช้ x kWh ที่จ่ายต่อ 1% x ราคาต่อ kWh หารด้วยระยะ
  // นับทุก % ที่ลดลงรวมตอนจอด ช่วงที่ตัวเชื่อมปิดจะใช้เมื่อสมเหตุผลเท่านั้น ไม่งั้นตัดทั้งระยะและไฟออก
  function carCost(samples, charges, { month = '', pack = 58.3 } = {}) {
    const list = samples.filter((x) => has(x.odo) && has(x.soc)).sort((a, b) => a.t - b.t || a.read - b.read);
    const rises = carRises(list), rising = new Set(rises.flatMap((r) => [...r.members])), per = paidPerPercent(charges, pack);
    let km = 0, pct = 0, lastT = 0;
    let runs = 1 + rises.filter((r) => !month || localStamp(r.to).slice(0, 7) === month).length; // ปัดเศษ % ได้ราว 1 ต่อช่วง
    for (let i = 1; i < list.length; i++) {
      const p = list[i - 1], x = list[i], d = x.odo - p.odo, drop = p.soc - x.soc;
      if (month && localStamp(x.t).slice(0, 7) !== month) continue;
      if (d < 0) continue;
      if (d === 0) { if (!rising.has(x)) pct += drop; continue; }
      let used = drop;
      if (rising.has(x) || x.t - seenAt(p) > 18e5) {
        used += charges.filter((c) => c.kwh > 0 && timeOf(c.date) > seenAt(p) && timeOf(c.date) <= x.t).reduce((a, c) => a + c.kwh / per.kwh, 0);
        if (d < 10 ? used < -2 || used > 8 : used / d < 0.12 || used / d > 0.6) { runs++; continue; }
      }
      km += d; pct += used; lastT = x.t;
    }
    if (km < 50 || pct < 10) return null;
    const recent = (from) => summarize(charges.filter((c) => timeOf(c.date) <= lastT && timeOf(c.date) >= from)).perKwh;
    const price = (month ? summarize(charges.filter((c) => monthOf(c) === month)).perKwh : null) ?? recent(lastT - 60 * 864e5) ?? summarize(charges).perKwh;
    return { km, pct, price, perPct: per.kwh, measured: per.count, error: runs / pct, kwhPer100: (pct * pack) / km, perKm: price === null ? null : (pct * per.kwh * price) / km, missingCost: 0, corrected: true, car: true };
  }
    // สถานที่ที่เคยจอด รวมจุดที่ห่างกันไม่เกิน nearM เรียงตามจำนวนครั้ง คืน at = ลำดับสถานที่ของแต่ละช่วงจอด
  function carPlaces(timeline, { minStayMin = 10, nearM = 250 } = {}) {
    const list = [], at = new Map();
    for (const x of timeline) {
      if (x.type !== 'stay' || !has(x.lat)) continue;
      let p = nearestPlace(list, x, nearM);
      if (!p) list.push(p = { lat: x.lat, lng: x.lng, count: 0, ms: 0, nights: 0, last: 0 });
      at.set(x, p);
      p.last = Math.max(p.last, x.to);
      p.ms += x.to - x.from;
      if (x.to - x.from >= minStayMin * 6e4 || x === timeline[timeline.length - 1]) p.count++;
      for (let d = new Date(x.from).setHours(3, 0, 0, 0); d <= x.to; d += 864e5) if (d >= x.from) p.nights++;
    }
    return { list: list.filter((p) => p.count).sort((a, b) => b.count - a.count || b.ms - a.ms), at };
  }
  // เส้นทางที่เคยขับ รวมเที่ยวที่ต้นทางและปลายทางเดียวกัน เก็บแนวของเที่ยวที่มีจุดละเอียดสุด
  function carRoutes(timeline, at) {
    const g = new Map(), avg = (r, k) => { const v = r.trips.map((t) => t[k]).filter(has); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    timeline.forEach((x, i) => {
      if (x.type !== 'drive' || x.path.length < 2) return;
      const a = at.get(timeline[i - 1]), b = at.get(timeline[i + 1]);
      if (!a || !b || (a === b && x.path.length < 4)) return;
      if (!g.has(a)) g.set(a, new Map());
      const r = g.get(a).get(b) || { from: a, to: b, trips: [], path: [], last: 0 };
      g.get(a).set(b, r);
      const ms = x.to - x.from, vague = ms > 18e5 && (!has(x.km) || x.km / (ms / 36e5) < 10);
      r.trips.push({ ms: vague ? null : ms, km: x.km, soc: x.socUsed });
      r.last = Math.max(r.last, x.to);
      if (x.path.length > r.path.length) r.path = x.path;
    });
    return [...g.values()].flatMap((m) => [...m.values()]).map((r) => ({ from: r.from, to: r.to, path: r.path, last: r.last, count: r.trips.length, ms: avg(r, 'ms'), km: avg(r, 'km'), soc: avg(r, 'soc') }))
      .sort((a, b) => b.count - a.count || b.last - a.last);
  }
  // จุดผ่านที่บอกรูปร่างเส้นทางได้มากสุด ไม่เกิน max จุด เรียงตามทาง
  function viaPoints(path, max = 3) {
    const keep = [0, path.length - 1];
    const off = (i, a, b) => {
      const k = Math.cos((path[i][0] * Math.PI) / 180), P = (j) => [path[j][1] * k, path[j][0]], [x, y] = P(i), [x1, y1] = P(a), [x2, y2] = P(b), dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L)) : 0;
      return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
    };
    while (keep.length < max + 2) {
      let best = -1, far = 0.002; // ราว 200 เมตร เบี่ยงน้อยกว่านี้ไม่ต้องบอก
      for (let s = 0; s + 1 < keep.length; s++) for (let i = keep[s] + 1; i < keep[s + 1]; i++) { const d = off(i, keep[s], keep[s + 1]); if (d > far) { far = d; best = i; } }
      if (best < 0) break;
      keep.push(best); keep.sort((a, b) => a - b);
    }
    return keep.slice(1, -1).map((i) => path[i]);
  }
  // ตำบลที่จุดศูนย์กลางใกล้สุด ใกล้เขตตำบลอาจคลาดไปตำบลข้างเคียง
  function nearestTambon(geo, at) {
    let best = null, min = 0.09;
    const k = Math.cos((at.lat * Math.PI) / 180);
    for (const [prov, amps] of Object.entries(geo)) for (const [amp, tams] of Object.entries(amps)) for (const [name, lat, lng] of tams) {
      const d = (lat - at.lat) ** 2 + ((lng - at.lng) * k) ** 2;
      if (d < min) { min = d; best = { tambon: name, amphoe: amp, province: prov }; }
    }
    return best && { ...best, label: best.province === 'กรุงเทพมหานคร' ? `แขวง${best.tambon} เขต${best.amphoe}` : `ต.${best.tambon} อ.${best.amphoe}` };
  }
  function nearestPlace(list, at, maxM = 200) {
    let best = null, min = maxM;
    if (has(at.lat)) for (const p of list) { const d = metersBetween(p, at); if (d <= min) { min = d; best = p; } }
    return best;
  }

  // ---------- วิเคราะห์การชาร์จ ----------
  const minutesOf = (c) => (c.end ? Math.round((Date.parse(c.end) - Date.parse(c.date)) / 6e4) : null);
  function avgKw(c) {
    const m = minutesOf(c);
    return m >= 3 && c.kwh > 0 ? c.kwh / (m / 60) : null;
  }
  const savedOf = (c) => (has(c.listPrice) && has(c.cost) && c.listPrice > c.cost ? c.listPrice - c.cost : 0);
  // กำลังไฟเฉลี่ยต่อสถานี เร็วไปช้า
  function speedRank(charges) {
    const g = new Map();
    for (const c of charges) {
      if (c.auto || avgKw(c) === null) continue;
      const name = c.station || c.provider;
      if (!name) continue;
      const k = JSON.stringify([c.provider, c.station]);
      const x = g.get(k) || { name, provider: c.provider, kwh: 0, min: 0, count: 0 };
      x.kwh += c.kwh; x.min += minutesOf(c); x.count++;
      g.set(k, x);
    }
    return [...g.values()].map((x) => ({ ...x, kw: x.kwh / (x.min / 60) })).sort((a, b) => b.kw - a.kw);
  }
  // ไฟที่ซื้อเข้าแบตกี่ส่วน ใช้เฉพาะครั้งที่แบตเพิ่มพอให้ % ที่ปัดเศษไม่ทำให้เพี้ยน
  function batteryShare(charges, packKwh) {
    const ok = charges.filter((c) => !c.auto && c.kwh > 0 && has(c.socBefore) && has(c.socAfter) && c.socAfter - c.socBefore >= 20);
    if (!ok.length) return null;
    const share = ok.reduce((a, c) => a + ((c.socAfter - c.socBefore) / 100) * packKwh, 0) / ok.reduce((a, c) => a + c.kwh, 0);
    return { share, count: ok.length, plausible: share >= 0.6 && share <= 1.05 };
  }

  // ---------- รายงาน ----------
  // ค่าประมาณก่อนมีเลขไมล์สองจุด: ไฟที่รถใช้ต่อ 100 กม. หารส่วนที่เข้าแบตจริง คูณราคาที่จ่ายจริง
  function estimatePerKm(charges, { carKwh100 = 15.35, share = 0.92 } = {}) {
    const rate = summarize(charges).perKwh;
    return rate === null ? null : { perKm: (carKwh100 / share / 100) * rate, kwhPer100: carKwh100 / share, rate };
  }
  // ถ้าทุกครั้งจ่ายเท่าค่ายที่ถูกสุด (ต้องเคยใช้อย่างน้อย minCount ครั้ง) จะประหยัดได้เท่าไร
  function cheapestSwitch(charges, minCount = 2) {
    const ranks = rankBy(charges, 'provider'), best = ranks.find((r) => r.count - r.pending >= minCount);
    if (!best || ranks.length < 2) return null;
    const save = charges.filter((c) => !isPending(c) && c.kwh > 0 && c.provider !== best.name)
      .reduce((a, c) => a + Math.max(0, c.cost - c.kwh * best.perKwh), 0);
    return save >= 1 ? { name: best.name, perKwh: best.perKwh, save } : null;
  }
  const BANDS = [['เช้า', 5, 11], ['กลางวัน', 11, 16], ['เย็น', 16, 21], ['กลางคืน', 21, 29]];
  function timeBands(charges) {
    return BANDS.map(([name, from, to]) => {
      const list = charges.filter((c) => { const h = +c.date.slice(11, 13); return (h < 5 ? h + 24 : h) >= from && (h < 5 ? h + 24 : h) < to; });
      return { name, from, to: to % 24, ...summarize(list) };
    });
  }
  function records(charges) {
    const full = charges.filter((c) => !isPending(c) && c.kwh > 0);
    const top = (list, f) => list.reduce((a, c) => (!a || f(c) > f(a) ? c : a), null);
    return {
      biggest: top(charges.filter((c) => c.kwh > 0), (c) => c.kwh),
      cheapest: top(full, (c) => -c.cost / c.kwh), priciest: top(full, (c) => c.cost / c.kwh),
      fastest: top(charges.filter((c) => avgKw(c) !== null), avgKw),
    };
  }
  // ---------- อ่านใบเสร็จ ----------
  const PROVIDER_PATTERNS = [
    [/\bMEA\b|การไฟฟ้านครหลวง/i, 'MEA EV'], [/\bPEA\b|volta\b|การไฟฟ้าส่วนภูมิภาค/i, 'PEA VOLTA'],
    [/\bEA\b|energy\s*absolute/i, 'EA Anywhere'], [/spark\s*ev|\bspark\b|\bSPK[A-Z]{3}/i, 'Spark EV'], [/i-?\s?green/i, 'iGreen+'],
    [/plu[zs]\b/i, 'EV Station PluZ'], [/elex\s?a|by\s?egat|referral\s*payment/i, 'Elexa'], [/\bsharge\b/i, 'SHARGE'],
  ];
  const MONTHS = [['ม\\.?\\s?ค', 'มกราคม', 'jan'], ['ก\\.?\\s?พ', 'กุมภาพันธ์', 'feb'], ['มี\\.?\\s?ค', 'มีนาคม', 'mar'], ['เม\\.?\\s?ย', 'เมษายน', 'apr'],
    ['พ\\.?\\s?ค', 'พฤษภาคม', 'may'], ['มิ\\.?\\s?ย', 'มิถุนายน', 'jun'], ['ก\\.?\\s?ค', 'กรกฎาคม', 'jul'], ['ส\\.?\\s?ค', 'สิงหาคม', 'aug'],
    ['ก\\.?\\s?ย', 'กันยายน', 'sep'], ['ต\\.?\\s?ค', 'ตุลาคม', 'oct'], ['พ\\.?\\s?ย', 'พฤศจิกายน', 'nov'], ['ธ\\.?\\s?ค', 'ธันวาคม', 'dec']]
    .map(([a, b, c]) => '(?:' + b + '|' + c + '[a-z]*|' + a + ')');
  const ANY_MONTH = '(' + MONTHS.join('|') + ')';
  // ท้ายตัวเลขต้องจบจริง ไม่งั้น regex จะถอยไปหยิบแค่ท่อนหน้าของเลข
  const NUM = '(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![\\d]|[.,]\\d)';

  function cleanOcr(text) {
    return String(text)
      .replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50))
      .replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/g, '$1\u0e33')
      .replace(/น้ามัน/g, 'น้ำมัน')
      .replace(/([\u0e48-\u0e4b])[\u0e48-\u0e4b]\u0e32/g, '$1\u0e33') // "น้้า" ที่ควรเป็น "น้ำ"
      .split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }
  const fullYear = (y) => (y >= 2400 ? y - 543 : y >= 100 ? y : y >= 60 ? y + 2500 - 543 : y + 2000);
  function validDay(y, m, d, today) {
    const t = new Date(Date.UTC(y, m - 1, d));
    if (y < 2015 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    const s = t.toISOString().slice(0, 10);
    return today && s > today ? null : s; // ใบเสร็จไม่ควรอยู่ในอนาคต
  }
  function findDay(line, today) {
    let m;
    if ((m = line.match(/(?<!\d)(2[05]\d\d)[-\/.](\d{1,2})[-\/.](\d{1,2})(?!\d)/))) return { day: validDay(fullYear(+m[1]), +m[2], +m[3], today), end: m.index + m[0].length };
    if ((m = line.match(/(?<!\d)(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})(?!\d)/))) return { day: validDay(fullYear(+m[3]), +m[2], +m[1], today), end: m.index + m[0].length };
    const mon = (s) => MONTHS.findIndex((p) => new RegExp('^' + p + '$', 'i').test(s)) + 1;
    if ((m = line.match(new RegExp('(?<!\\d)(\\d{1,2})\\s*' + ANY_MONTH + '\\.?,?\\s*(\\d{4}|\\d{2})(?!\\d)', 'i')))) return { day: validDay(fullYear(+m[3]), mon(m[2]), +m[1], today), end: m.index + m[0].length };
    if ((m = line.match(new RegExp(ANY_MONTH + '\\.?\\s*(\\d{1,2}),?\\s+(\\d{4})(?!\\d)', 'i')))) return { day: validDay(fullYear(+m[3]), mon(m[1]), +m[2], today), end: m.index + m[0].length };
    return null;
  }
  function findTime(s) {
    const m = s.match(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])\s*([ap]m)?/i) || s.match(/(?<![\d.])([01]?\d|2[0-3])\.([0-5]\d)()\s*น/);
    if (!m) return null;
    let h = +m[1];
    if (/pm/i.test(m[3] || '') && h < 12) h += 12;
    if (/am/i.test(m[3] || '') && h === 12) h = 0;
    return String(h).padStart(2, '0') + ':' + m[2];
  }

  function editDistance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // ชื่อที่อ่านเพี้ยนไม่เกิน 2 ตัว ให้ใช้ชื่อที่เคยบันทึก แต่เลขสาขาต้องตรงกัน
  function nearestStation(name, charges) {
    const flat = (s) => s.replace(/\s/g, '').toLowerCase(), digits = (s) => s.replace(/\D/g, ''), n = flat(name);
    if (n.length < 8) return name;
    const near = [...new Set(charges.map((c) => c.station).filter(Boolean))].filter((s) => digits(s) === digits(name))
      .map((s) => [editDistance(n, flat(s)), s]).filter((x) => x[0] <= 2).sort((a, b) => a[0] - b[0])[0];
    return near ? near[1] : name;
  }

  // แยกข้อมูลจากข้อความใบเสร็จ คืนเฉพาะสิ่งที่เจอ ผู้ใช้ต้องตรวจก่อนบันทึกเสมอ
  function parseReceipt(text, { today, charges = [] } = {}) {
    const lines = cleanOcr(text), out = {};
    const tight = lines.map((l) => l.replace(/\s/g, '').toLowerCase());
    const val = (s) => Number(s.replace(/,/g, ''));
    // บรรทัดถัดไปที่เป็นตัวเลขล้วน (ใบเสร็จที่วางค่าไว้ใต้ป้ายชื่อ)
    const numberBelow = (i) => {
      const m = (lines[i + 1] || '').match(new RegExp('^(?:฿|B|THB)?\\s*(' + NUM + ')\\s*(?:บาท|THB|Baht|฿|kWh|หน่วย)?$', 'i'));
      return m ? m[1] : null;
    };
    const RATE = /ต่อหน่วย|ต่อkwh|perkwh|perunit|\/kwh|\/หน่วย|ราคาต่อ|อัตรา|\brate|unitprice/;

    // พลังงาน
    const ENERGY = /พลังงาน|energy|kwh|ปริมาณไฟ|หน่วยไฟ/;
    const kwhs = [];
    lines.forEach((l, i) => {
      const labelled = /พลังงาน|energy|ปริมาณไฟ/.test(tight[i]) ? 1 : 0;
      for (const m of l.matchAll(new RegExp('(' + NUM + ')\\s*(?:k\\s?w\\.?\\s?h|หน่วย|units?\\b)', 'gi'))) kwhs.push([2 + labelled, val(m[1])]);
      if (ENERGY.test(tight[i]) && !RATE.test(tight[i])) {
        const same = l.match(new RegExp('(?:kWh|พลังงาน[^\\d]*|energy[^\\d]*)\\)?\\s*:?\\s*(' + NUM + ')(?!\\s*(?:บาท|THB|%))', 'i'));
        const s = same ? same[1] : numberBelow(i);
        if (s) kwhs.push([1 + labelled, val(s)]);
      }
    });
    const k = kwhs.filter((x) => x[1] > 0 && x[1] <= 200).sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    if (k) out.kwh = k[1];

    // ยอดเงิน ให้คะแนนตามป้ายชื่อ ยอดสุทธิมาก่อนยอดรวม แล้วค่อยเป็นตัวเลขที่มีหน่วยบาท
    const STRONG = /ยอดชำระ|สุทธิ|ทั้งสิ้น|ที่ชำระ|ชำระแล้ว|grandtotal|nettotal|netamount|totalamount|totalpaid|amountpaid|totalprice|totalcost/;
    const WEAK = /ยอดรวม|รวมเงิน|จำนวนเงิน|ค่าชาร์จ|ค่าบริการ|ค่าใช้จ่าย|ค่าไฟ|total|amount|payment|cost/;
    const SKIP = /ส่วนลด|ที่ก[ําำ]+หนด|ค่อนภาษี|discount|ก่อน|before|without|excl|credit|topup|referral|reference|refno|หมายเลข|co2|coupon|sub-?total|คงเหลือ|balance|พลังงาน|energy|เวลา|time|duration|เลขที่|point|คะแนน/;
    const money = [];
    lines.forEach((l, i) => {
      const t = tight[i];
      const taxLine = /vat|ภาษี|\btax/.test(t) && !/รวมภาษี|รวมvat|incl/.test(t);
      if (SKIP.test(t) || taxLine || RATE.test(t)) return;
      const nums = [...l.matchAll(new RegExp('(?<![\\d.,:\\/-])(' + NUM + ')(?![\\d:\\/-])(?!\\s*(?:k\\s?w|หน่วย|%|นาที|min|ชม|hr))', 'gi'))].map((m) => m[1]);
      const score = STRONG.test(t) ? 3 : WEAK.test(t) ? 2 : 0;
      if (score) {
        const s = nums.length ? nums[nums.length - 1] : numberBelow(i);
        if (s) money.push([score, s]);
      }
      for (const m of l.matchAll(new RegExp('(?:(?:฿|\\bB|THB)\\s*(' + NUM + ')|(' + NUM + ')\\s*(?:บาท|THB|Baht|฿))(?!\\s*(?:\\/|ต่อ|per))', 'gi'))) money.push([1, m[1] || m[2]]);
    });
    // ยอดที่มีแค่หน่วยบาทแต่ไม่มีป้าย เชื่อได้เมื่อเจอ kWh ด้วย ไม่งั้นอาจเป็นยอดเงินคงเหลือ
    const best = money.map(([s, n]) => [s, val(n), n]).filter((x) => x[1] > 0 && x[1] < 20000 && (x[0] > 1 || out.kwh)).sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    if (best) {
      out.cost = best[1];
      // ตัวอ่านมักเห็น ฿ เป็นเลข 8 ถ้าราคาต่อหน่วยเพี้ยนไปมากและตัดออกแล้วสมเหตุผล ให้ตัด
      if (/^8\d/.test(best[2])) {
        const cut = val(best[2].slice(1)), near = (x) => Math.abs(x - cut) < 0.02;
        const seen = lines.flatMap((l) => [...l.matchAll(/(?<![\d.,])(\d[\d,]*\.\d\d)(?!\d)/g)].map((m) => m[1])).filter((s) => s !== best[2]);
        // ไม่มี kWh ให้เทียบ: เชื่อเมื่อยอดเดียวกันโผล่แบบไม่มีเลข 8 หรือก่อนภาษี + ภาษี 7% ลงตัวพอดี
        const alts = seen.flatMap((s) => (/^8\d/.test(s) ? [val(s), val(s.slice(1))] : [val(s)]));
        const fits = alts.some(near) || alts.some((a) => near(Math.round(a * 107) / 100) && alts.some((v) => near(a + v)));
        if (fits || (out.kwh && out.cost / out.kwh > 30 && cut / out.kwh >= 2 && cut / out.kwh <= 30)) out.cost = cut;
      }
      out.cost = Math.round((out.cost + 1e-9) * 100) / 100;
    }

    // วันเวลา ใช้เวลาเริ่มชาร์จถ้ามี
    const days = lines.map((l, i) => ({ i, l, f: findDay(l, today) })).filter((x) => x.f && x.f.day);
    const d = days.find((x) => /เริ่ม|start|begin/.test(tight[x.i]) || /เริ่ม|start|begin/.test(tight[x.i - 1] || '')) || days[0];
    if (d) {
      out.day = d.f.day;
      const startLine = lines.findIndex((l, i) => /เริ่ม|start/.test(tight[i]) && findTime(l));
      const time = findTime(d.l.slice(d.f.end)) || (startLine >= 0 && findTime(lines[startLine])) || (/^(?:เวลา|time)?\s*:?\s*\d{1,2}[:.]\d\d/i.test(lines[d.i + 1] || '') && findTime(lines[d.i + 1]));
      if (time) out.time = time;
    }

    // เวลาจบ ใช้คิดกำลังไฟเฉลี่ย
    if (out.day && out.time) {
      const i = tight.findIndex((t, n) => (/ส[ิีึื]?้?นสุด|end|stop|finish/.test(t)) && !/แบต|battery|soc/.test(t) && findTime(lines[n]));
      if (i >= 0) {
        const f = findDay(lines[i], today), time = findTime(f ? lines[i].slice(f.end) : lines[i]);
        const end = time && (f && f.day ? f.day : out.day) + 'T' + time, start = out.day + 'T' + out.time;
        if (end && end > start && Date.parse(end) - Date.parse(start) < 864e5) out.end = end;
      }
      // "เริ่ม - สิ้นสุด 20:22:11 - 20:35:27" ในบรรทัดเดียว หรือบอกแค่ว่าใช้เวลากี่นาที
      const two = lines.map((l) => l.match(/(\d{1,2}:\d\d)(?::\d\d)?\s*[-–—]\s*(\d{1,2}:\d\d)(?::\d\d)?/)).find((m) => m && findTime(m[1]) === out.time);
      const spent = lines.map((l) => l.match(/(?:time\s*spent|charging\s*time|duration)\D*(?:(\d{1,2})\s*h\w*\s*)?(\d{1,3})\s*m/i)).find(Boolean);
      const plus = (min) => new Date(Date.parse(out.day + 'T' + out.time + 'Z') + min * 6e4).toISOString().slice(0, 16);
      if (two) { const t = findTime(two[2]), day = t < out.time ? shiftDay(out.day, 1) : out.day; if (t && t !== out.time) out.end = day + 'T' + t; }
      else if (!out.end && spent && !/successful|receipt/.test(tight.join(' '))) out.end = plus(60 * (+spent[1] || 0) + +spent[2]);
    }
    // ราคาก่อนลด
    if (out.cost) {
      const MONEY = new RegExp('(' + NUM + ')', 'g');
      for (let i = 0; i < lines.length; i++) {
        const nums = (lines[i].match(MONEY) || []).filter((s) => /\.\d\d/.test(s)).map(val), n = nums[nums.length - 1];
        if (!n) continue;
        if (/chargingprice|chargingfee|ราคาก่อนส่วนลด|ราคาเต็ม/.test(tight[i]) && n > out.cost && n < out.cost * 10) { out.listPrice = n; break; }
        if (/ส่วนลด|discount/.test(tight[i]) && n < 5000) { out.listPrice = Math.round((out.cost + n) * 100) / 100; break; }
      }
    }
    // เลขอ้างอิงและรหัสตู้
    const code = (re, min, digits) => {
      const i = tight.findIndex((t) => re.test(t));
      const m = i < 0 ? null : (lines[i].match(/[A-Z0-9][A-Z0-9-]{3,}/gi) || []).filter((s) => s.length >= min && (s.match(/\d/g) || []).length >= digits).pop();
      return m || '';
    };
    const ref = code(/referralpayment|refno|referenceno|receiptno|transaction(?:id|no)|เลขที่ใบเสร็จ|เลขที่รายการ|เลขที่อ้างอิง|หมายเลขอ้างอิง|refcode|^no\.?:/, 8, 4);
    if (ref) out.ref = ref;
    const box = code(/(?:รหัส|หมายเลข)(?:หัวชาร|เครื่องชาร|ตู้)|charger(?:id|no|code)|evseid/, 5, 1);
    if (box) out.charger = box;
    // ช่วงค่าไฟ ดูว่าหน่วยไฟไปอยู่ช่วงไหน
    const used2 = { on: 0, off: 0 };
    lines.forEach((l, i) => {
      const m = /^(off|on)?-?peak/.exec(tight[i]), e = l.match(new RegExp('(' + NUM + ')\\s*(?:k\\s?w\\.?\\s?h|หน่วย)', 'i'));
      if (m && e) used2[m[1] === 'off' ? 'off' : 'on'] += val(e[1]);
    });
    if (used2.on > 0 !== used2.off > 0) out.peak = used2.on > 0 ? 'on' : 'off';
    else if (!used2.on && !used2.off) {
      const fee = tight.filter((t) => /chargingfee|ค่าชาร์จ/.test(t)).join(' '), off = /off-?peak/.test(fee), on = /on-?peak/.test(fee);
      if (off !== on) out.peak = off ? 'off' : 'on';
    }

    // แบตก่อน–หลัง แบบช่วง เช่น 20% → 80% หรือแยกบรรทัดที่มีป้ายชื่อ
    const all = lines.join('\n');
    const soc = all.match(/(?<![\d.])(\d{1,3})\s*%[^\d\n]{1,6}(\d{1,3})\s*%/);
    if (soc && +soc[1] < +soc[2] && +soc[2] <= 100) { out.socBefore = +soc[1]; out.socAfter = +soc[2]; }
    else {
      const pct = (re) => {
        const i = tight.findIndex((t) => /แบต|battery|soc/.test(t) && re.test(t) && /(?<![\d.])\d{1,3}%/.test(t));
        return i < 0 ? null : +tight[i].match(/(?<![\d.])(\d{1,3})%/)[1];
      };
      const a = pct(/ก่อน|เริ่ม|start|before|initial/), b = pct(/สิ้นสุด|หลัง|end|after|final/);
      if (a !== null && a <= 100) out.socBefore = a;
      if (b !== null && b <= 100 && b >= (a ?? 0)) out.socAfter = b;
    }

    // ค่ายและสถานี เทียบกับที่เคยบันทึกก่อน
    const flat = tight.join('\n');
    const known = charges.filter((c) => c.station && c.station.length >= 3 && flat.includes(c.station.replace(/\s/g, '').toLowerCase())).sort((a, b) => b.station.length - a.station.length);
    const hit = PROVIDER_PATTERNS.map(([re, name]) => ({ name, at: all.search(re) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0];
    const used = charges.find((c) => c.provider && c.provider.length >= 3 && flat.includes(c.provider.replace(/\s/g, '').toLowerCase()));
    // บางค่ายมีชื่อแค่ในโลโก้ จึงดูจากรูปแบบใบเสร็จ
    const layout = /refcode:?[a-z]{2}-\d{6}-\d{6}-/.test(flat) ? 'EV Station PluZ' : /chargingfee/.test(flat) && /totalwithoutvat7%|parkingfee\(forcharging\)/.test(flat) ? 'MEA EV' : '';
    const named = hit ? hit.name : used ? used.provider : layout || known[0]?.provider;
    // ใช้ชื่อแบบที่เคยบันทึกไว้ เช่น "MEA" กับ "MEA EV" จะได้ไม่แยกเป็นสองค่าย
    const plain = (s) => s.replace(/\s|ev$/gi, '').toLowerCase();
    const provider = named && ([...charges].reverse().find((c) => c.provider && plain(c.provider) === plain(named))?.provider || named);
    if (provider) out.provider = provider;
    const st = known.find((c) => !provider || c.provider === provider);
    if (st) out.station = st.station;
    else {
      const okName = (s) => s.length >= 2 && s.length <= 80 && /[A-Za-zก-ฮ]{2}/.test(s);
      const LABEL = /^(?:start|end|kwh|charg|payment|total|energy|date|time|วัน|เวลา|เริ่ม|สิ้นสุด|พลังงาน|หน่วย|ยอด|ราคา|ค่า|แบต|หัวชาร์จ|ตู้|รหัส|หมายเลข)/i;
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^(?:ชื่อ\s?)?(?:สถานี(?:\s?ชาร์จ)?|(?:charging\s)?station(?:\s?name)?|location|สถานที่)(?:\s*:\s*|\s+|$)(.*)$/i);
        if (!m) continue;
        let name = m[1].trim(), next = lines[i + 1] || '';
        if (!name) name = next;
        // ชื่อยาวที่ตัดลงบรรทัดถัดไป: บรรทัดนั้นเป็นไทยล้วนกับเลขสาขา ไม่ใช่ป้ายชื่ออื่น
        else if (/^[ก-๛][ก-๛\s.()]*\d{0,3}$/.test(next) && next.length <= 40 && !LABEL.test(next)) name += ' ' + next;
        if (okName(name)) { out.station = name; break; }
      }
      if (!out.station) {
        // PluZ: โลโก้หน้าชื่อถูกอ่านเป็นตัวอักษรแปลก ๆ ตัดทิ้งแล้วใส่ชื่อเต็ม
        const ptt = lines.find((l) => /สเต\s?ชั่?น\s*\S{3}/.test(l)), bill = tight.findIndex((t) => /^billfrom:?$/.test(t)), top = tight.findIndex((t) => /summary$/.test(t));
        if (ptt) out.station = 'พีทีที สเตชั่น ' + ptt.replace(/^.*?สเต\s?ชั่?น\s*/, '').trim();
        else if (bill >= 0 && okName(lines[bill + 1] || '')) out.station = lines[bill + 1];
        else if (top >= 0 && top < 4 && findDay(lines[top + 2] || '', today) && okName(lines[top + 1])) out.station = lines[top + 1].replace(/\s+[^\s\d]{1,2}$/, '');
      }
      if (!out.station) {
        const line = lines.find((l) => /^(?:สถานีบริการ|ปั๊ม)/.test(l) && okName(l)) || lines.find((l) => /^(?:ต\.|ตำบล|แขวง).*(?:อ\.|อำเภอ|เขต|จ\.|จังหวัด)/.test(l) && okName(l));
        if (line) out.station = line;
      }
      if (out.station) out.station = nearestStation(out.station, charges);
    }
    return out;
  }

  function niceTicks(max) {
    if (!(max > 0)) return [0, 1];
    const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
    const out = [0];
    while (out[out.length - 1] < max - 1e-9) out.push(+(out.length * step).toFixed(6));
    return out;
  }

  return { has, monthOf, byDate, isPending, parseNum, shiftMonth, shiftDay, summarize, distanceStats, monthlySeries, rankBy, frequentPlaces, currentOdo, odoConflict, toCSV, parseBackup, parseSync, syncText, mergeSync, findDuplicate, metersBetween, carTimeline, parseCar, parseHealth, localStamp, carDays, carRises, missingCharges, carFacts, undatedCharge, paidPerPercent, chargeKind, homeCharges, stationAt, HOME, lifetimeCost, carCost, carPlaces, carRoutes, viaPoints, nearestTambon, nearestPlace, minutesOf, avgKw, savedOf, speedRank, batteryShare, estimatePerKm, cheapestSwitch, timeBands, records, KINDS, lastDay, nightsOf, visitOrder, trips, landmarks, visitsCSV, parseReceipt, niceTicks };
});
