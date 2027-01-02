const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

let n = 0;
const ch = (date, o = {}) => ({ id: 'c' + n++, date: date + 'T10:00', provider: 'EA', station: '', note: '', kwh: null, cost: null, odo: null, socBefore: null, socAfter: null, ...o });

test('ราคาต่อ kWh ไม่เอารายการที่กรอกไม่ครบมาเฉลี่ย', () => {
  const s = C.summarize([ch('2027-01-01', { kwh: 10, cost: 70 }), ch('2027-01-02', { cost: 500 })]);
  assert.equal(s.cost, 570);
  assert.equal(s.perKwh, 7);
  assert.equal(s.pending, 1);
});

test('บาท/กม. ไม่นับค่าชาร์จของรายการตั้งต้น', () => {
  const d = C.distanceStats([
    ch('2027-01-01', { odo: 1000, cost: 999, kwh: 50 }),
    ch('2027-01-05', { cost: 100, kwh: 15 }),
    ch('2027-01-09', { odo: 1400, cost: 200, kwh: 45 }),
  ]);
  assert.equal(d.km, 400);
  assert.equal(d.perKm, 0.75);
  assert.equal(d.kwhPer100, 15);
});

test('บาท/กม. รายเดือนต่อจากเลขไมล์เดือนก่อน', () => {
  const list = [ch('2026-12-30', { odo: 1000, cost: 500 }), ch('2027-01-05', { odo: 1200, cost: 100 })];
  assert.equal(C.distanceStats(list, { month: '2027-01' }).perKm, 0.5);
  assert.equal(C.distanceStats(list, { month: '2026-12' }), null);
});

test('บาท/กม. ไม่เดาเมื่อขาดค่าใช้จ่าย', () => {
  const d = C.distanceStats([ch('2027-01-01', { odo: 1 }), ch('2027-01-02', { odo: 101 })]);
  assert.equal(d.perKm, null);
  assert.equal(d.missingCost, 1);
});

test('เลื่อนเดือนข้ามปี และกราฟเติมเดือนว่าง', () => {
  assert.equal(C.shiftMonth('2027-01', -1), '2026-12');
  assert.equal(C.shiftMonth('2026-12', 1), '2027-01');
  const s = C.monthlySeries([ch('2026-11-01', { cost: 5 })], '2027-01', 3);
  assert.deepEqual(s.map((x) => [x.month, x.cost]), [['2026-11', 5], ['2026-12', 0], ['2027-01', 0]]);
});

test('จัดอันดับถูกไปแพง และแยกสถานีชื่อซ้ำต่างค่าย', () => {
  const r = C.rankBy([
    ch('2027-01-01', { provider: 'A', station: 'X', kwh: 10, cost: 80 }),
    ch('2027-01-02', { provider: 'B', station: 'X', kwh: 10, cost: 60 }),
    ch('2027-01-03', { provider: 'C', station: 'Y', cost: 60 }),
  ], 'station');
  assert.deepEqual(r.map((x) => x.provider), ['B', 'A']);
});

test('เตือนเลขไมล์ที่ขัดกับรายการอื่น', () => {
  const list = [ch('2027-01-01', { odo: 1000 }), ch('2027-01-10', { odo: 2000 })];
  assert.equal(C.odoConflict(list, ch('2027-01-05', { odo: 900 })).kind, 'low');
  assert.equal(C.odoConflict(list, ch('2027-01-05', { odo: 2100 })).kind, 'high');
  assert.equal(C.odoConflict(list, ch('2027-01-05', { odo: 1500 })), null);
});

test('CSV มี BOM, ใส่เครื่องหมายคำพูด และกันสูตร', () => {
  const csv = C.toCSV([ch('2027-01-01', { station: 'A, "B"', note: '=1+1', kwh: 10, cost: 75 })]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"A, ""B"""'));
  assert.ok(csv.includes("'=1+1"));
  assert.ok(csv.includes(',7.5,'));
});

test('ไฟล์สำรอง: ปฏิเสธไฟล์อื่นและตัดข้อมูลผิดรูป', () => {
  assert.throws(() => C.parseBackup('{"charges":[]}'));
  const b = C.parseBackup(JSON.stringify({
    app: 'ora5-charge-log', charges: [ch('2027-01-01', { kwh: -5, cost: 3 }), { id: 'x', date: 'bad' }],
    receipts: [{ id: 'z', data: 'javascript:1' }],
  }));
  assert.equal(b.charges.length, 1);
  assert.equal(b.charges[0].kwh, null);
  assert.equal(b.skipped, 1);
  assert.equal(b.receipts.length, 0);
});

test('แปลงตัวเลขและสเกลแกน', () => {
  assert.equal(C.parseNum('1,234.5'), 1234.5);
  assert.equal(C.parseNum(''), null);
  assert.equal(C.parseNum('0'), 0);
  assert.deepEqual(C.niceTicks(1800), [0, 500, 1000, 1500, 2000]);
});

const visit = (date, o = {}) => ({ id: 'v' + n++, name: 'X', kind: 'sight', date, endDate: '', trip: '', note: '', cost: null, odo: null, lat: null, lng: null, ...o });

test('ทริปรวมค่าที่พักกับค่าชาร์จในช่วงวันเดียวกัน', () => {
  const [t] = C.trips([
    visit('2027-01-02', { trip: 'T', cost: 100 }),
    visit('2027-01-02', { trip: 'T', kind: 'stay', endDate: '2027-01-04', cost: 2000 }),
    visit('2027-01-03', { cost: 999 }),
  ], [
    ch('2027-01-01', { cost: 500, odo: 900 }), ch('2027-01-02', { cost: 200, odo: 1000 }),
    ch('2027-01-04', { cost: 300, odo: 1400 }), ch('2027-01-05', { cost: 500, odo: 1500 }),
  ]);
  assert.deepEqual([t.start, t.end, t.nights, t.spent, t.chargeCost, t.total, t.km], ['2027-01-02', '2027-01-04', 2, 2100, 500, 2600, 400]);
});

test('สถานที่เดิมรวมเป็นแห่งเดียวและค้นจากบันทึกได้', () => {
  const v = [visit('2026-01-01', { name: 'เขาใหญ่', note: 'หมอก' }), visit('2027-01-01', { name: 'เขาใหญ่ ' }), visit('2026-05-01', { name: 'หัวหิน' })];
  const l = C.landmarks(v, 'หมอก');
  assert.equal(l.length, 1);
  assert.equal(l[0].count, 2);
  assert.equal(l[0].last.date, '2027-01-01');
});

test('ไฟล์สำรองเก็บการเดินทางครบ และทิ้งรูปที่ไม่ใช่รูป', () => {
  const v = visit('2027-01-01', { lat: 14.4, lng: 101.3 });
  const b = C.parseBackup(JSON.stringify({ app: 'ora5-charge-log', charges: [], visits: [v, { id: 'q' }], photos: [{ id: v.id, data: ['data:image/jpeg;base64,AAAA', 'http://x'] }] }));
  assert.equal(b.visits[0].lat, 14.4);
  assert.equal(b.visits[0].photoCount, 1);
  assert.equal(b.skipped, 1);
});

const R = (t, charges) => C.parseReceipt(t, { today: '2027-01-01', charges });

test('ใบเสร็จไทย: เลือกยอดสุทธิ ไม่ใช่ VAT หรือราคาต่อหน่วย', () => {
  const r = R('EA Anywhere\nสถานี ปตท. บางนา\nวันที่ 15/12/2569 14:32\nพลังงานที่ชาร์จ 32.65 kWh\nราคาต่อหน่วย 7.50 บาท/kWh\nราคาก่อน VAT 228.86 บาท\nVAT 7% 16.02 บาท\nยอดชําระทั้งสิ้น 244.88 บาท');
  assert.deepEqual(r, { kwh: 32.65, cost: 244.88, day: '2026-12-15', time: '14:32', provider: 'EA Anywhere', station: 'ปตท. บางนา' });
});
test('ใบเสร็จอังกฤษ: MEA ไม่ถูกมองเป็น EA และใช้เวลาเริ่ม', () => {
  const r = R('MEA EV\nEnd time 02 Dec 2026 09:58\nStart time 02 Dec 2026 09:15\nTotal Energy 28.40 kWh\nSOC 22% - 74%\nPrice per kWh 7.20 THB\nTotal amount THB 204.48');
  assert.deepEqual([r.provider, r.time, r.kwh, r.cost, r.socBefore, r.socAfter], ['MEA EV', '09:15', 28.4, 204.48, 22, 74]);
});
test('ค่าอยู่ใต้ป้าย และเลข ฿ ที่ถูกอ่านเป็น 8', () => {
  const r = R('จำนวนเงินที่ชำระ\n189.00 บาท\nพลังงานไฟฟ้า (kWh)\n27.000\nเลขที่รายการ 20261209004512');
  assert.deepEqual([r.cost, r.kwh, r.day], [189, 27, undefined]);
  assert.equal(R('พลังงาน 41.2 kWh\nยอดชำระ 8312.50').cost, 312.5);
});
test('วันที่: ปีไทยย่อ เดือนไทย และไม่รับวันในอนาคตหรือวันที่ไม่มีจริง', () => {
  assert.equal(R('3 ธ.ค. 69 18.05 น.').day, '2026-12-03');
  assert.equal(R('3 ธ.ค. 69 18.05 น.').time, '18:05');
  assert.equal(R('5 มิ.ย. 2569').day, '2026-06-05');
  assert.equal(R('31/02/2026').day, undefined);
  assert.equal(R('01/05/2027').day, undefined);
});
test('จำสถานีที่เคยใช้ และข้อความที่ไม่ใช่ใบเสร็จไม่ได้ค่ามั่ว', () => {
  const r = R('ปั๊ม ปตท พระราม 9 สาขา 2', [ch('2026-12-01', { provider: 'เจ้าใหม่', station: 'พระราม 9' })]);
  assert.deepEqual([r.provider, r.station], ['เจ้าใหม่', 'พระราม 9']);
  assert.deepEqual(R('สวัสดีปีใหม่ 2570'), {});
});

// รูปแบบข้อความถอดจากใบเสร็จจริง แต่เปลี่ยนตัวเลข วันที่ และสถานที่แล้ว
test('EleXA: หักส่วนลดแล้ว ไม่หยิบเลขอ้างอิง และต่อชื่อสถานีสองบรรทัด', () => {
  const t = '๑เอมค\nReferral Payment   10301690101000001\nno.\nCharging Station   สถานีบริการน้้ามัน PT\nตัวอย่าภง 3\nStart Charging   05 Nov 2026 08:10\nEnd Charging   05 Nov 2026 08:30\nKWh   20.5000 kWh\nCharging price   153.75 baht\nPayment Method   My Credit\nTotal   103.75 baht';
  const a = R(t);
  assert.deepEqual([a.provider, a.cost, a.kwh, a.day, a.time, a.station], ['Elexa', 103.75, 20.5, '2026-11-05', '08:10', 'สถานีบริการน้ำมัน PT ตัวอย่าภง 3']);
  assert.deepEqual([a.end, a.listPrice, a.ref], ['2026-11-05T08:30', 153.75, '10301690101000001']);
  const old = (s) => [ch('2026-10-01', { provider: 'Elexa', station: s })];
  assert.equal(R(t, old('สถานีบริการน้ำมัน PT ตัวอย่าง 3')).station, 'สถานีบริการน้ำมัน PT ตัวอย่าง 3');
  assert.match(R(t, old('สถานีบริการน้ำมัน PT ตัวอย่าง 7')).station, /3$/);
});
test('PEA: แบตแยกบรรทัด ปัดเศษสตางค์ และไม่ใช้ราคาต่อหน่วย', () => {
  const r = R('รหัสหัวชาร์จ : T00\n00:30:00  20.123 kWh @8118.726\nเวลาในการชาร์จ หน่วยที่ได้รับ ค่าบริการ\nวันเวลาเริ่มการชาร์จ 2026-11-02 10:20:50\nวันเวลาสิ้นสุดการชาร์จ 2026-11-02 10:50:01\nแบตเตอรี่ก่อนชาร์จ 40%\nแบตเตอรี่สิ้นสุดชาธ์จ 75%\nกําลังไฟฟ้า 50 kW\nวิธีการสั่งชาร์จ VOLTA Mobile app\nอัตราค่าใช้บริการ 5.9 บาท/หน่วย\nPeak 0 หน่วย 0บาท\nOff-Peak 20.123 หน่วย 118.726 บาท');
  assert.deepEqual(r, { kwh: 20.123, cost: 118.73, day: '2026-11-02', time: '10:20', end: '2026-11-02T10:50', peak: 'off', socBefore: 40, socAfter: 75, provider: 'PEA VOLTA' });
});
test('หน้าโปรไฟล์ที่มียอดเครดิตไม่ถูกมองเป็นใบเสร็จ', () => {
  assert.deepEqual(R('Total Green Charged 0.0000 KWH\nReduce CO, 38.3897 KgCO,\n: 100.24 baht\nMy Credit\nTop Up'), {});
});

test('Spark: เวลาจบที่สระเพี้ยน รหัสตู้ และช่วง On-peak', () => {
  const a = R('หมายเลขเครื่องชาร์จ SPKTESTJCD009\nเวลาเริ่มต้น 10/11/2026, 13:28:41\nเวลาทีสืนสุด 10/11/2026, 13:43:32\nหน่วยพลังงานทีชาร์จแล้ว 20.00 kWh\nOn-peak 7.90 20.00 kWh B158.00\nOff-peak 7.90 0.00 kWh Bo\nยอดรวมทังสิน 8158.00');
  assert.deepEqual([a.end, a.charger, a.peak, a.cost, a.provider], ['2026-11-10T13:43', 'SPKTESTJCD009', 'on', 158, 'Spark EV']);
});
test('กำลังไฟเฉลี่ย ส่วนลด และสัดส่วนไฟเข้าแบต', () => {
  const c = ch('2026-12-01', { end: '2026-12-01T10:30', kwh: 25, cost: 100, listPrice: 150, socBefore: 50, socAfter: 90, station: 'S' });
  assert.equal(C.avgKw(c), 50);
  assert.equal(C.savedOf(c), 50);
  assert.equal(C.speedRank([c, ch('2026-12-02', { kwh: 9 })]).length, 1);
  assert.equal(C.batteryShare([c], 58.3).share.toFixed(3), '0.933');
  assert.equal(C.batteryShare([ch('2026-12-01', { kwh: 5, socBefore: 50, socAfter: 58 })], 58.3), null);
});
const sy = (o) => ({ charges: [], visits: [], tombs: [], ...o });
test('ซิงก์: แก้ล่าสุดชนะ ไม่มีข้อมูลหายเมื่อสองเครื่องเพิ่มคนละรายการ', () => {
  const a = { ...ch('2026-12-01'), id: 'a', cost: 1, updatedAt: 10 }, b = { ...ch('2026-12-02'), id: 'b', updatedAt: 5 };
  const remote = C.parseSync(C.syncText(sy({ charges: [{ ...a, cost: 2, updatedAt: 20 }] })));
  const m = C.mergeSync(sy({ charges: [a, b, { ...b, id: 'demo-1' }] }), remote);
  assert.deepEqual(m.charges.map((x) => [x.id, x.cost]), [['a', 2], ['b', null]]);
  assert.deepEqual(m.toLocal.charges.map((x) => x.id), ['a']);
  const again = C.mergeSync(sy({ charges: m.charges }), C.parseSync(C.syncText(m)));
  assert.equal(C.syncText(again), C.syncText(m));
  assert.equal(again.toLocal.charges.length, 0);
});
test('ซิงก์: การลบไปถึงอีกเครื่อง แต่แก้หลังลบจะกลับมา', () => {
  const a = { ...ch('2026-12-01'), id: 'a', updatedAt: 10 };
  const m = C.mergeSync(sy({ charges: [a] }), sy({ tombs: [{ id: 'charges:a', at: 15 }] }));
  assert.deepEqual([m.charges.length, m.toLocal.del], [0, [['charges', 'a']]]);
  assert.equal(C.mergeSync(sy({ charges: [{ ...a, updatedAt: 16 }] }), sy({ tombs: [{ id: 'charges:a', at: 15 }] })).charges.length, 1);
});
test('ซิงก์: เครื่องใหม่ที่ว่างเปล่าดึงข้อมูลกลับ ไม่ลบของเดิม', () => {
  const a = { ...ch('2026-12-01'), id: 'a', updatedAt: 10 };
  const m = C.mergeSync(sy(), C.parseSync(C.syncText(sy({ charges: [a] }))));
  assert.deepEqual([m.charges.length, m.toLocal.charges.length], [1, 1]);
  assert.throws(() => C.parseSync('{"app":"x"}'));
});

test('ใบซ้ำ: แน่ใจเมื่อเลขอ้างอิงหรือเวลา+ยอด+kWh ตรง นอกนั้นแค่สงสัย', () => {
  const a = { ...ch('2026-12-01', { cost: 100, kwh: 20 }), ref: 'R1' };
  const f = (o) => C.findDuplicate([a], { id: undefined, date: '2026-12-05T10:00', cost: null, kwh: null, ref: '', ...o })?.sure;
  assert.equal(f({ ref: 'R1' }), true);
  assert.equal(f({ date: a.date, cost: 100, kwh: 20 }), true);
  assert.equal(f({ date: '2026-12-01T18:00', cost: 100, kwh: 20 }), false);
  assert.equal(f({ cost: 100, kwh: 20 }), undefined);
  assert.equal(C.findDuplicate([a], a), null);
});

const od = (date, odo, soc = null) => ({ id: 'o' + n++, date: date + 'T08:00', odo, soc, updatedAt: 1 });
test('บาท/กม. จากเลขไมล์ที่จดเอง ชดเชย % แบต', () => {
  // แบต 50 kWh ไม่มีการสูญเสีย: ซื้อ 20 kWh และแบตลดอีก 20% (10 kWh) = ใช้จริง 30 kWh ใน 200 กม.
  const list = [ch('2027-01-02', { kwh: 20, cost: 100 })], odos = [od('2027-01-01', 1000, 80), od('2027-01-03', 1200, 60)];
  const d = C.distanceStats(list, { odos, pack: 50, share: 1 });
  assert.deepEqual([d.km, d.perKm, d.kwhPer100, d.corrected], [200, 0.75, 15, true]);
});
test('บาท/กม. ระหว่างจดสองครั้งที่ยังไม่ชาร์จ ใช้ราคาไฟเฉลี่ยที่เคยจ่าย', () => {
  const list = [ch('2026-12-01', { kwh: 10, cost: 60 })];
  const d = C.distanceStats(list, { odos: [od('2027-01-01', 1000, 80), od('2027-01-02', 1100, 50)], pack: 50, share: 1 });
  assert.equal(d.perKm, 0.9);
});
test('ไม่มี % แบต: ไม่ใช้เลขไมล์ที่จดเองเป็นจุดจบ', () => {
  assert.equal(C.distanceStats([ch('2026-12-01', { kwh: 10, cost: 60 })], { odos: [od('2027-01-01', 1000), od('2027-01-02', 1100)] }), null);
  const d = C.distanceStats([ch('2027-01-02', { kwh: 15, cost: 75, odo: 1100 })], { odos: [od('2027-01-01', 1000), od('2027-01-03', 1300)] });
  assert.deepEqual([d.km, d.perKm, d.corrected], [100, 0.75, false]);
});
test('ซิงก์เลขไมล์ที่จด และไฟล์เก่าที่ยังไม่มีก็อ่านได้', () => {
  const a = od('2027-01-01', 1000, 80);
  const m = C.mergeSync(sy({ odos: [a] }), C.parseSync('{"app":"ora5-sync","version":1,"charges":[],"visits":[],"tombs":[]}'));
  assert.deepEqual(C.parseSync(C.syncText(m)).odos, [a]);
});

test('ประวัติรถ: จอดที่ไหนนานเท่าไร ขับกี่กิโล และไม่นับติดไฟแดงเป็นจอด', () => {
  const T = (h, m = 0) => Date.UTC(2027, 0, 1, h, m), home = { lat: 13.7, lng: 100.5 }, work = { lat: 13.8, lng: 100.6 };
  const tl = C.carTimeline([
    { t: T(7), read: T(7, 55), odo: 1000, soc: 80, ...home },
    { t: T(8, 5), read: T(8, 5), odo: 1006, soc: 78, lat: 13.75, lng: 100.55 },
    { t: T(8, 30), read: T(8, 31), odo: 1020, soc: 75, ...work },
    { t: T(17), read: T(17, 2), odo: 1020, soc: 90, ...work },
    { t: T(18), read: T(18), odo: 1040, soc: 85, ...home },
  ]);
  assert.deepEqual(tl.map((x) => x.type), ['stay', 'drive', 'stay', 'drive', 'stay']);
  assert.deepEqual([tl[1].km, tl[1].socUsed, tl[1].from, tl[1].to], [20, 5, T(7, 55), T(8, 30)]);
  assert.deepEqual([tl[2].from, tl[2].to, tl[2].socFrom, tl[2].socTo], [T(8, 30), T(17, 2), 75, 90]);
  assert.deepEqual(C.carTimeline([]), []);
});

test('ค่าประมาณต่อกิโลเมตรใช้ราคาที่จ่ายจริง', () => {
  assert.equal(C.estimatePerKm([ch('2027-01-01')]), null);
  const e = C.estimatePerKm([ch('2027-01-01', { kwh: 10, cost: 70 })], { carKwh100: 15, share: 0.75 });
  assert.equal(e.kwhPer100, 20);
  assert.ok(Math.abs(e.perKm - 1.4) < 1e-9);
});

test('ค่ายถูกสุด ไม่นับค่ายที่เคยใช้ครั้งเดียว และไม่นับครั้งที่ถูกกว่าอยู่แล้ว', () => {
  const list = [ch('2027-01-01', { provider: 'A', kwh: 10, cost: 50 }), ch('2027-01-02', { provider: 'A', kwh: 10, cost: 50 }),
    ch('2027-01-03', { provider: 'B', kwh: 10, cost: 80 }), ch('2027-01-04', { provider: 'C', kwh: 10, cost: 10 })];
  assert.deepEqual(C.cheapestSwitch(list), { name: 'A', perKwh: 5, save: 30 });
  assert.equal(C.cheapestSwitch(list.slice(0, 2)), null);
});

test('ช่วงเวลา: หลังเที่ยงคืนเป็นกลางคืน และทุกครั้งอยู่ช่วงเดียว', () => {
  const at = (h) => ({ ...ch('2027-01-01'), date: `2027-01-01T${h}:30` });
  const all = Array.from({ length: 24 }, (_, h) => at(String(h).padStart(2, '0')));
  assert.deepEqual(C.timeBands(all).map((b) => b.count), [6, 5, 5, 8]);
});

const T = (s) => new Date(s).getTime();
const car = (s, o = {}) => ({ t: T(s), read: T(s), odo: 100, soc: 80, lat: 14, lng: 100, ...o });

test('ข้อมูลรถ: ข้ามบรรทัดเสียและค่าผิดชนิด', () => {
  const r = C.parseCar('{"t":1,"read":2,"odo":"x","soc":50,"lat":14,"lng":100}\nเสีย\n{"read":2}\n{"t":3,"read":4,"lat":999,"lng":1}');
  assert.equal(r.length, 2);
  assert.equal(r[0].odo, null);
  assert.equal(r[0].soc, 50);
  assert.equal(r[1].lng, null);
});

test('รายวัน: จอดข้ามคืนอยู่ทั้งสองวัน การขับนับวันที่ถึง', () => {
  const d = C.carDays(C.carTimeline([car('2027-01-01T07:00'), car('2027-01-01T07:30'), car('2027-01-01T08:00', { odo: 120, soc: 75, lat: 14.2 }),
    car('2027-01-02T09:00', { odo: 120, soc: 75, lat: 14.2 }), car('2027-01-02T09:30', { odo: 140, soc: 70 })]));
  assert.deepEqual(d.map((x) => [x.day, x.km, x.socUsed]), [['2027-01-02', 20, 5], ['2027-01-01', 20, 5]]);
  const night = d[1].items.at(-1), morning = d[0].items[0];
  assert.ok(night.after && !night.before && morning.before && !morning.after);
  assert.ok(d[0].items.at(-1).open);
  assert.equal(d[1].driveMs, 18e5);
});

test('รายวัน: ตัวเชื่อมปิดไปนาน ไม่อ้างว่าขับตลอดช่วงนั้น', () => {
  const d = C.carDays(C.carTimeline([car('2027-01-01T07:00'), car('2027-01-01T17:00', { odo: 120, lat: 14.2 })]));
  assert.equal(d[0].driveMs, 0);
  assert.equal(d[0].km, 20);
  assert.ok(d[0].items.find((x) => x.type === 'drive').vague);
});

test('แบตเพิ่มโดยไม่มีใบเสร็จ', () => {
  const s = [car('2027-01-01T07:00', { soc: 40 }), car('2027-01-01T07:10', { soc: 60 }), car('2027-01-01T07:20', { soc: 80 }), car('2027-01-01T09:00', { soc: 70 }), car('2027-01-01T09:10', { soc: 72 })];
  const m = C.missingCharges(s, []);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].socFrom, m[0].socTo], [40, 80]);
  assert.equal(C.missingCharges(s, [{ ...ch('2027-01-01'), date: '2027-01-01T07:05' }]).length, 0);
});

test('ชื่อสถานที่ในเครื่อง: ตำบลใกล้สุด นอกประเทศไม่เดา', () => {
  const geo = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '../geo.json'), 'utf8'));
  assert.match(C.nearestTambon(geo, { lat: 13.7516, lng: 100.4927 }).label, /^แขวง.+ เขตพระนคร$/);
  assert.equal(C.nearestTambon(geo, { lat: 35.68, lng: 139.76 }), null);
  assert.equal(C.nearestPlace([{ name: 'บ้าน', lat: 14, lng: 100 }], { lat: 14.001, lng: 100 }).name, 'บ้าน');
  assert.equal(C.nearestPlace([{ name: 'บ้าน', lat: 14, lng: 100 }], { lat: 14.01, lng: 100 }), null);
});

test('ซิงก์ชื่อสถานที่ และการลบชื่อ', () => {
  const base = { charges: [], visits: [], odos: [], tombs: [] }, p = { id: 'p1', name: 'บ้าน', lat: 14, lng: 100, updatedAt: 5 };
  const r = C.parseSync(C.syncText(C.mergeSync({ ...base, places: [p] }, base)));
  assert.deepEqual(r.places, [p]);
  assert.deepEqual(C.mergeSync({ ...base, places: [p] }, { ...r, tombs: [{ id: 'places:p1', at: 9 }] }).toLocal.del, [['places', 'p1']]);
});

const M = require('../map.js');
const trip = () => [car('2027-01-01T07:00'), car('2027-01-01T07:30'), car('2027-01-01T07:40', { odo: 105, lat: 14.05 }), car('2027-01-01T07:50', { odo: 110, lat: 14.1, lng: 100.1 }), car('2027-01-01T08:00', { odo: 120, soc: 75, lat: 14.2 }),
  car('2027-01-01T17:00', { odo: 120, soc: 75, lat: 14.2 }), car('2027-01-01T17:30', { odo: 140, soc: 70 }), car('2027-01-02T07:30', { odo: 140, soc: 70 }), car('2027-01-02T08:00', { odo: 160, soc: 65, lat: 14.2 }), car('2027-01-02T09:00', { odo: 160, soc: 65, lat: 14.2 })];

test('สถานที่: รวมจุดเดิม นับครั้งและคืน', () => {
  const { list } = C.carPlaces(C.carTimeline(trip()));
  assert.deepEqual(list.map((p) => [p.lat, p.count, p.nights]), [[14, 2, 1], [14.2, 2, 0]]);
});

test('เส้นทาง: ไปกับกลับแยกกัน เที่ยวซ้ำรวมกัน และเก็บแนวที่ละเอียดสุด', () => {
  const tl = C.carTimeline(trip()), r = C.carRoutes(tl, C.carPlaces(tl).at);
  assert.deepEqual(r.map((x) => [x.from.lat, x.to.lat, x.count, x.km]), [[14, 14.2, 2, 20], [14.2, 14, 1, 20]]);
  assert.deepEqual(r[0].path, [[14, 100], [14.05, 100], [14.1, 100.1], [14.2, 100]]);
});

test('จุดผ่าน: เลือกจุดเลี้ยว เรียงตามทาง ไม่เกินที่กำหนด ทางตรงไม่ต้องมี', () => {
  assert.deepEqual(C.viaPoints([[14, 100], [14.1, 100], [14.2, 100]]), []);
  assert.deepEqual(C.viaPoints([[14, 100], [14.1, 100], [14.1, 100.1], [14.2, 100.1]], 2), [[14.1, 100], [14.1, 100.1]]);
  assert.ok(C.viaPoints(Array.from({ length: 50 }, (_, i) => [14 + i / 100, 100 + (i % 2) / 10])).length === 3);
});

test('แผนที่: จุดศูนย์กลางทุกตำบลอยู่ในอำเภอของตัวเอง', () => {
  const fs = require('node:fs'), at = (f) => JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '..', f), 'utf8'));
  const map = M.decode(at('map.json'));
  assert.equal(map.districts.length, 928);
  for (const [p, amps] of Object.entries(at('geo.json'))) for (const [a, list] of Object.entries(amps)) for (const [, lat, lng] of list) {
    const d = M.districtAt(map, lat, lng);
    assert.ok(d && d.province === p && d.amphoe === a, `${p} ${a}`);
  }
  assert.equal(M.visited(map, [[13.7516, 100.4927], [13.7517, 100.4927], [18.788, 98.985], [35, 139]]).size, 2);
});

test('ใบเสร็จ MEA แบบ units: ฿ ถูกอ่านเป็น 8 และชื่อสถานีไม่มีป้าย', () => {
  const r = C.parseReceipt('Receipt detail\nPayment Successful\n20 Dec 2026, 08:10\nNo.: R-111122223333\nBill from\nCJ Test 9\nSome Road\nItem Price\n12.5000 units (kWh)\nCharging Fee • Off-peak 93.75\n(B87.5000/unit)\nTotal 893.75\nVat (7%) B6.13\nTotal without VAT 7% B87.62', { today: '2027-01-01' });
  assert.deepEqual([r.cost, r.kwh, r.station, r.provider, r.peak, r.ref], [93.75, 12.5, 'CJ Test 9', 'MEA EV', 'off', 'R-111122223333']);
});

test('฿ เป็น 8 โดยไม่มี kWh: เชื่อเมื่อมียอดอื่นยืนยัน ไม่งั้นไม่แตะยอดจริง', () => {
  const p = (t) => C.parseReceipt(t, { today: '2027-01-01' }).cost;
  assert.equal(p('Charging Fee 93.75\nTotal 893.75'), 93.75);
  assert.equal(p('Total 8100.00\nVat (7%) 86.54\nbefore tax 893.46'), 100);
  assert.equal(p('Total 850.00'), 850);
});

test('ใบเสร็จหน้า Summary: ชื่อสถานีบนสุด และเวลาจบจากเวลาที่ใช้', () => {
  const r = C.parseReceipt('Summary\nCJ Test 12 ร\n16 Dec 2026 @ 07:27\nCompleted\nTime Spent 20m\nEnergy 20.0000 kWh\nCharging Fee (Unit)\nOff-Peak 20.0000 kWh B150.00\nParking Fee (For Charging)\nTotal B150.00', { today: '2027-01-01', charges: [{ provider: 'MEA' }] });
  assert.deepEqual([r.station, r.end, r.provider], ['CJ Test 12', '2026-12-16T07:47', 'MEA']);
});

test('ใบเสร็จ PluZ: ชื่อปั๊ม เวลาจบ และไม่เอาวงเงินที่กำหนดเป็นยอด', () => {
  const r = C.parseReceipt('Ref code : WK-261220-202208-00001-A-100001\nSv WAR สเตชั่น บจ.ทดสอบ (ขาเข้า)\nวันที่ 20 ธ.ค. 69\nค่าชาร์จต่อครั้งที่กําหนด ฿3,000.00\nระยะเวลาเริ่ม - สิ้นสุด 23:50:11 - 00:05:27 น.\nพลังงานที่ได้รับทั้งหมด 20.000 kWh\nค่าชาร์จประจุ 8150.00', { today: '2027-01-01' });
  assert.deepEqual([r.cost, r.station, r.provider, r.end], [150, 'พีทีที สเตชั่น บจ.ทดสอบ (ขาเข้า)', 'EV Station PluZ', '2026-12-21T00:05']);
});

// จำลองรถ: ใช้ไฟจริงที่รู้ค่า ตัวเชื่อมอ่านทุก 5 นาทีและปัด % เป็นจำนวนเต็ม
function drive({ days, kwh100, gap }) {
  const pack = 58, loss = 0.9, price = 7, samples = [], charges = [];
  let odo = 1000, soc = 80, t = T('2027-02-01T00:00'), paid = 0;
  const step = (km, add = 0) => { t += 3e5; odo += km; soc += (add * 100) / pack - (km * kwh100) / pack - 0.0005; if (!gap || !gap(t)) samples.push({ t, read: t, odo: Math.floor(odo), soc: Math.round(soc), lat: 14, lng: 100 }); };
  for (let d = 0; d < days; d++) {
    for (let i = 0; i < 84; i++) step(0);
    for (let i = 0; i < 9; i++) step(5);
    for (let i = 0; i < 90; i++) step(0);
    for (let i = 0; i < 9; i++) step(5);
    const dc = d % 2, n = soc < 55 ? Math.round(((85 - soc) * pack) / 100 / (dc ? 4 : 0.5)) : 0, from = Math.round(soc), at = t;
    for (let i = 0; i < n; i++) step(0, dc ? 4 : 0.5);
    if (n) { const k = (n * (dc ? 4 : 0.5)) / loss; paid += k; charges.push({ ...ch('2027-02-01', { kwh: k, cost: k * price }), date: C.localStamp(at + 6e4), socBefore: from, socAfter: Math.round(soc) }); }
  }
  return { samples, charges, truth: (kwh100 / 100 / loss) * price, km: odo - 1000 };
}
test('บาท/กม. จากรถ: ใกล้ค่าจริงแม้ % แบตปัดเศษ ชาร์จช้าเร็วปนกัน', () => {
  const s = drive({ days: 10, kwh100: 15 }), r = C.carCost(s.samples, s.charges);
  assert.ok(Math.abs(r.perKm / s.truth - 1) < 0.04, `${r.perKm} ${s.truth}`);
  assert.ok(Math.abs(r.km - s.km) < 2);
  assert.ok(r.error < 0.06, String(r.error));
});
test('บาท/กม. จากรถ: ตัวเชื่อมปิดบางช่วงและใบเสร็จหาย ก็ไม่เพี้ยน', () => {
  const s = drive({ days: 14, kwh100: 17, gap: (t) => new Date(t).getDate() % 4 === 0 });
  const r = C.carCost(s.samples, s.charges.filter((_, i) => i !== 2));
  assert.ok(Math.abs(r.perKm / s.truth - 1) < 0.07, `${r.perKm} ${s.truth}`);
});
test('ข้อมูลรถน้อยไป ยังไม่ตอบตัวเลข', () => {
  assert.equal(C.carCost([car('2027-01-01T07:00'), car('2027-01-01T08:00', { odo: 120, soc: 75 })], [ch('2027-01-01', { kwh: 10, cost: 70 })]), null);
});

test('เติมข้อมูลการชาร์จจากรถ: รอให้ชาร์จจบ และไม่เติม % ที่ขัดกับ kWh', () => {
  const s = [car('2027-01-01T07:00', { soc: 90 }), car('2027-01-01T09:00', { odo: 150, soc: 40, lat: 14.5 }), car('2027-01-01T09:20', { odo: 150, soc: 60, lat: 14.5 }), car('2027-01-01T09:35', { odo: 150, soc: 80, lat: 14.5 })];
  const c = { ...ch('2027-01-01', { kwh: 25.4 }), date: '2027-01-01T09:05', end: '2027-01-01T09:34' };
  assert.equal(C.carFacts(c, C.carTimeline(s), s), null);
  s.push(car('2027-01-01T11:00', { odo: 190, soc: 65, lat: 14.9 }));
  assert.deepEqual(C.carFacts(c, C.carTimeline(s), s), { odo: 150, lat: 14.5, lng: 100, socBefore: 40, socAfter: 80 });
  assert.equal(C.carFacts({ ...c, kwh: 10 }, C.carTimeline(s), s).socAfter, null);
  assert.equal(C.carFacts({ ...c, date: '2026-12-30T09:05' }, C.carTimeline(s), s), null);
  assert.equal(C.undatedCharge(s, [], 25.4), '2027-01-01T09:00');
  assert.equal(C.undatedCharge(s, [], 9), null);
});

test('ค่าชาร์จรวมหารเลขไมล์: ไม่ตอบถ้าใบเสร็จน่าจะไม่ครบ', () => {
  const list = [ch('2027-01-01', { kwh: 150, cost: 1000 }), ch('2027-01-02', { kwh: 130, cost: 900 })];
  assert.equal(C.lifetimeCost(list, 2000).perKm, 0.95);
  assert.equal(C.lifetimeCost(list, 20000), null);
  assert.equal(C.lifetimeCost([...list, ch('2027-01-03', { kwh: 20 })], 2000), null);
  assert.equal(C.lifetimeCost(list, null), null);
});

const ramp = (from, n, stepMin, soc, step, extra = {}) => Array.from({ length: n }, (_, i) => {
  const t = new Date(from).getTime() + i * stepMin * 6e4;
  return { t, read: t, odo: 100, soc: soc + i * step, lat: 14, lng: 100, charging: 1, plug: 1, ...extra };
});
const off = (from, soc, extra = {}) => ({ t: new Date(from).getTime(), read: new Date(from).getTime(), odo: 100, soc, lat: 14, lng: 100, charging: 0, plug: 0, ...extra });

test('ชาร์จบ้าน: สร้างเองครั้งเดียวเมื่อถอดสาย ลบแล้วไม่กลับมา', () => {
  const home = [{ id: 'h', name: 'บ้าน', lat: 14, lng: 100, rate: 4 }];
  const s = [off('2027-01-01T20:00', 40), ...ramp('2027-01-01T20:10', 41, 10, 40, 1)];
  assert.deepEqual(C.homeCharges(s, [], home), []); // ยังเสียบอยู่
  s.push(off('2027-01-02T07:00', 80));
  const [c, ...rest] = C.homeCharges(s, [], home);
  assert.equal(rest.length, 0);
  assert.deepEqual([c.provider, c.auto, c.socBefore, c.socAfter, c.kwh, c.cost, c.odo], ['ชาร์จที่บ้าน', true, 40, 80, 25.91, 103.64, 100]);
  assert.deepEqual(C.homeCharges(s, [c], home), []);
  assert.deepEqual(C.homeCharges(s, [{ ...c, auto: undefined, cost: 90 }], home), []);
  assert.deepEqual(C.homeCharges(s, [], home, [{ id: 'charges:' + c.id, at: 1 }]), []);
  assert.deepEqual(C.homeCharges(s, [], [{ ...home[0], rate: undefined }]), []);
  assert.equal(C.parseBackup(JSON.stringify({ app: 'ora5-charge-log', charges: [c], receipts: [] })).charges[0].auto, true);
  assert.equal(C.batteryShare([c], 58.3), null);
  assert.equal(C.missingCharges(s, [c]).length, 0);
});

test('แยก AC กับ DC และไม่เดาที่ชาร์จเมื่อรถขยับไปแล้ว', () => {
  const dc = [off('2027-01-01T09:00', 30), ...ramp('2027-01-01T09:05', 6, 5, 32, 8), off('2027-01-01T09:40', 72)];
  assert.equal(C.missingCharges(dc, [])[0].kind, 'DC');
  const ac = [off('2027-01-01T09:00', 30), ...ramp('2027-01-01T09:05', 20, 10, 31, 1), off('2027-01-01T13:00', 50)];
  assert.equal(C.missingCharges(ac, [])[0].kind, 'AC');
  const gap = C.missingCharges([off('2027-01-01T09:00', 30), off('2027-01-01T13:00', 80, { odo: 130, lat: 14.2 })], [])[0];
  assert.deepEqual([gap.lat, gap.kind], [null, '']);
});

test('ชื่อที่ชาร์จจากแผนที่ในเครื่อง', () => {
  const map = [['e', '', 'Elexa', 14, 100], ['f', 'ปั๊ม PT', '', 14.0003, 100], ['s', 'ห้างไกล', '', 14.01, 100]];
  assert.deepEqual(C.stationAt(map, { lat: 14, lng: 100 }), { name: 'ปั๊ม PT', provider: 'Elexa' });
  assert.equal(C.stationAt(map, { lat: 14, lng: 100 }, 'Spark EV').provider, '');
  assert.equal(C.stationAt(map, { lat: 15, lng: 100 }), null);
});

test('แบตตอนรับรถ: คิดไฟที่ใช้ไปโดยไม่มีใบเสร็จ', () => {
  const list = [ch('2027-01-01', { kwh: 280, cost: 1960 })], r = C.lifetimeCost(list, 2000, { socStart: 95, socNow: 62 });
  assert.equal(r.cashPerKm, 0.98);
  assert.ok(Math.abs(r.perKm - (1960 + 33 * 58.3 / 0.92 / 100 * 7) / 2000) < 1e-9);
});

test('ใบเสร็จหนึ่งใบกลบการชาร์จได้ครั้งเดียว', () => {
  const s = [off('2027-01-01T09:00', 30), ...ramp('2027-01-01T09:05', 6, 5, 32, 8), off('2027-01-01T09:40', 72), off('2027-01-01T13:00', 30, { odo: 200 }), ...ramp('2027-01-01T13:05', 6, 5, 32, 8, { odo: 200 }), off('2027-01-01T13:40', 72, { odo: 200 })];
  const c = { ...ch('2027-01-01', { kwh: 26.6, cost: 190 }), date: '2027-01-01T09:04' };
  const left = C.missingCharges(s, [c]);
  assert.deepEqual(left.map((x) => x.odo), [200]);
  assert.equal(C.missingCharges(s, [c, { ...c, id: 'z', date: '2027-01-01T18:00' }]).length, 0);
});

test('สลับมือถือที่ต่อรถกลางทาง: นับเป็นเที่ยวเดิม และอ่านซ้ำจากสองเครื่องไม่ทำให้เพี้ยน', () => {
  const T = (h, m = 0) => Date.UTC(2027, 0, 1, h, m), at = (h, m, odo, lat) => ({ t: T(h, m), read: T(h, m), odo, soc: 80, lat, lng: 100.5 });
  const trip = [at(7, 50, 1000, 13.7), at(8, 0, 1000, 13.7), at(8, 15, 1010, 13.8), at(8, 17, 1010, 13.8), at(8, 21, 1010, 13.8), at(8, 40, 1030, 13.95), at(9, 0, 1030, 13.95)];
  const tl = C.carTimeline(trip);
  assert.deepEqual(tl.map((x) => x.type), ['stay', 'drive', 'stay']);
  assert.deepEqual([tl[1].km, tl[1].from, tl[1].to, tl[1].path.length], [30, T(8), T(8, 40), 3]);
  assert.deepEqual(C.carTimeline([...trip, ...trip.slice(2, 5).map((x) => ({ ...x, read: x.read + 3e4 }))]), tl);
});

test('สถานะตัวอ่านรถ: รับเฉพาะค่าที่รู้จัก ไฟล์เสียนับเป็นปกติ', () => {
  assert.deepEqual(C.parseHealth('{"problem":"login","since":5}'), { problem: 'login', since: 5 });
  assert.deepEqual(C.parseHealth('{"problem":"<b>","since":"x"}'), { problem: '', since: 0 });
  assert.deepEqual(C.parseHealth('เสีย'), { problem: '', since: 0 });
});
