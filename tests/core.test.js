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
  assert.equal(C.distanceStats(list, '2027-01').perKm, 0.5);
  assert.equal(C.distanceStats(list, '2026-12'), null);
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

test('สถานะบำรุงรักษาตามกม.และเวลา', () => {
  const m = { everyKm: 10000, everyMonths: 6, lastKm: 5000, lastDate: '2026-08-31' };
  assert.equal(C.addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(C.maintStatus(m, 9000, '2027-01-01').state, 'ok');
  assert.equal(C.maintStatus(m, 14500, '2027-01-01').state, 'soon');
  assert.equal(C.maintStatus(m, 15000, '2027-01-01').state, 'due');
  assert.equal(C.maintStatus(m, 9000, '2027-03-01').state, 'due');
  assert.equal(C.maintStatus({ everyKm: 10000 }, 9000, '2027-01-01').state, 'unset');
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
  const v = visit('2027-01-01', { lat: 14.4, lng: 101.3, photoCount: 2 });
  const b = C.parseBackup(JSON.stringify({ app: 'ora5-charge-log', charges: [], visits: [v, { id: 'q' }], photos: [{ id: v.id, data: ['data:image/jpeg;base64,AAAA', 'http://x'] }] }));
  assert.equal(b.visits[0].lat, 14.4);
  assert.equal(b.visits[0].photoCount, 1);
  assert.equal(b.skipped, 1);
});
