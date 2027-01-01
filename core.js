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
      for (const m of l.matchAll(new RegExp('(' + NUM + ')\\s*(?:k\\s?w\\.?\\s?h|หน่วย)', 'gi'))) kwhs.push([2 + labelled, val(m[1])]);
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
    const SKIP = /ส่วนลด|discount|ก่อน|before|without|excl|credit|topup|referral|reference|refno|หมายเลข|co2|coupon|sub-?total|คงเหลือ|balance|พลังงาน|energy|เวลา|time|duration|เลขที่|point|คะแนน/;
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
      if (out.kwh && out.cost / out.kwh > 30 && /^8\d/.test(best[2])) {
        const cut = val(best[2].slice(1));
        if (cut / out.kwh >= 2 && cut / out.kwh <= 30) out.cost = cut;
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
    const provider = hit ? hit.name : used ? used.provider : known[0]?.provider;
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

  return { has, monthOf, byDate, isPending, parseNum, shiftMonth, summarize, distanceStats, monthlySeries, rankBy, frequentPlaces, currentOdo, odoConflict, addMonths, maintStatus, toCSV, parseBackup, KINDS, lastDay, nightsOf, visitOrder, trips, landmarks, visitsCSV, parseReceipt, niceTicks };
});
