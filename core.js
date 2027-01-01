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

  // ค่าใช้จ่ายต่อกิโลเมตร: การชาร์จแต่ละครั้งเติมพลังงานที่ใช้ไปตั้งแต่ครั้งก่อน
  // จึงนับระยะจากเลขไมล์ตั้งต้นถึงล่าสุด และไม่นับค่าชาร์จของรายการตั้งต้น
  // ถ้าระบุเดือน จุดตั้งต้นคือเลขไมล์ล่าสุดก่อนเดือนนั้น (ถ้ามี)
  function distanceStats(charges, month) {
    const all = [...charges].sort(byDate);
    const odo = all.map((c, i) => ({ c, i })).filter((x) => has(x.c.odo));
    const inScope = month ? odo.filter((x) => monthOf(x.c) === month) : odo;
    if (!inScope.length) return null;
    const end = inScope[inScope.length - 1];
    const before = month ? odo.filter((x) => monthOf(x.c) < month) : [];
    const start = before.length ? before[before.length - 1] : inScope[0];
    const km = end.c.odo - start.c.odo;
    if (km <= 0) return null;
    const used = all.slice(start.i + 1, end.i + 1);
    const sum = (k) => (used.every((c) => has(c[k])) ? used.reduce((a, c) => a + c[k], 0) : null);
    const cost = sum('cost'), kwh = sum('kwh');
    return {
      km,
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

  function currentOdo(charges, maint) {
    const v = [...charges.map((c) => c.odo), ...maint.map((m) => m.lastKm)].filter(has);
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

  function addMonths(ymd, n) {
    const [y, m, d] = ymd.split('-').map(Number);
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
  }

  const SOON_KM = 1000, SOON_DAYS = 14;
  function maintStatus(item, odo, today) {
    const kmLeft = has(item.everyKm) && has(item.lastKm) && has(odo) ? item.lastKm + item.everyKm - odo : null;
    const due = has(item.everyMonths) && item.lastDate ? addMonths(item.lastDate, item.everyMonths) : null;
    const daysLeft = due ? Math.round((Date.parse(due) - Date.parse(today)) / 864e5) : null;
    let state = 'ok';
    if (kmLeft === null && daysLeft === null) state = 'unset';
    else if ((has(kmLeft) && kmLeft <= 0) || (has(daysLeft) && daysLeft <= 0)) state = 'due';
    else if ((has(kmLeft) && kmLeft <= SOON_KM) || (has(daysLeft) && daysLeft <= SOON_DAYS)) state = 'soon';
    return { state, kmLeft, daysLeft };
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
    const head = ['วันที่', 'เวลา', 'ค่าย', 'สถานี', 'พลังงาน (kWh)', 'ค่าใช้จ่าย (บาท)', 'บาท/kWh', 'เลขไมล์ (กม.)', 'แบตก่อน (%)', 'แบตหลัง (%)', 'หมายเหตุ'];
    const rows = [...charges].sort(byDate).map((c) => [
      c.date.slice(0, 10), c.date.slice(11, 16), c.provider, c.station, c.kwh, c.cost,
      !isPending(c) && c.kwh > 0 ? Number((c.cost / c.kwh).toFixed(2)) : null,
      c.odo, c.socBefore, c.socAfter, c.note,
    ]);
    return csvText([head, ...rows]);
  }

  // ---------- การเดินทาง ----------
  const KINDS = { sight: 'ที่เที่ยว', stay: 'ที่พัก', food: 'ร้านอาหาร', stop: 'จุดแวะ', other: 'อื่น ๆ' };
  const lastDay = (v) => (v.kind === 'stay' && v.endDate > v.date ? v.endDate : v.date);
  const nightsOf = (v) => (v.kind === 'stay' ? Math.round((Date.parse(lastDay(v)) - Date.parse(v.date)) / 864e5) : 0);
  const visitOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

  // ทริป = บันทึกที่ใช้ชื่อทริปเดียวกัน ค่าชาร์จนับจากการชาร์จที่อยู่ในช่วงวันของทริป
  function trips(visits, charges) {
    const g = new Map();
    for (const v of visits) if (v.trip) g.set(v.trip, [...(g.get(v.trip) || []), v]);
    return [...g].map(([name, list]) => {
      list.sort(visitOrder);
      const start = list[0].date;
      const end = list.map(lastDay).sort().at(-1);
      const during = charges.filter((c) => c.date.slice(0, 10) >= start && c.date.slice(0, 10) <= end);
      const odo = [...during, ...list].map((x) => x.odo).filter(has);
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

  // ตรวจไฟล์สำรองก่อนนำเข้า รับเฉพาะฟิลด์ที่รู้จัก
  function parseBackup(text) {
    const d = JSON.parse(text);
    if (!d || d.app !== 'ora5-charge-log' || !Array.isArray(d.charges)) throw new Error('ไม่ใช่ไฟล์สำรองของแอปนี้');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const str = (v) => (typeof v === 'string' ? v : '');
    const okId = (v) => typeof v === 'string' && v !== '';
    const receipts = (Array.isArray(d.receipts) ? d.receipts : []).filter(
      (r) => r && okId(r.id) && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(r.data)
    ).map((r) => ({ id: r.id, data: r.data }));
    const withImg = new Set(receipts.map((r) => r.id));
    const charges = d.charges
      .filter((c) => c && okId(c.id) && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(c.date))
      .map((c) => ({
        id: c.id, date: c.date, provider: str(c.provider), station: str(c.station), note: str(c.note),
        kwh: num(c.kwh), cost: num(c.cost), odo: num(c.odo), socBefore: num(c.socBefore), socAfter: num(c.socAfter),
        hasReceipt: withImg.has(c.id),
      }));
    const maint = (Array.isArray(d.maint) ? d.maint : []).filter((m) => m && okId(m.id) && str(m.name)).map((m) => ({
      id: m.id, name: m.name, everyKm: num(m.everyKm), everyMonths: num(m.everyMonths), lastKm: num(m.lastKm),
      lastDate: /^\d{4}-\d\d-\d\d$/.test(m.lastDate) ? m.lastDate : '',
    }));
    const isImg = (s) => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
    const day = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : '');
    const coord = (v, max) => (typeof v === 'number' && Math.abs(v) <= max ? v : null);
    const photos = (Array.isArray(d.photos) ? d.photos : []).filter((p) => p && okId(p.id) && Array.isArray(p.data))
      .map((p) => ({ id: p.id, data: p.data.filter(isImg) }));
    const photoCount = new Map(photos.map((p) => [p.id, p.data.length]));
    const rawVisits = Array.isArray(d.visits) ? d.visits : [];
    const visits = rawVisits.filter((v) => v && okId(v.id) && str(v.name) && day(v.date)).map((v) => ({
      id: v.id, name: v.name, kind: Object.hasOwn(KINDS, v.kind) ? v.kind : 'other', date: v.date, endDate: day(v.endDate),
      trip: str(v.trip), note: str(v.note), cost: num(v.cost), odo: num(v.odo), lat: coord(v.lat, 90), lng: coord(v.lng, 180),
      thumb: isImg(v.thumb) ? v.thumb : '', photoCount: photoCount.get(v.id) || 0,
    }));
    return { charges, maint, receipts, visits, photos, skipped: d.charges.length - charges.length + rawVisits.length - visits.length };
  }

  function niceTicks(max) {
    if (!(max > 0)) return [0, 1];
    const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
    const out = [0];
    while (out[out.length - 1] < max - 1e-9) out.push(+(out.length * step).toFixed(6));
    return out;
  }

  return { has, monthOf, byDate, isPending, parseNum, shiftMonth, summarize, distanceStats, monthlySeries, rankBy, frequentPlaces, currentOdo, odoConflict, addMonths, maintStatus, toCSV, parseBackup, KINDS, lastDay, nightsOf, visitOrder, trips, landmarks, visitsCSV, niceTicks };
});
