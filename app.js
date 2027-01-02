(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const has = Core.has;
  const BATTERY_KWH = 58.3; // ความจุแบต ORA 5 EV รุ่นไทย ใช้แค่ช่วยประมาณ ไม่บันทึกแทนค่าจริง
  const PROVIDERS = ['EA Anywhere', 'MEA EV', 'Spark EV', 'iGreen+', 'PEA VOLTA', 'EV Station PluZ', 'Elexa', 'SHARGE', 'ชาร์จที่บ้าน'];

  const fmt = (n, d = 0) => Number(n).toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });
  const num = (n) => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
  const pad = (n) => String(n).padStart(2, '0');
  const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const today = () => nowLocal().slice(0, 10);
  const asDate = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const monthLong = (ym) => asDate(ym).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
  const monthShort = (ym) => asDate(ym).toLocaleDateString('th-TH', { month: 'short' });
  const dayLabel = (s) => asDate(s).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const S = { charges: [], visits: [], odos: [], places: [], samples: [], days: 7, more: 20, carView: 'map', focus: null, pick: null, mapView: null, sync: null, syncing: false, syncError: '', travelBy: 'trips', query: '', tab: 'home', month: today().slice(0, 7), metric: 'cost', rankKey: 'provider', rankScope: 'all' };
  let editing = null;
  let receipt; // undefined = ไม่เปลี่ยน, null = เอาออก, string = รูปใหม่

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const fail = (e) => { console.error(e); toast('ไม่สำเร็จ: ' + (e?.message || e)); };

  async function reload(draw = true) {
    let meta;
    [S.charges, S.visits, S.odos, S.places, meta] = await Promise.all(['charges', 'visits', 'odos', 'places', 'meta'].map(DB.all));
    S.sync = meta.find((m) => m.id === 'sync');
    S.health = meta.find((m) => m.id === 'carHealth');
    S.samples = meta.filter((m) => m.id.startsWith('car:')).flatMap((m) => m.samples).sort((a, b) => a.t - b.t || a.read - b.read);
    S.odos.sort(Core.byDate);
    S.charges.sort(Core.byDate);
    S.visits.sort(Core.visitOrder);
    await fillFromCar();
    await addHomeCharges();
    if (draw) render();
  }

  // ---------- หน้าจอ ----------
  function render() {
    // บันทึกการเดินทางแบบกรอกเองเหลือไว้ให้คนที่มีของเดิม
    if (S.tab === 'travel' && !S.visits.length) S.tab = 'car';
    document.querySelectorAll('.nav [data-tab]').forEach((b) => b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    $('#view').innerHTML = { home: viewHome, list: viewList, car: viewCar, report: viewReport, travel: viewTravel, data: viewData }[S.tab]();
    if (S.tab === 'home') { drawChart(); S.drove = true; }
    if (S.tab === 'car') loadShapes();
    mountMap();
    if (S.samples.length) loadGeo();
  }

  const latestOdo = () => Core.currentOdo(S.samples.length ? S.samples : [...S.charges, ...S.visits, ...S.odos]);
  // เติมเลขไมล์ พิกัด และ % แบตของการชาร์จจากข้อมูลรถ เฉพาะช่องที่ว่าง
  async function fillFromCar() {
    if (!S.samples.length) return;
    const first = Core.localStamp(S.samples[0].t - 6e5), ops = [], { tl } = world();
    for (const [i, c] of S.charges.entries()) {
      if (isDemo(c) || c.date < first || (has(c.odo) && has(c.lat) && has(c.socAfter) && (c.station || c.auto))) continue;
      const f = Core.carFacts(c, tl, S.samples, S.charges), add = {};
      if (!f && !has(c.lat)) continue;
      const at = has(c.lat) ? c : f;
      if (f && !has(c.odo)) add.odo = f.odo;
      if (!has(c.lat) && has(f.lat)) Object.assign(add, { lat: f.lat, lng: f.lng });
      if (!has(c.socBefore) && !has(c.socAfter) && has(f?.socAfter)) Object.assign(add, { socBefore: f.socBefore, socAfter: f.socAfter });
      const near = !c.station && !c.auto && c.provider !== Core.HOME && stationFor(at, c.provider);
      if (near?.station) add.station = near.station;
      if (!Object.keys(add).length) continue;
      S.charges[i] = { ...c, ...add, updatedAt: Math.max(Date.now(), (c.updatedAt || 0) + 1) };
      ops.push(['charges', 'put', S.charges[i]]);
    }
    if (ops.length) { await DB.write(ops); queueSync(); }
  }
  // ชื่อที่ชาร์จจากพิกัด: ที่เคยชาร์จ > ชื่อที่ตั้งเอง > แผนที่ในเครื่อง
  function stationFor(at, provider = '') {
    if (!has(at?.lat)) return null;
    const past = Core.nearestPlace(S.charges.filter((o) => o.station && has(o.lat) && (!provider || o.provider === provider)), at);
    if (past) return { provider: past.provider, station: past.station };
    const own = Core.nearestPlace(S.places, at), map = Core.stationAt(stations, at, provider), area = geo && Core.nearestTambon(geo, at)?.label;
    if (own) return { provider: map?.provider || '', station: own.name };
    return map && { provider: map.provider, station: [map.name, map.name && area].filter(Boolean).join(' ') };
  }
  async function addHomeCharges() {
    if (!S.samples.length || !S.places.some((p) => p.rate > 0)) return;
    const add = Core.homeCharges(S.samples, S.charges, S.places, await DB.all('tombs'), { pack: BATTERY_KWH });
    if (!add.length) return;
    await DB.write(add.map((c) => ['charges', 'put', c]));
    const ids = new Set(add.map((c) => c.id));
    S.charges = [...S.charges.filter((c) => !ids.has(c.id)), ...add].sort(Core.byDate);
    queueSync();
  }
  // ครั้งที่รถชาร์จเสร็จแล้วแต่ยังไม่มีใบเสร็จ
  const waiting = () => Core.missingCharges(S.samples, S.charges).filter((m) => m.done && Date.now() - m.to < 30 * 864e5).reverse();
  function waitingCard() {
    const list = waiting();
    return list.length ? `<section class="card stack"><h2>รถชาร์จแล้ว รอใบเสร็จ</h2><ul class="entries">${list.map((m) => {
      const s = stationFor(m), name = [s?.provider, s?.station].filter(Boolean).join(' · ') || (has(m.lat) ? placeLabel(m) : 'ไม่ทราบที่ชาร์จ');
      return `<li class="wait"><p><b>${esc(name)}</b> ${mapPin(m)}</p><p class="muted">${[`${dayLabel(Core.localStamp(m.from))} ${clock(m.from)}–${clock(m.to)}`, `${fmt(m.socFrom)}→${fmt(m.socTo)}%`, m.kind && `${m.kind} ราว ${fmt(m.kw)} kW`].filter(Boolean).join(' · ')}</p>
        <p><button class="link" data-act="newFrom" data-from="${m.from}">ใส่ใบเสร็จ</button>${m.kind !== 'DC' && has(m.lat) ? ` <button class="link" data-act="namePlace" data-home="1" data-lat="${m.lat}" data-lng="${m.lng}">ที่นี่คือบ้าน</button>` : ''}</p></li>`;
    }).join('')}</ul></section>` : '';
  }
  function driveStats(month) {
    if (S.samples.length) return Core.carCost(S.samples, S.charges, { month, pack: BATTERY_KWH });
    const b = Core.batteryShare(S.charges, BATTERY_KWH);
    const d = Core.distanceStats(S.charges, { odos: S.odos, month, pack: BATTERY_KWH, share: b?.plausible ? Math.min(1, b.share) : 0.92 });
    return d && d.km >= 100 ? d : null; // ระยะสั้นกว่านี้ % แบตที่ปัดเศษทำให้ตัวเลขเพี้ยน
  }
  const carColor = () => { const c = localStorage.getItem('carColor'); return Object.hasOwn(Art.COLORS, c) ? c : 'mint'; };
  const nowHour = () => new Date().getHours() + new Date().getMinutes() / 60;
  // ลิงก์ไปที่ชาร์จ: รู้พิกัดนำทางตรง ไม่รู้ค้นด้วยชื่อ (ชื่อสถานีไปที่ Google เมื่อกดเท่านั้น)
  function goUrl(c) {
    if (has(c.lat)) return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${c.lat},${c.lng}`;
    return c.station && c.provider !== Core.HOME ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.provider, c.station].filter(Boolean).join(' '))}` : '';
  }
  const goIcon = (c, name) => (goUrl(c) ? `<a class="go" href="${esc(goUrl(c))}" target="_blank" rel="noopener noreferrer" aria-label="เปิด ${esc(name)} ใน Google Maps"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.500 21.500 12 12 21.500 2.500 12zM9 15v-3.500h5M12 9l2.500 2.500L12 14"/></svg></a>` : '');
  const isDemo = (x) => x.id.startsWith('demo-');
  const demoNotice = () => [...S.charges, ...S.visits].some(isDemo)
    ? '<div class="notice row"><span>กำลังแสดงข้อมูลตัวอย่าง ไม่ใช่ข้อมูลจริง</span><button class="link" data-act="clearDemo">ลบข้อมูลตัวอย่าง</button></div>' : '';

  // iOS แยกที่เก็บข้อมูลของ Safari กับแอปบนหน้าจอโฮม เตือนก่อนที่จะกรอกผิดที่
  const installNotice = () => navigator.standalone === false
    ? '<div class="notice">เพิ่มแอปไปยังหน้าจอโฮมก่อนเริ่มกรอก: กดปุ่มแชร์ของ Safari แล้วเลือก "เพิ่มไปยังหน้าจอโฮม" ข้อมูลที่กรอกใน Safari จะไม่ตามไปในแอป</div>' : '';
  const emptyState = () => `<div class="stack">${installNotice()}<div class="card empty"><div class="stack">
    <svg class="hello" viewBox="0 0 320 132" aria-hidden="true">${Art.car(carColor())}</svg>
    <h1>ยังไม่มีประวัติการชาร์จ</h1>
    <p class="muted">เลือกรูปใบเสร็จหรือภาพหน้าจอจากแอปชาร์จ แล้วแอปจะอ่านและกรอกให้ หรือจะพิมพ์เองก็ได้</p>
    <button class="primary" data-act="new">บันทึกการชาร์จ</button>
    <button class="link" data-act="demo">ดูหน้าตาด้วยข้อมูลตัวอย่าง</button>
    <button class="link" data-tab="data">นำเข้าไฟล์สำรอง</button></div></div></div>`;

  function viewHome() {
    if (!S.charges.length) return emptyState();
    const inMonth = S.charges.filter((c) => Core.monthOf(c) === S.month);
    const s = Core.summarize(inMonth);
    const d = driveStats(S.month);
    const prevM = Core.shiftMonth(S.month, -1);
    const prev = Core.summarize(S.charges.filter((c) => Core.monthOf(c) === prevM));
    const saved = inMonth.reduce((a, c) => a + Core.savedOf(c), 0);
    const guess = bestPerKm(), perKm = d && d.perKm !== null ? num(d.perKm) : guess ? roughly(guess) + fmt(guess.perKm, 2) : '–';
    const kmNote = d && d.perKm !== null ? `จาก ${fmt(d.km)} กม.` : guess ? (guess.real ? 'เฉลี่ยทั้งหมด' : 'ค่าประมาณ') : 'รอค่าใช้จ่ายและ kWh';
    return `<div class="stack">${sceneCard()}${healthNotice()}${installNotice()}${demoNotice()}
      ${!S.sync && S.charges.some((c) => !isDemo(c)) ? '<div class="notice row"><span>ข้อมูลอยู่ในเครื่องนี้เครื่องเดียว</span><button class="link" data-tab="data">ตั้งค่าสำรองอัตโนมัติ</button></div>'
        : S.sync && S.syncError ? `<div class="notice row"><span>ยังไม่ได้สำรอง: ${esc(S.syncError)}</span><button class="link" data-tab="data">ดู</button></div>` : ''}
      ${waiting().length ? `<div class="notice row"><span>รถชาร์จแล้ว ${waiting().length} ครั้ง รอใบเสร็จ</span><button class="link" data-tab="list">ดู</button></div>` : ''}<section class="card hero sign">
      <div class="monthbar">
        <button data-act="prevMonth" aria-label="เดือนก่อนหน้า">‹</button>
        <h2>${monthLong(S.month)}</h2>
        <button data-act="nextMonth" aria-label="เดือนถัดไป" ${S.month >= today().slice(0, 7) ? 'disabled' : ''}>›</button>
      </div>
        <div><p class="muted">${S.month === today().slice(0, 7) ? "ค่าชาร์จเดือนนี้" : "ค่าชาร์จทั้งเดือน"}</p>
          <p class="big">${fmt(s.cost)} <small>บาท</small></p>
          <p class="muted">${s.count} ครั้ง${prev.count ? ` · ${monthShort(prevM)} ทั้งเดือน ${fmt(prev.cost)} บาท` : ''}</p>
          ${saved ? `<p class="saved">ส่วนลดช่วยไป ${fmt(saved)} บาท</p>` : ''}
          ${s.pending ? `<p><button class="link" data-tab="list">มี ${s.pending} รายการที่ยังกรอกไม่ครบ</button></p>` : ''}</div>
        <dl class="facts">
          <div><dt>พลังงาน</dt><dd>${fmt(s.kwh, 1)}<small>kWh</small></dd></div>
          <div><dt>เฉลี่ยต่อ kWh</dt><dd>${s.perKwh === null ? '–' : fmt(s.perKwh, 2)}<small>บาท</small></dd></div>
          <div><dt>ต่อกิโลเมตร</dt><dd>${perKm}<small>${perKm === '–' ? kmNote : 'บาท ' + kmNote}</small></dd></div>
        </dl>
        ${d && d.kwhPer100 !== null ? `<p class="muted">ใช้ไฟประมาณ ${fmt(d.kwhPer100, 1)} kWh ต่อ 100 กม.</p>` : ''}
        <div><button class="btn" data-act="sharePic">ทำโปสเตอร์แชร์</button></div>
      </section>
      ${driveCard()}
      <div class="stack cols">
        <section class="card stack">
          <div class="row"><h2>${S.metric === 'cost' ? 'ค่าชาร์จรายเดือน (บาท)' : 'พลังงานรายเดือน (kWh)'}</h2>
            <div class="seg" role="group" aria-label="ข้อมูลในกราฟ">${seg('metric', 'cost', 'บาท')}${seg('metric', 'kwh', 'kWh')}</div></div>
          <div class="chart" id="chart"></div>
          <details><summary>ดูเป็นตาราง</summary><div class="scroll">${monthTable()}</div></details>
        </section>
        <section class="card stack">
          <div class="row"><h2>ที่ไหนถูกสุด</h2>
            <div class="seg" role="group" aria-label="จัดกลุ่มตาม">${seg('rankKey', 'provider', 'ค่าย')}${seg('rankKey', 'station', 'สถานี')}</div></div>
          <div class="seg" role="group" aria-label="ช่วงเวลา" style="justify-self:start">${seg('rankScope', 'all', 'ทั้งหมด')}${seg('rankScope', 'month', monthShort(S.month))}</div>
          ${ranking(S.rankScope === 'all' ? S.charges : inMonth)}
        </section>
      </div>
      </div>`;
  }
  const seg = (key, val, label) => `<button data-set="${key}" data-val="${val}" aria-pressed="${S[key] === val}">${label}</button>`;

  function driveCard() {
    const guess = bestPerKm(), d = guess?.drive, all = guess?.all, last = latestOdo(), auto = S.samples.length > 0;
    const odo = S.samples.map((x) => x.odo).filter(has), gone = odo.length ? odo[odo.length - 1] - odo[0] : 0;
    const head = (v, rough) => `<p class="rate-big">${rough}${fmt(v, 2)} <small>บาทต่อกิโลเมตร</small></p><p>100 บาทวิ่งได้ราว <b>${fmt(100 / v)} กม.</b></p>`;
    const body = all
      ? head(all.perKm, '') + `<p class="muted">จ่ายค่าชาร์จ ${fmt(all.cost)} บาท จาก ${all.count} ครั้ง ÷ เลขไมล์รวม ${fmt(all.km)} กม. = ${fmt(all.cashPerKm, 2)} บาท</p>
        ${all.drop ? `<p class="muted">${all.drop > 0 ? 'บวก' : 'หัก'}ไฟในแบตที่${all.drop > 0 ? 'ใช้ไปจากตอนรับรถ' : 'เหลือมากกว่าตอนรับรถ'} ${fmt(Math.abs(all.drop))}% ราว ${fmt(Math.abs(all.extra))} บาท ได้ ${fmt(all.perKm, 2)} บาท</p>` : ''}
        <p class="muted">ถูกต้องเมื่อบันทึกการชาร์จครบตั้งแต่ออกรถ ถ้ามีครั้งที่ไม่ได้บันทึก ค่าจริงจะสูงกว่านี้</p>`
      : d && d.perKm !== null
      ? head(d.perKm, '') + (d.car
        ? `<p class="muted">รถใช้ไฟ ${fmt(d.kwhPer100, 1)} kWh ต่อ 100 กม. ผลคลาดได้ราว ±${fmt(Math.max(1, d.error * 100))}% และจะแม่นขึ้นเมื่อวิ่งมากขึ้น</p>
          <details><summary>คิดอย่างไร</summary><p class="muted">วิ่ง ${fmt(d.km)} กม. ใช้แบต ${fmt(d.pct)}% × จ่ายไฟ ${fmt(d.perPct, 2)} kWh ต่อแบต 1% (${d.measured ? `วัดจากใบเสร็จ ${d.measured} ครั้ง` : 'ค่าประมาณ จนกว่าจะมีใบที่รู้ % แบตก่อนและหลัง'}) × ${fmt(d.price, 2)} บาทต่อ kWh รวมไฟที่หายตอนชาร์จและแบตที่ลดตอนจอดแล้ว</p></details>`
        : `<p class="muted">คิดจาก ${fmt(d.km)} กม.</p>`)
      : `${guess ? head(guess.perKm, 'ราว ') + `<p class="muted">ค่าประมาณ: รถใช้ไฟ ${CAR_KWH100} kWh ต่อ 100 กม. ตามผู้ผลิต คูณราคาที่คุณจ่ายจริงเฉลี่ย ${fmt(guess.rate, 2)} บาท/kWh รวมไฟที่หายระหว่างชาร์จแล้ว</p>` : ''}
        <p>${auto ? `เก็บระยะจากรถได้ ${fmt(gone)} กม. ครบราว 50 กม. แล้วตัวเลขจะเปลี่ยนเป็นค่าจริงเอง` : 'เชื่อมรถแล้วตัวเลขจะเปลี่ยนเป็นค่าจริงเอง'}</p>`;
    return `<section class="card stack perkm"><div class="row"><h2>วิ่งกิโลละเท่าไร</h2>${last !== null ? `<span class="muted">เลขไมล์ ${fmt(last)} กม.</span>` : ''}</div>${guess ? `<svg class="stone" viewBox="0 0 70 98" aria-hidden="true">${Art.stone(35, 92, 1, 'กม.ละ', fmt(guess.perKm, 2))}</svg>` : ''}<div class="stack">${body}</div></section>`;
  }

  function speedCard() {
    const list = Core.speedRank(S.charges).slice(0, 6), b = Core.batteryShare(S.charges, BATTERY_KWH);
    if (!list.length && !b) return '';
    return `<section class="card stack">${list.length ? `<h2>ตู้ไหนชาร์จเร็ว</h2><ol class="ranks">${list.map((x) => `<li>
      <div class="top"><span class="name">${esc(x.name)}</span><span class="rate">${fmt(x.kw)} kW</span></div>
      <div class="bar" style="width:${(x.kw / list[0].kw) * 100}%"></div>
      <p class="muted">${x.provider && x.provider !== x.name ? esc(x.provider) + ' · ' : ''}${x.count} ครั้ง · เฉลี่ยครั้งละ ${fmt(x.min / x.count)} นาที</p></li>`).join('')}</ol>
      <p class="muted">กำลังไฟเฉลี่ยทั้งครั้ง ขึ้นกับ % แบตตอนเริ่มและอากาศด้วย ไม่ใช่แค่ตู้</p>` : ''}
      ${b && b.plausible ? `<p>ไฟที่จ่ายเงินเข้าแบตราว <b>${fmt(b.share * 100)}%</b> <span class="muted">คิดจาก ${b.count} ครั้งที่มี % แบต เทียบแบต ${BATTERY_KWH} kWh</span></p>` : ''}</section>`;
  }

  function ranking(list) {
    const r = Core.rankBy(list, S.rankKey);
    if (!r.length) return `<p class="muted">ยังเทียบไม่ได้ ต้องมีรายการที่ใส่${S.rankKey === 'station' ? 'ชื่อสถานี ' : ''}ค่าใช้จ่ายและ kWh ครบ</p>`;
    const max = Math.max(...r.map((x) => x.perKwh)) || 1;
    return `<ol class="ranks">${r.slice(0, 8).map((x) => `<li>
      <div class="top"><span class="name">${esc(x.name)}</span><span class="rate">${fmt(x.perKwh, 2)}</span></div>
      <div class="bar" style="width:${(x.perKwh / max) * 100}%"></div>
      <p class="muted">${S.rankKey === 'station' && x.provider ? esc(x.provider) + ' · ' : ''}${x.count} ครั้ง · ${fmt(x.kwh, 1)} kWh · ${fmt(x.cost)} บาท</p></li>`).join('')}</ol>
      <p class="muted">บาทต่อ kWh ตามที่จ่ายจริง เรียงจากถูกไปแพง</p>`;
  }

  const series = () => Core.monthlySeries(S.charges, chartEnd(), 12);
  // กราฟจบที่เดือนปัจจุบัน ยกเว้นย้อนดูเก่ากว่า 12 เดือน
  function chartEnd() {
    const now = today().slice(0, 7);
    return S.month < Core.shiftMonth(now, -11) ? S.month : now;
  }
  function monthTable() {
    return `<table><thead><tr><th>เดือน</th><th>บาท</th><th>kWh</th><th>บาท/kWh</th><th>ครั้ง</th></tr></thead><tbody>${series().reverse().map((m) =>
      `<tr><td>${monthShort(m.month)} ${asDate(m.month).getFullYear() + 543}</td><td>${fmt(m.cost)}</td><td>${fmt(m.kwh, 1)}</td><td>${m.perKwh === null ? '–' : fmt(m.perKwh, 2)}</td><td>${m.count}</td></tr>`).join('')}</tbody></table>`;
  }

  function drawChart() {
    const el = $('#chart');
    if (!el) return;
    const data = series(), W = Math.max(260, el.clientWidth), H = 210, L = 42, B = 24, T = 20;
    const ticks = Core.niceTicks(Math.max(...data.map((d) => d[S.metric])));
    const top = ticks[ticks.length - 1];
    const y = (v) => T + (H - T - B) * (1 - v / top);
    const band = (W - L) / 12, bw = Math.min(24, band * 0.66);
    const label = (t) => top >= 10000 ? num(t / 1000) + 'K' : num(t);
    const bars = data.map((d, i) => {
      const x = L + band * i + (band - bw) / 2, v = d[S.metric], h = y(0) - y(v), r = Math.min(4, h), on = d.month === S.month;
      const text = `${monthLong(d.month)}\n${fmt(d.cost)} บาท · ${fmt(d.kwh, 1)} kWh\n${d.count} ครั้ง`;
      return `<g role="button" tabindex="0" class="${on ? 'on' : ''}" data-month="${d.month}" data-tip="${esc(text)}" aria-label="${esc(text.replace(/\n/g, ' '))}">
        <rect x="${L + band * i}" y="${T}" width="${band}" height="${H - T}" fill="transparent"/>
        ${h > 0 ? `<path class="mark" d="M${x},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z"/>` : ''}
        ${on && v > 0 ? `<text class="val" x="${Math.min(x + bw / 2, W - 16)}" y="${y(v) - 6}" text-anchor="middle">${fmt(v)}</text>` : ''}
        <text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" ${band < 30 ? 'style="font-size:9.5px"' : ''}>${monthShort(d.month)}</text></g>`;
    }).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="group" aria-label="กราฟรายเดือน 12 เดือน กดแท่งเพื่อดูเดือนนั้น">
      ${ticks.map((t) => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(${t ? '--line' : '--base'})"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end">${label(t)}</text>`).join('')}${bars}</svg>`;
  }

  function entryRow(c) {
    const pend = Core.isPending(c);
    const title = [c.provider, c.station].filter(Boolean).join(' · ') || 'ยังไม่ระบุที่ชาร์จ';
    const where = !c.station && !c.auto && has(c.lat) && placeLabel(c);
    const meta = [where, dayLabel(c.date) + ' ' + c.date.slice(11), has(c.kwh) && num(c.kwh) + ' kWh',
      has(c.socBefore) && has(c.socAfter) && `${num(c.socBefore)}→${num(c.socAfter)}%`, Core.chargeKind(c) && `${Core.chargeKind(c)}${c.auto ? '' : ' ' + fmt(Core.avgKw(c)) + ' kW'}`, c.auto && 'ประมาณจาก % แบต', Core.savedOf(c) && 'ลด ' + num(Core.savedOf(c)), has(c.odo) && num(c.odo) + ' กม.'].filter(Boolean).join(' · ');
    return `<li class="withgo">${goIcon(c, title) || `<span class="av" aria-hidden="true">${esc((c.provider || '?').replace(/^ชาร์จที่/, '').slice(0, 2))}</span>`}<button class="entry charge" data-act="edit" data-id="${esc(c.id)}"><span class="title">${esc(title)}</span>
      <span class="amt">${has(c.cost) ? fmt(c.cost, Number.isInteger(c.cost) ? 0 : 2) + ' บาท' : ''} ${pend ? '<span class="tag">กรอกต่อ</span>' : ''}</span>
      <span class="muted">${esc(meta)}${c.socAfter > c.socBefore && has(c.socBefore) ? `<span class="soc"><i style="left:${c.socBefore}%;width:${c.socAfter - c.socBefore}%"></i></span>` : ''}</span><span class="muted">${!pend && c.kwh > 0 ? fmt(c.cost / c.kwh, 2) + ' /kWh' : ''}</span></button></li>`;
  }
  function viewList() {
    if (!S.charges.length) return emptyState();
    const groups = {};
    for (const c of S.charges) (groups[Core.monthOf(c)] ||= []).push(c);
    const pend = S.charges.filter(Core.isPending);
    return `<div class="stack"><h1>ประวัติการชาร์จ</h1>${demoNotice()}${waitingCard()}${stationShelf()}
      ${pend.length ? `<section class="card"><h2>รอกรอกให้ครบ</h2><ul class="entries">${pend.map(entryRow).join('')}</ul></section>` : ''}
      ${Object.keys(groups).sort().reverse().map((m) => `<section class="card"><div class="row"><h2>${monthLong(m)}</h2><span class="muted">${fmt(Core.summarize(groups[m]).cost)} บาท</span></div>
        <ul class="entries">${[...groups[m]].reverse().map(entryRow).join('')}</ul></section>`).join('')}</div>`;
  }

  // ---------- รถ ----------
  const clock = (ms) => Core.localStamp(ms).slice(11);
  const span = (ms) => { const m = Math.max(0, Math.round(ms / 6e4)), h = Math.floor(m / 60); return h >= 48 ? `${Math.floor(h / 24)} วัน ${h % 24} ชม.` : h ? `${h} ชม.${m % 60 ? ` ${m % 60} นาที` : ''}` : `${m} นาที`; };
  const pinUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  const mapPin = (p) => (has(p.lat) ? `<a class="pin" href="${esc(pinUrl(p))}" target="_blank" rel="noopener noreferrer">แผนที่</a>` : '');
  let geo = null, geoBusy = false, stations = []; // stations มาจาก OpenStreetMap เก็บในแอป จึงไม่ส่งพิกัดรถออกไป
  async function loadGeo() {
    if (geo || geoBusy) return;
    geoBusy = true;
    try {
      const [r, s] = await Promise.all([fetch('geo.json'), fetch('stations.json').catch(() => null)]);
      if (s?.ok) stations = await s.json();
      if (r.ok) { geo = await r.json(); await reload(); }
    } catch { /* ไม่มีชื่อตำบลก็ยังเปิดแผนที่ได้ */ }
    geoBusy = false;
  }
  // จุดที่เคยชาร์จ จับคู่จากเวลาที่จอดกับเวลาในใบเสร็จ
  function chargeSpots(timeline) {
    const stays = timeline.filter((x) => x.type === 'stay' && has(x.lat));
    return S.charges.flatMap((c) => {
      if (c.station && has(c.lat)) return [{ name: c.station, lat: c.lat, lng: c.lng }];
      const t = new Date(c.date).getTime(), s = (c.station || c.provider) && stays.find((x) => t >= x.from - 6e5 && t <= x.to);
      return s ? [{ name: c.station || c.provider, lat: s.lat, lng: s.lng }] : [];
    });
  }
  function placeLabel(p, spots = []) {
    if (!has(p.lat)) return 'ไม่ทราบตำแหน่ง';
    const known = Core.nearestPlace(S.places, p) || Core.nearestPlace(spots, p);
    return known ? known.name : (geo && Core.nearestTambon(geo, p)?.label) || 'ดูตำแหน่งในแผนที่';
  }
  const nameButton = (p, spots) => (has(p.lat) ? `<button class="place" data-act="namePlace" data-lat="${p.lat}" data-lng="${p.lng}" aria-label="ตั้งชื่อ ${esc(placeLabel(p, spots))}">${esc(placeLabel(p, spots))}</button>` : 'ไม่ทราบตำแหน่ง');
  // สถานะรถจากรหัสของ GWM: ล็อก 0 = ล็อกแล้ว, ประตู 1 = เปิด, กระจก 1 = ปิดสนิท
  function carState(c) {
    const any = (keys, open) => { const v = keys.map((k) => c[k]); return v.some((x) => has(x) && open(x)) ? true : v.every(has) ? false : null; };
    const doors = any(['doorFL', 'doorFR', 'doorRL', 'doorRR', 'trunk'], (x) => x === 1), wins = any(['winFL', 'winFR', 'winRL', 'winRR'], (x) => x !== 1);
    return [has(c.lock) && (c.lock === 0 ? ['ล็อกแล้ว'] : ['ยังไม่ล็อก', 1]), doors !== null && (doors ? [c.trunk === 1 ? 'ฝาท้ายเปิดอยู่' : 'ประตูเปิดอยู่', 1] : ['ประตูปิดครบ']),
      wins !== null && (wins ? ['กระจกเปิดอยู่', 1] : ['กระจกปิดครบ']), has(c.ac) && [c.ac === 1 ? 'เปิดแอร์อยู่' : 'ปิดแอร์แล้ว'], c.charging === 1 ? [`กำลังชาร์จ${c.chargeMin > 0 ? ` เหลือราว ${span(c.chargeMin * 6e4)}` : ''}`] : c.charging === 3 ? ['ชาร์จเสร็จแล้ว'] : c.charging === 6 ? ['ชาร์จขัดข้อง', 1] : c.charging === 2 || c.charging === 5 ? ['เสียบสายแล้ว รอไฟ'] : c.plug === 1 && ['เสียบสายอยู่']].filter(Boolean);
  }
  // ตัวอ่านรถหยุดโดยไม่มีใครรู้ไม่ได้ ต้องบอกว่าตั้งแต่เมื่อไรและแก้อย่างไร
  function healthNotice() {
    const h = S.health;
    if (!S.sync || !h?.problem) return '';
    const day = Core.localStamp(h.since).slice(0, 10), from = h.since ? ` ตั้งแต่ ${day === today() ? '' : dayLabel(day) + ' '}${clock(h.since)}` : '';
    return `<div class="notice">อ่านข้อมูลรถไม่ได้${from} ${h.problem === 'login' ? 'เพราะบัญชี GWM ของตัวอ่านรถหลุด ต้องล็อกอินใหม่ที่คอมด้วย 1-login.cmd แล้วเปิด 3-cloud.cmd' : 'ระบบ GWM มีปัญหา จะลองใหม่ให้เองรอบถัดไป'}</div>`;
  }
  // หัวหน้าแรก: ฉากถนนตามเวลาจริง เส้นกลางถนนสว่างตามแบต
  function sceneCard() {
    const c = S.samples[S.samples.length - 1], h = nowHour(), charging = c?.charging === 1, bright = Art.ink(h) === '#ffffff';
    const when = (ms) => { const day = Core.localStamp(ms).slice(0, 10); return (day === today() ? '' : dayLabel(day) + ' ') + clock(ms); };
    return `<section class="scene ${bright ? 'dark' : ''} ${charging ? 'charging' : ''} ${S.drove ? '' : 'arrive'}">${Art.scene({ hour: h, color: carColor(), soc: c?.soc ?? null, odo: latestOdo(), charging })}
      <div class="sky"><div><h1>ORA 5</h1>${c && has(c.soc) ? `<p class="soc-big">${fmt(c.soc)}<small>%</small></p><p>${charging ? `กำลังชาร์จ${c.chargeMin > 0 ? ` เหลือราว ${span(c.chargeMin * 6e4)}` : ''}` : has(c.range) ? `วิ่งได้อีก ${fmt(c.range)} กม.` : ''}</p>` : ''}</div>
      <button class="icon" data-tab="data" aria-label="ตั้งค่าและข้อมูล"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></button></div></section>
      ${c ? `<section class="card stack under"><div class="row"><p>${nameButton(c, world().spots)} ${mapPin(c)}</p><span class="muted">เช็กล่าสุด ${when(c.read)}</span></div>
        ${c.read - c.t > 6e5 ? `<p class="muted">รถส่งมา ${when(c.t)} ตอนจอดดับเครื่องรถจะไม่ส่งข้อมูลใหม่</p>` : ''}
        <ul class="pills">${carState(c).map(([t, bad]) => `<li class="${bad ? 'bad' : ''}">${t}</li>`).join('')}</ul>
        <div class="row"><button class="btn holo-btn" data-act="holo">ส่องรถ 3 มิติ</button>${has(c.range) && has(c.lat) ? '<button class="btn" data-act="reach">ไปได้ไกลแค่ไหน</button>' : ''}</div></section>` : '<div><button class="btn" data-act="holo">เลือกสีรถ</button></div>'}`;
  }
  // ที่ชาร์จที่เคยใช้ กดแล้วนำทางกลับไปได้
  function stationShelf() {
    const g = new Map();
    for (const c of S.charges) if (c.station && !c.auto && c.provider !== Core.HOME) { const k = JSON.stringify([c.provider, c.station]); g.set(k, [...(g.get(k) || []), c]); }
    const list = [...g.values()].map((l) => ({ l, last: l[l.length - 1], at: [...l].reverse().find((c) => has(c.lat)) || l[l.length - 1], s: Core.summarize(l), kw: Core.speedRank(l)[0]?.kw })).sort((a, b) => b.l.length - a.l.length || (a.last.date < b.last.date ? 1 : -1)).slice(0, 10);
    return `<section class="stack shelfbox"><div class="row"><h2>ไปชาร์จที่เดิม</h2><a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('สถานีชาร์จรถไฟฟ้า')}" target="_blank" rel="noopener noreferrer">หาตู้ใกล้ฉัน</a></div>
      ${list.length ? `<ul class="shelf">${list.map(({ l, last, at, s, kw }) => `<li><a href="${esc(goUrl(at))}" target="_blank" rel="noopener noreferrer"><b>${esc(last.station)}</b><span>${esc(last.provider)} · ${l.length} ครั้ง</span><span class="price">${s.perKwh === null ? '' : `${fmt(s.perKwh, 2)} <small>บาท/kWh</small>`}${kw ? ` <small>${fmt(kw)} kW</small>` : ''}</span><em>${has(at.lat) ? 'นำทาง' : 'ค้นในแผนที่'}</em></a></li>`).join('')}</ul>` : ''}</section>`;
  }
  let holo = null;
  function openHolo() {
    const c = S.samples[S.samples.length - 1], T = ['FL', 'FR', 'RL', 'RR'], max = c ? Math.max(...T.map((k) => c['tire' + k] ?? 0)) : 0, NAME = { FL: 'หน้าซ้าย', FR: 'หน้าขวา', RL: 'หลังซ้าย', RR: 'หลังขวา' };
    // ไม่รู้ค่าแนะนำของผู้ผลิต จึงเตือนเฉพาะล้อที่อ่อนกว่าล้ออื่นชัดเจน
    const soft = T.filter((k) => c && has(c['tire' + k]) && c['tire' + k] < max * 0.88);
    $('#holoTags').innerHTML = c ? T.filter((k) => has(c['tire' + k])).map((k) => `<div data-w="${k}" class="${soft.includes(k) ? 'bad' : ''}"><small>${NAME[k]}</small><b>${fmt(c['tire' + k] / 6.895)}</b> psi${has(c['temp' + k]) ? `<small>${fmt(c['temp' + k])}°C</small>` : ''}</div>`).join('') : '';
    $('#holoInfo').innerHTML = `${soft.length ? `<p class="holowarn">ล้อ${soft.map((k) => NAME[k]).join(' ')}ลมอ่อนกว่าล้ออื่นเกิน 12% ควรตรวจลมยาง</p>` : ''}${c ? `<p>${[has(c.soc) && `แบต ${fmt(c.soc)}%`, has(c.odo) && `เลขไมล์ ${fmt(c.odo)} กม.`, ...carState(c).map(([t]) => t)].filter(Boolean).join(' · ')}</p>` : ''}
      <div class="swatches" role="group" aria-label="สีรถในแอป">${Object.entries(Art.COLORS).map(([k, [v]]) => `<button type="button" data-act="paint" data-c="${k}" style="--c:${v}" aria-label="${Art.COLOR_NAMES[k]}" aria-pressed="${k === carColor()}"></button>`).join('')}</div>`;
    $('#holoDlg').showModal();
    holo?.stop();
    const tags = [...document.querySelectorAll('#holoTags [data-w]')];
    holo = Art.hologram($('#holo'), { still: matchMedia('(prefers-reduced-motion:reduce)').matches, onFrame: (at, W, H) => {
      for (const t of tags) { const [x, y, d] = at[t.dataset.w]; t.style.transform = `translate(${Math.max(4, Math.min(W - 84, x - 40 + (x < W / 2 ? -26 : 26)))}px,${Math.max(4, Math.min(H - 62, y + (d < 0 ? 18 : -78)))}px)`; t.style.opacity = d < 0 ? 1 : 0.55; }
    } });
  }
  // ---------- แชร์เป็นรูป ----------
  const share = { style: 'poster', scope: 'all', blob: null, run: 0, url: '' };
  async function drawShare() {
    const run = ++share.run, list = share.scope === 'all' ? S.charges : S.charges.filter((c) => Core.monthOf(c) === S.month);
    document.querySelectorAll('#shareDlg [data-share]').forEach((b) => b.setAttribute('aria-pressed', share[b.dataset.share] === b.dataset.v));
    $('#shareSend').disabled = true;
    share.blob = null;
    $('#shareNote').textContent = list.length ? '' : `ยังไม่มีการชาร์จใน${monthLong(S.month)}`;
    $('#shareImg').hidden = !list.length;
    if (!list.length) return;
    const all = Core.summarize(list), p = bestPerKm(), ranks = Core.rankBy(list, 'provider'), best = ranks.find((r) => r.perKwh > 0), odo = latestOdo(), from = list[0].date, to = list[list.length - 1].date, whole = share.scope === 'all';
    const d = { title: whole && has(odo) ? `วิ่งมาแล้ว ${fmt(odo)} กม.` : whole ? 'ORA 5 ของฉัน' : monthLong(S.month), range: `ORA 5 · ${dayRange(from.slice(0, 10), to.slice(0, 10))}`, cost: fmt(all.cost), count: `${all.count} ครั้ง`, kwh: `${fmt(all.kwh, 1)} kWh`,
      perKm: whole && p ? roughly(p) + fmt(p.perKm, 2) : '', odo: has(odo) ? fmt(odo) : '', best: best && { name: best.name, rate: `${fmt(best.perKwh, 2)}/kWh` } };
    const blob = share.style === 'poster' ? await Art.poster(d, { color: carColor(), hour: nowHour() }) : await Art.slip(d, [...ranks].sort((a, b) => b.cost - a.cost).map((r) => [r.name, `${r.count} ครั้ง · ${fmt(r.kwh, 1)} kWh`, fmt(r.cost)]), { color: carColor() });
    if (run !== share.run) return;
    URL.revokeObjectURL(share.url);
    share.blob = blob; share.url = URL.createObjectURL(blob);
    $('#shareImg').src = share.url;
    $('#shareSend').disabled = false;
  }
  // ---------- เดินทาง ----------
  // คำนวณครั้งเดียวต่อข้อมูลชุดหนึ่ง
  let memo = {};
  function world() {
    if (memo.samples !== S.samples || memo.charges !== S.charges) {
      const tl = Core.carTimeline(S.samples), { list, at } = Core.carPlaces(tl);
      memo = { samples: S.samples, charges: S.charges, tl, places: list, routes: Core.carRoutes(tl, at), days: Core.carDays(tl), spots: chargeSpots(tl), drives: tl.filter((x) => x.type === 'drive' && x.path.length > 1) };
    }
    return memo;
  }
  let shapes = null, shapesBusy = false, map = null;
  async function loadShapes() {
    if (shapes || shapesBusy) return;
    shapesBusy = true;
    try { const r = await fetch('map.json'); if (!r.ok) throw new Error(r.status); shapes = CarMap.decode(await r.json()); } catch { S.mapFailed = true; }
    shapesBusy = false;
    if (S.tab === 'car') render();
  }
  const ICON = { reach: '<circle cx="12" cy="12" r="9" stroke-dasharray="3.500 3"/><path d="M13 7 9.500 12.500h5L11 17"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', country: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c3 3 3 14 0 17M12 3.500c-3 3-3 14 0 17"/>' };
  const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  // เปิดนำทางด้วยจุดผ่านเดิม เริ่มจากตำแหน่งที่อยู่ตอนนั้น Google รับจุดผ่านบนมือถือได้ 3 จุด
  const navUrl = (path) => {
    const p = ([a, b]) => a + ',' + b, via = Core.viaPoints(path);
    return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${p(path[path.length - 1])}${via.length ? '&waypoints=' + encodeURIComponent(via.map(p).join('|')) : ''}`;
  };
  const navLink = (path, label = 'นำทาง') => `<a class="link" href="${esc(navUrl(path))}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const focusButton = (i, kind) => `<button class="link" data-act="showPath" data-kind="${kind}" data-i="${i}">ดูบนแผนที่</button>`;

  function viewCar() {
    const w = world(), old = S.visits.length ? '<button class="link" data-tab="travel">บันทึกที่เคยกรอกเอง</button>' : '';
    const head = `<div class="row"><h1>เดินทาง</h1>${old}</div>`;
    if (!S.samples.length) return `<div class="stack">${head}${mapCard(w)}<section class="card stack"><h2>ยังไม่มีข้อมูลจากรถ</h2><p class="muted">เปิดตัวเชื่อมรถบนคอม แล้วเปิดการสำรองในหน้าตั้งค่า เส้นทางและสถานที่จะขึ้นเองหลังขับครั้งแรก</p></section></div>`;
    const body = { map: () => mapCard(w), days: carHistory, places: () => placeCards(w), routes: () => routeCards(w) }[S.carView]();
    return `<div class="stack">${head}<div class="seg full" role="group" aria-label="มุมมอง">${seg('carView', 'map', 'แผนที่')}${seg('carView', 'days', 'รายวัน')}${seg('carView', 'places', 'สถานที่')}${seg('carView', 'routes', 'เส้นทาง')}</div>${body}</div>`;
  }
  const ROAD = 0.75; // ระยะตรงต่อระยะถนนจริงโดยประมาณ
  // จังหวัดกับเวลาที่ไปครั้งแรก ข้ามจุดที่รถแทบไม่ขยับ
  function stamps(w) {
    if (w.stamps || !shapes) return w.stamps || [];
    const first = new Map();
    let last = null;
    for (const x of S.samples) {
      if (!has(x.lat) || (last && Core.metersBetween(last, x) < 1000)) continue;
      last = x;
      const p = CarMap.districtAt(shapes, x.lat, x.lng)?.province;
      if (p && !first.has(p)) first.set(p, x.t);
    }
    return (w.stamps = [...first].reverse());
  }
  function mapCard(w) {
    if (S.mapFailed) return '<section class="card"><p class="muted">โหลดแผนที่ไม่ได้ ลองเปิดแอปใหม่ตอนมีเน็ต</p></section>';
    const seen = shapes ? CarMap.visited(shapes, S.samples.filter((x) => has(x.lat)).map((x) => [x.lat, x.lng])) : new Set();
    const provinces = [...new Set([...seen].map((d) => d.province))], odo = S.samples.map((x) => x.odo).filter(has), km = odo.length ? odo[odo.length - 1] - odo[0] : 0;
    w.seen = seen;
    const car = S.samples[S.samples.length - 1], can = has(car?.range) && has(car?.lat), within = S.reach && can && shapes ? CarMap.provincesWithin(shapes, { lat: car.lat, lng: car.lng, km: car.range * ROAD }).size : 0;
    return `<section class="card mapcard"><div class="mapbox"><canvas id="map" role="img" aria-label="แผนที่ประเทศไทย ไปมาแล้ว ${provinces.length} จังหวัด ${seen.size} อำเภอ"></canvas>
        <div class="mapctl"><button data-act="mapIn" aria-label="ขยาย">${icon('plus')}</button><button data-act="mapOut" aria-label="ย่อ">${icon('minus')}</button><button data-act="mapMine" aria-label="ดูเฉพาะที่เคยไป">${icon('fit')}</button><button data-act="mapAll" aria-label="ดูทั้งประเทศ">${icon('country')}</button>${can ? `<button data-act="reach" aria-label="วงระยะที่แบตตอนนี้วิ่งถึง" aria-pressed="${!!S.reach}">${icon('reach')}</button>` : ''}</div>
        ${S.reach && can && !S.focus ? `<div class="mapnote"><span>แบต ${fmt(car.soc)}% ไปถึงราว ${within} จังหวัด</span><button class="link" data-act="reach">ปิด</button></div>` : ''}${S.focus ? `<div class="mapnote"><span>${esc(S.focus.title)}</span><button class="link" data-act="clearPath">ปิด</button></div>` : ''}</div>
      <div id="mapPick" aria-live="polite">${pickCard()}</div>
      <dl class="facts four"><div><dt>จังหวัด</dt><dd>${provinces.length}<small>จาก 77</small></dd></div><div><dt>อำเภอ</dt><dd>${seen.size}<small>จาก 928</small></dd></div><div><dt>สถานที่</dt><dd>${w.places.length}<small>แห่ง</small></dd></div><div><dt>ระยะ</dt><dd>${fmt(km)}<small>กม.</small></dd></div></dl></section>
      ${S.reach && can ? `<p class="muted">วงนี้คือ ${fmt(car.range * ROAD)} กม. ในแนวตรง จากที่รถบอกว่าวิ่งได้ ${fmt(car.range)} กม. หักเผื่อถนนอ้อม 25% ขับเร็วหรือขึ้นเขาจะได้น้อยกว่านี้</p>` : ''}
      ${provinces.length ? `<section class="card stack"><h2>ตราประทับจังหวัด</h2><div class="stamps">${stamps(w).map(([n, t]) => Art.stamp(esc(n), dayLabel(Core.localStamp(t)))).join('')}</div><div><button class="btn" data-act="shareMap">แชร์แผนที่เป็นรูป</button></div></section>` : ''}`;
  }
  const placeFacts = (p) => [`${p.count} ครั้ง`, p.ms >= 6e4 && `รวม ${span(p.ms)}`, p.nights && `ค้าง ${p.nights} คืน`, `ล่าสุด ${dayLabel(Core.localStamp(p.last))}`].filter(Boolean).join(' · ');
  function pickCard() {
    const p = S.pick;
    return p ? `<div class="picked"><p>${nameButton(p, world().spots)}</p><p class="muted">${placeFacts(p)}</p><p>${navLink([[p.lat, p.lng]], 'นำทางไปที่นี่')} ${mapPin(p)}</p></div>` : '';
  }
  function placeCards(w) {
    if (!w.places.length) return '<section class="card"><p class="muted">ยังไม่มีที่ที่รถจอดนานเกิน 10 นาที</p></section>';
    return `<section class="card"><ol class="entries">${w.places.slice(0, S.more).map((p, i) => `<li class="spot"><span class="av" aria-hidden="true">${i + 1}</span><div><p>${nameButton(p, w.spots)}</p><p class="muted">${placeFacts(p)}</p><p>${navLink([[p.lat, p.lng]])} <button class="link" data-act="showPlace" data-i="${i}">ดูบนแผนที่</button></p></div></li>`).join('')}</ol></section>
      ${w.places.length > S.more ? '<button class="btn" data-act="morePlaces">ดูเพิ่ม</button>' : ''}<p class="muted">แตะชื่อเพื่อตั้งชื่อเอง ชื่อจะใช้ทุกที่ในแอป</p>`;
  }
  function routeCards(w) {
    if (!w.routes.length) return '<section class="card stack"><h2>ยังไม่มีเส้นทาง</h2><p class="muted">ขับครั้งถัดไปแล้วเส้นทางจะขึ้นที่นี่เอง เปิดนำทางซ้ำได้</p></section>';
    return `<section class="card"><ul class="entries">${w.routes.slice(0, S.more).map((r, i) => `<li class="route"><p><b>${esc(placeLabel(r.from, w.spots))}</b> → <b>${esc(placeLabel(r.to, w.spots))}</b></p>
        <p class="muted">${[`${r.count} เที่ยว`, has(r.km) && `${r.count > 1 ? 'เฉลี่ย ' : ''}${fmt(r.km)} กม.`, has(r.ms) && span(r.ms), r.soc > 0 && `แบต ${fmt(r.soc)}%`].filter(Boolean).join(' · ')}</p>
        <p>${navLink(r.path, 'นำทางทางเดิม')} ${focusButton(i, 'route')}</p></li>`).join('')}</ul></section>
      ${w.routes.length > S.more ? '<button class="btn" data-act="morePlaces">ดูเพิ่ม</button>' : ''}<p class="muted">นำทางเริ่มจากจุดที่คุณอยู่ ผ่านจุดสำคัญของทางเดิมไม่เกิน 3 จุด Google Maps อาจเลือกถนนต่างจากเดิมบางช่วง</p>`;
  }
  function mountMap() {
    const el = $('#map');
    if (map) { S.mapView = map.view() || S.mapView; map.destroy(); map = null; }
    if (!el || !shapes) return;
    const w = world();
    map = CarMap.mount(el, shapes, { visited: w.seen, range: S.reach && !S.focus && has(S.samples.at(-1)?.range) && has(S.samples.at(-1)?.lat) ? { lat: S.samples.at(-1).lat, lng: S.samples.at(-1).lng, km: S.samples.at(-1).range * ROAD } : null, paths: w.drives.map((d) => d.path), focus: S.focus?.path, spots: w.places.map((p) => ({ ...p, name: placeLabel(p, w.spots), place: p })) },
      { view: S.mapView, onPick: (s) => { S.pick = s?.place || null; $('#mapPick').innerHTML = pickCard(); } });
    if (S.fitReach) { S.fitReach = false; setTimeout(() => map?.ring(), 120); }
    else if (!S.mapView && !S.focus && w.places.length) requestAnimationFrame(() => setTimeout(() => map?.mine(), 350));
  }
  function carHistory() {
    const { spots, days, drives } = world(), shown = days.slice(0, S.days);
    const row = (x) => x.type === 'drive'
      ? `<li class="leg"><p>${x.vague ? `ออกหลัง ${clock(x.from)} ถึง ${clock(x.to)}` : `ขับ ${span(x.to - x.from)}`} · ${!has(x.km) ? 'ไม่ทราบระยะ' : x.km < 1 ? 'ไม่ถึง 1 กม.' : fmt(x.km) + ' กม.'}${x.socUsed > 0 ? ` · ใช้แบต ${fmt(x.socUsed)}%` : ''}</p>${x.path.length > 1 ? `<p>${focusButton(drives.findIndex((d) => d.to === x.to), 'drive')} ${navLink(x.path, 'นำทางทางเดิม')}</p>` : ''}</li>`
      : `<li class="halt"><p>${nameButton(x, spots)} ${mapPin(x)}</p><p class="muted">${x.before && x.after ? 'จอดทั้งวัน' : x.before ? (x.open ? `จอดข้ามคืน อ่านล่าสุด ${clock(x.to)}` : `จอดข้ามคืน ออก ${clock(x.to)}`) : x.after ? `ถึง ${clock(x.from)} จอดข้ามคืน` : x.open ? `ถึง ${clock(x.from)} ยังจอดอยู่ตอนอ่านล่าสุด ${clock(x.to)}` : `${clock(x.from)} – ${clock(x.to)}`}${x.to - x.from >= 6e4 ? ` · รวม ${span(x.to - x.from)}` : ''}${x.socTo - x.socFrom >= 3 ? ` · แบตเพิ่ม ${fmt(x.socFrom)}→${fmt(x.socTo)}%` : ''}</p></li>`;
    return `${shown.map((d) => `<section class="card stack"><div><h2>${asDate(d.day).toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'short' })}</h2>
        <p class="muted">${d.items.some((x) => x.type === 'drive') ? [`วิ่ง ${fmt(d.km)} กม.`, d.driveMs && `ขับ ${span(d.driveMs)}`, d.socUsed && `ใช้แบต ${fmt(d.socUsed)}%`, d.km >= 50 && d.socUsed >= 5 && `ราว ${fmt((d.socUsed / 100) * BATTERY_KWH / d.km * 100, 1)} kWh/100 กม.`].filter(Boolean).join(' · ') : 'ไม่ได้ขับ'}</p></div>
        <ol class="line">${d.items.map(row).join('')}</ol></section>`).join('')}
      ${days.length > shown.length ? '<button class="btn" data-act="moreDays">ดูวันก่อนหน้า</button>' : ''}
      <p class="muted">แตะชื่อสถานที่เพื่อตั้งชื่อเอง เช่น บ้าน เวลาคลาดได้ราว 5 นาที และไม่มีข้อมูลช่วงที่ตัวเชื่อมบนคอมปิดอยู่</p>`;
  }

  // ---------- รายงาน ----------
  const CAR_KWH100 = 15.35; // ค่าจากผู้ผลิต (สเปกออสเตรเลีย แบต 58.3 kWh) ใช้จนกว่าจะมีเลขไมล์จริง
  const shareOf = () => { const b = Core.batteryShare(S.charges, BATTERY_KWH); return b?.plausible ? Math.min(1, b.share) : 0.92; };
  // ค่าจริงจากเลขไมล์ถ้ามี ไม่งั้นค่าประมาณ
  function bestPerKm() {
    const d = driveStats(), odo = S.samples.length ? latestOdo() : null, all = odo && Core.lifetimeCost(S.charges.filter((c) => !isDemo(c)), odo, { socStart: S.odos.find((o) => o.id === 'delivery')?.soc ?? null, socNow: [...S.samples].reverse().find((x) => has(x.soc))?.soc ?? null, pack: BATTERY_KWH });
    // ระยะที่เก็บจากรถยังสั้น % แบตปัดเศษมีผลมาก ใช้ยอดรวมตั้งแต่ออกรถก่อน
    if (d && d.perKm !== null && (d.km >= 300 || !all)) return { perKm: d.perKm, real: true, drive: d };
    if (all) return { perKm: all.perKm, real: true, all };
    const e = Core.estimatePerKm(S.charges, { carKwh100: CAR_KWH100, share: shareOf() });
    return e && { ...e, real: false };
  }
  const roughly = (x) => (x.real ? '' : 'ราว ');

  function barList(rows, unit) {
    const max = Math.max(...rows.map((r) => r.v)) || 1;
    return `<ol class="ranks plain">${rows.map((r) => `<li class="${r.on ? 'on' : ''}"><div class="top"><span class="name">${esc(r.name)}</span><span class="rate">${r.label ?? fmt(r.v)}${unit ? ` <small>${unit}</small>` : ''}</span></div>
      <div class="bar" style="width:${(r.v / max) * 100}%"></div>${r.note ? `<p class="muted">${esc(r.note)}</p>` : ''}</li>`).join('')}</ol>`;
  }
  function viewReport() {
    if (!S.charges.length) return emptyState();
    const all = Core.summarize(S.charges), sw = Core.cheapestSwitch(S.charges), bands = Core.timeBands(S.charges).filter((b) => b.count), r = Core.records(S.charges);
    const best = bands.filter((b) => b.perKwh !== null).sort((a, b) => a.perKwh - b.perKwh)[0];
    const rec = (label, c, value) => c && `<li><button class="entry" data-act="edit" data-id="${esc(c.id)}"><span>${label}<br><span class="muted">${esc([dayLabel(c.date), c.provider, c.station].filter(Boolean).join(' · '))}</span></span><span class="amt">${value}</span></button></li>`;
    return `<div class="stack"><div class="row"><h1>รายงาน</h1><button class="primary" data-act="sharePic">แชร์เป็นรูป</button></div>${demoNotice()}
      ${sw ? `<section class="card stack"><h2>ถ้าชาร์จที่ถูกสุดทุกครั้ง</h2><p class="rate-big">ประหยัดได้ ${fmt(sw.save)} <small>บาท</small></p>
        <p>${esc(sw.name)} ตกหน่วยละ ${fmt(sw.perKwh, 2)} บาท ส่วนคุณจ่ายเฉลี่ย ${fmt(all.perKwh, 2)} บาท</p><p class="muted">เทียบเฉพาะค่ายที่เคยชาร์จตั้งแต่ 2 ครั้ง</p></section>` : ''}
      ${speedCard()}<div class="stack cols"><section class="card stack"><h2>ชาร์จช่วงไหนบ่อย</h2>
        ${barList(bands.map((b) => ({ name: `${b.name} ${pad(b.from)}:00–${pad(b.to)}:00`, v: b.count, note: b.perKwh === null ? '' : `เฉลี่ย ${fmt(b.perKwh, 2)} บาท/kWh`, on: b.count === Math.max(...bands.map((x) => x.count)) })), 'ครั้ง')}
        ${best && bands.length > 1 ? `<p class="muted">ช่วง${best.name}จ่ายต่อหน่วยถูกสุด แต่ขึ้นกับค่ายที่ใช้ด้วย</p>` : ''}</section>
      <section class="card"><h2>สถิติของคุณ</h2><ul class="entries">${[rec('ถูกสุดต่อหน่วย', r.cheapest, r.cheapest && fmt(r.cheapest.cost / r.cheapest.kwh, 2) + ' บาท'), rec('แพงสุดต่อหน่วย', r.priciest, r.priciest && fmt(r.priciest.cost / r.priciest.kwh, 2) + ' บาท'),
        rec('ชาร์จเยอะสุด', r.biggest, r.biggest && fmt(r.biggest.kwh, 1) + ' kWh'), rec('ชาร์จเร็วสุด', r.fastest, r.fastest && fmt(Core.avgKw(r.fastest)) + ' kW')].filter(Boolean).join('')}</ul></section></div></div>`;
  }

  // ---------- การเดินทาง ----------
  const dayRange = (a, b) => (a === b ? `${dayLabel(a)} ${asDate(a).getFullYear() + 543}` : `${dayLabel(a)} – ${dayLabel(b)} ${asDate(b).getFullYear() + 543}`);
  const mapUrl = (v) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(has(v.lat) ? v.lat + ',' + v.lng : v.name);
  function visitRow(v, extra) {
    const n = Core.nightsOf(v);
    return `<li class="visit">${v.thumb ? `<img class="thumb" src="${esc(v.thumb)}" alt="">` : ''}<div class="info">
      <button data-act="editVisit" data-id="${esc(v.id)}">${esc(v.name)}</button>
      <p class="muted">${esc([Core.KINDS[v.kind], dayRange(v.date, Core.lastDay(v)), n && n + ' คืน', has(v.cost) && fmt(v.cost) + ' บาท', v.photoCount && v.photoCount + ' รูป', ...(extra || [])].filter(Boolean).join(' · '))}</p>
      ${v.note ? `<p class="note">${esc(v.note)}</p>` : ''}
      <a href="${esc(mapUrl(v))}" target="_blank" rel="noopener noreferrer">${has(v.lat) ? 'เปิดตำแหน่งในแผนที่' : 'ค้นชื่อนี้ในแผนที่'}</a></div></li>`;
  }
  function viewTravel() {
    return `<div class="stack"><div class="row"><h1>การเดินทาง</h1><button class="primary" data-act="newVisit">บันทึกสถานที่</button></div>${demoNotice()}
      <div class="seg" role="group" aria-label="มุมมอง" style="justify-self:start">${seg('travelBy', 'trips', 'ตามทริป')}${seg('travelBy', 'places', 'ตามสถานที่')}</div>
      ${S.travelBy === 'trips' ? tripList() : `<input class="search" id="search" type="search" aria-label="ค้นหาสถานที่" placeholder="ค้นหาชื่อ ทริป หรือบันทึก" value="${esc(S.query)}"><section class="card" id="placeList">${placeList()}</section>`}</div>`;
  }
  function tripList() {
    const loose = S.visits.filter((v) => !v.trip).reverse();
    const drive = driveStats();
    return Core.trips(S.visits, S.charges, S.odos).map((t) => `<section class="card"><h2>${esc(t.name)}</h2>
      <p class="muted">${[dayRange(t.start, t.end), t.visits.length + ' แห่ง', t.nights && t.nights + ' คืน', t.km && fmt(t.km) + ' กม.'].filter(Boolean).join(' · ')}</p>
      <p>รวม ${fmt(t.total)} บาท <span class="muted">(ที่เที่ยวและที่พัก ${fmt(t.spent)} · ชาร์จ ${t.chargeCount} ครั้ง ${fmt(t.chargeCost)})</span></p>
      ${t.km && drive && drive.perKm !== null ? `<p class="muted">ค่าไฟที่ใช้วิ่งจริงราว ${fmt(t.km * drive.perKm)} บาท</p>` : ''}
      <ul class="entries">${t.visits.map((v) => visitRow(v)).join('')}</ul></section>`).join('')
      + (loose.length ? `<section class="card"><h2>ไม่ได้อยู่ในทริป</h2><ul class="entries">${loose.map((v) => visitRow(v)).join('')}</ul></section>` : '');
  }
  function placeList() {
    const l = Core.landmarks(S.visits, S.query);
    return l.length ? `<ul class="entries">${l.map((p) => visitRow(p.last, [p.count > 1 && `ไปมาแล้ว ${p.count} ครั้ง`, p.last.trip])
      + (p.count > 1 ? `<li><details><summary>ครั้งก่อนหน้า</summary><ul class="entries">${p.visits.slice(1).map((v) => visitRow(v, [v.trip])).join('')}</ul></details></li>` : '')).join('')}</ul>` : '<p class="muted">ไม่พบสถานที่ที่ตรงกับคำค้น</p>';
  }

  let editingVisit = null, loc = null, photos = [], photosReady = true;
  async function openVisit(v) {
    const f = $('#visitForm'), e = f.elements;
    f.reset();
    editingVisit = v || null;
    loc = v && has(v.lat) ? { lat: v.lat, lng: v.lng } : null;
    photos = [];
    photosReady = !v?.photoCount;
    $('#visitTitle').textContent = v ? 'แก้ไขบันทึก' : 'บันทึกสถานที่';
    $('#visitError').textContent = '';
    $('#deleteVisit').hidden = !v;
    e.kind.innerHTML = Object.entries(Core.KINDS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
    const opts = (k) => [...new Set([...S.visits].reverse().map((x) => x[k]).filter(Boolean))].map((n) => `<option value="${esc(n)}">`).join('');
    $('#visitNames').innerHTML = opts('name');
    $('#tripNames').innerHTML = opts('trip');
    e.date.value = today();
    if (v) for (const k of ['name', 'kind', 'trip', 'date', 'endDate', 'note', 'cost', 'odo']) e[k].value = v[k] ?? '';
    syncKind(); showLoc(); showPhotos();
    $('#visitDlg').showModal();
    if (!photosReady) {
      const r = await DB.get('photos', v.id);
      if (editingVisit === v) { photos = [...(r?.data || []), ...photos].slice(0, 6); photosReady = true; showPhotos(); }
    }
  }
  function syncKind() {
    const stay = $('#visitForm').elements.kind.value === 'stay';
    $('#endDateWrap').hidden = !stay;
    $('#visitDateLabel').textContent = stay ? 'วันเช็กอิน' : 'วันที่ไป';
  }
  function showLoc(msg) {
    $('#locText').textContent = msg || (loc ? `บันทึกพิกัดแล้ว ${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}` : '');
    $('#locClear').hidden = !loc;
  }
  function showPhotos() {
    $('#photos').innerHTML = photos.map((p, i) => `<figure><img src="${esc(p)}" alt="รูปที่ ${i + 1}"><button type="button" class="link danger" data-act="removePhoto" data-i="${i}">เอาออก</button></figure>`).join('');
  }
  async function saveVisit() {
    const f = $('#visitForm'), e = f.elements;
    const v = { id: editingVisit?.id || newId(), name: e.name.value.trim(), kind: e.kind.value, trip: e.trip.value.trim(), date: e.date.value, endDate: e.kind.value === 'stay' ? e.endDate.value : '', note: e.note.value.trim(), cost: Core.parseNum(e.cost.value), odo: Core.parseNum(e.odo.value), lat: loc?.lat ?? null, lng: loc?.lng ?? null };
    const err = !v.name ? 'ใส่ชื่อสถานที่ด้วย' : !v.date ? 'ใส่วันที่ด้วย' : v.endDate && v.endDate < v.date ? 'วันเช็กเอาต์ต้องไม่ก่อนวันเช็กอิน' : !photosReady ? 'กำลังโหลดรูป รอสักครู่' : numError(f, v);
    $('#visitError').textContent = err;
    if (err) return;
    v.photoCount = photos.length;
    v.photoFiles = []; // คำนวณใหม่ตอนซิงก์
    v.updatedAt = Date.now();
    v.thumb = photos.length ? await shrink(await (await fetch(photos[0])).blob(), 220) : '';
    await DB.write([['visits', 'put', v], photos.length ? ['photos', 'put', { id: v.id, data: photos }] : ['photos', 'delete', v.id]]);
    $('#visitDlg').close();
    S.tab = 'travel';
    await reload();
    queueSync();
    toast('บันทึกแล้ว');
    navigator.storage?.persist?.().catch(() => {});
  }

  function syncCard() {
    const c = S.sync;
    if (!c) {
      const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
      const url = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({ name: 'ora5-app', description: 'สมุดชาร์จ ORA 5', contents: 'write', expires_in: '366', ...(owner && { target_name: owner }) });
      return `<section class="card stack"><h2>สำรองอัตโนมัติ</h2>
        <p>เก็บสำเนาไว้ใน GitHub repo ส่วนตัวของคุณ ทุกครั้งที่บันทึก เปลี่ยนเครื่องก็ดึงกลับมาได้</p>
        <ol class="steps"><li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">เปิดหน้าสร้างโทเคน</a></li>
          <li>ที่ Repository access เลือก <b>Only select repositories</b> แล้วเลือก repo เก็บข้อมูลอันเดียว</li>
          <li>ตรวจว่า Permissions มี Contents เป็น <b>Read and write</b> แล้วกดสร้าง</li>
          <li>คัดลอกโทเคนมาวางที่นี่ โทเคนจะอยู่ในเครื่องนี้เท่านั้น</li></ol>
        <form id="syncForm" class="stack" novalidate>
          <label class="field">repo เก็บข้อมูล<input name="repo" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(owner && owner + '/ora5-data')}" placeholder="ชื่อบัญชี/ora5-data"></label>
          <label class="field">โทเคน<input name="token" type="password" autocomplete="off" placeholder="github_pat_..."></label>
          <p class="error" id="syncError" role="alert"></p>
          <div><button class="primary">เชื่อมและสำรองเลย</button></div></form></section>`;
    }
    return `<section class="card stack"><h2>สำรองอัตโนมัติ</h2>
      <p>${S.syncing ? 'กำลังสำรอง' : S.syncError ? `<span class="error">${esc(S.syncError)}</span>` : c.last ? `เรียบร้อย ล่าสุด ${esc(new Date(c.last).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }))}` : 'ยังไม่เคยสำรอง'}</p>
      <p class="muted">เก็บที่ ${esc(c.repo)} ทั้งรายการชาร์จ เลขไมล์ และรูป แอปส่งและดึงของใหม่ให้เองทุกนาทีที่เปิดอยู่ รูปที่ลบในแอปยังอยู่ในประวัติของ repo</p>
      <div class="row" style="justify-content:flex-start"><button class="btn" data-act="syncNow" ${S.syncing ? 'disabled' : ''}>ซิงก์ตอนนี้</button><button class="link danger" data-act="syncOff">เลิกเชื่อม</button></div></section>`;
  }
  const oldReceipts = () => S.charges.filter((c) => c.hasReceipt && !c.rescanned && !c.end && !isDemo(c));
  function viewData() {
    const old = oldReceipts().length;
    return `<div class="stack"><div class="row back"><button class="icon" data-tab="home" aria-label="กลับ"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.500 5-7 7 7 7"/></svg></button><h1>ตั้งค่าและข้อมูล</h1></div>
      <p class="muted">การชาร์จ ${fmt(S.charges.length)} รายการ${S.visits.length ? ` และสถานที่ ${fmt(S.visits.length)} บันทึก` : ''}</p>
      ${syncCard()}
      ${old ? `<section class="card stack"><h2>เติมข้อมูลจากใบเสร็จเดิม</h2><p class="muted">มี ${old} ใบที่บันทึกก่อนแอปรู้จักเวลาจบ ส่วนลด และรหัสตู้ แอปจะอ่านซ้ำและเติมเฉพาะช่องที่ว่าง ไม่แก้ยอดเงินหรือ kWh</p><div><button class="btn" data-act="rescan">อ่านใบเสร็จเดิมอีกครั้ง</button></div></section>` : ''}
      <p class="muted">ชื่อปั๊ม ห้าง และตู้ชาร์จบางส่วนมาจาก © ผู้ร่วมสร้าง <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> เก็บไว้ในแอป ไม่ส่งตำแหน่งรถออกไป</p>
      <section class="card stack"><h2>ไฟล์สำรอง</h2>
        <p class="muted">เก็บเป็นไฟล์เดียวรวมรูปทั้งหมด เผื่อไม่อยากใช้ GitHub หรืออยากมีอีกสำเนา</p>
        <div class="row" style="justify-content:flex-start"><button class="btn" data-act="backup">บันทึกไฟล์สำรอง</button>
        <label class="btn">นำเข้าไฟล์สำรอง<input id="restoreInput" class="sr" type="file" accept=".json,application/json"></label></div></section>
      <section class="card stack"><h2>ส่งออก CSV</h2><p class="muted">เปิดใน Excel หรือ Google Sheets ได้</p>
        <div class="row" style="justify-content:flex-start"><button class="btn" data-act="csvAll">ทั้งหมด</button><button class="btn" data-act="csvMonth">เฉพาะ${monthLong(S.month)}</button>${S.visits.length ? '<button class="btn" data-act="csvVisits">การเดินทาง</button>' : ''}</div></section></div>`;
  }

  // ---------- ซิงก์ ----------
  let syncTimer, syncAgain = false;
  const queueSync = (ms = 2500) => { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); };
  async function syncNow() {
    clearTimeout(syncTimer);
    syncTimer = 0;
    if (!S.sync) return;
    if (S.syncing) { syncAgain = true; return; }
    S.syncing = true;
    const before = S.syncError;
    refreshData();
    try {
      const r = await Sync.run();
      S.syncError = '';
      S.syncing = false;
      await reload(r.changed);
    } catch (e) { console.warn(e); S.syncError = e.message; }
    S.syncing = false;
    refreshData();
    if (S.tab === 'home' && before !== S.syncError) render();
    if (syncAgain) { syncAgain = false; queueSync(); }
  }
  // ดึงของใหม่เองตอนเปิดแอปอยู่ เว้นตอนกำลังกรอกหรือเปิดหน้าต่างค้างไว้ เพราะการวาดใหม่จะรบกวน
  const busyUi = () => !!document.querySelector('dialog[open]') || !!document.activeElement?.closest('#view input, #view select, #view textarea');
  async function checkNews() {
    if (!S.sync || S.syncing || document.visibilityState !== 'visible' || busyUi()) return;
    try {
      if (S.syncError || (await Sync.hasNews())) { if (!busyUi()) await syncNow(); }
      else if (S.sync) { S.sync.last = Date.now(); refreshData(); }
    } catch (e) { console.warn(e); } // ไม่มีเน็ตชั่วคราว รอบหน้าลองใหม่
  }
  // วาดหน้าใหม่เฉพาะหน้าที่แสดงสถานะซิงก์ และไม่รบกวนตอนกำลังพิมพ์
  function refreshData() { if (S.tab === 'data' && !$('#syncForm')) render(); }

  // อ่านใบเสร็จที่บันทึกไว้แล้ว เติมเฉพาะรายละเอียดที่ยังว่าง
  async function rescan() {
    const list = oldReceipts();
    let filled = 0;
    for (const [i, { id }] of list.entries()) {
      toast(`กำลังอ่านใบที่ ${i + 1} จาก ${list.length}`);
      const img = await DB.get('receipts', id);
      const p = img ? parse(await OCR.read(img.data)) : {};
      const c = await DB.get('charges', id); // อ่านใหม่เผื่อมีการแก้ระหว่างรอ
      if (!c) continue;
      const add = {};
      if (!c.station && p.station && (!c.provider || !p.provider || p.provider === c.provider)) add.station = p.station;
      if (!c.end && p.end > c.date && p.end.slice(0, 10) <= Core.shiftDay(c.date.slice(0, 10), 1)) add.end = p.end;
      if (!has(c.listPrice) && p.listPrice > c.cost) add.listPrice = p.listPrice;
      for (const k of ['ref', 'charger', 'peak']) if (!c[k] && p[k]) add[k] = p[k];
      if (!has(c.socBefore) && !has(c.socAfter) && has(p.socBefore) && has(p.socAfter)) Object.assign(add, { socBefore: p.socBefore, socAfter: p.socAfter });
      if (Object.keys(add).length) filled++;
      await DB.write([['charges', 'put', { ...c, ...add, rescanned: true, updatedAt: Date.now() }]]);
    }
    await reload();
    queueSync();
    toast(`เติมข้อมูลได้ ${filled} จาก ${list.length} ใบ`);
  }

  // ---------- ฟอร์มการชาร์จ ----------
  let carSession = null; // เปิดฟอร์มจากครั้งที่รถชาร์จ ใช้เวลาจากรถถ้าใบเสร็จไม่มีวันที่
  async function openCharge(c, from) {
    carSession = from || null;
    const f = $('#chargeForm');
    f.reset();
    editing = c || null;
    receipt = undefined;
    scanId++;
    touched.clear();
    f.querySelectorAll('.filled').forEach((x) => x.classList.remove('filled'));
    setScan('');
    $('#more').open = !!c;
    showQueue();
    $('#deleteCharge').hidden = !c;
    $('#chargeError').textContent = '';
    $('#receiptInput').value = '';
    f.elements.date.value = c ? c.date : nowLocal();
    f.elements.odo.value = '';
    $('#carHint').innerHTML = has(c?.odo) || has(c?.lat) ? [c.auto && 'สร้างจากข้อมูลรถ แก้ตัวเลขได้', has(c.odo) && `เลขไมล์ตอนชาร์จ ${fmt(c.odo)} กม.`, has(c.lat) && `${esc(placeLabel(c))} ${mapPin(c)}`].filter(Boolean).join(' · ') : !c && S.samples.length ? 'เลขไมล์กับ % แบตจะเติมจากรถให้เองหลังบันทึก' : '';
    if (c) for (const k of ['provider', 'station', 'note', 'cost', 'kwh', 'odo', 'socBefore', 'socAfter', 'end', 'listPrice', 'ref', 'charger', 'peak']) f.elements[k].value = c[k] ?? '';
    if (from) {
      const s = stationFor(from);
      for (const [k, v] of Object.entries({ date: Core.localStamp(from.from), end: Core.localStamp(from.to), socBefore: from.socFrom, socAfter: from.socTo, provider: s?.provider, station: s?.station })) f.elements[k].value = v ?? '';
      setScan(`เวลา % แบต${s ? ' และสถานที่' : ''} มาจากรถแล้ว เหลือใบเสร็จหรือยอดเงินกับ kWh`);
    }
    $('#places').innerHTML = c || from ? '' : Core.frequentPlaces(S.charges, 6).map((p) =>
      `<button type="button" data-act="pick" data-provider="${esc(p.provider)}" data-station="${esc(p.station)}" aria-pressed="false">${esc([p.provider, p.station].filter(Boolean).join(' · '))}</button>`).join('');
    const names = [...new Set([...Core.frequentPlaces(S.charges, 99).map((p) => p.provider), ...PROVIDERS])];
    $('#providers').innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
    showReceipt(null);
    hints();
    $('#chargeDlg').showModal();
    if (c?.hasReceipt) {
      const r = await DB.get('receipts', c.id);
      if (editing === c && receipt === undefined) showReceipt(r?.data);
    }
  }
  function showReceipt(src) {
    $('#receiptZoom').hidden = $('#receiptRemove').hidden = !src;
    $('#receiptZoom').classList.remove('full');
    $('#scanLabel').textContent = src ? 'เปลี่ยนรูปใบเสร็จ' : 'อ่านจากรูปใบเสร็จ';
    if (src) $('#receiptImg').src = src; else $('#receiptImg').removeAttribute('src');
  }
  // ---------- อ่านใบเสร็จ ----------
  let scanId = 0; // เปลี่ยนเมื่อเปิดฟอร์มใหม่หรือเลือกรูปใหม่ ผลของรอบเก่าจะถูกทิ้ง
  const touched = new Set(); // ช่องที่ผู้ใช้แก้เอง ห้ามเขียนทับ
  let shot = ''; // เวลาที่ถ่ายรูป ใช้เมื่อใบเสร็จไม่มีวันที่
  const SCAN_LABEL = { cost: 'ค่าใช้จ่าย', kwh: 'พลังงาน', provider: 'ค่าย', station: 'สถานี', date: 'วันที่', socBefore: '% แบต', end: 'เวลาจบ', listPrice: 'ราคาก่อนลด', charger: 'รหัสตู้', ref: 'เลขอ้างอิง' };
  function setScan(msg, progress) {
    $('#scanStatus').textContent = msg;
    const p = $('#scanProgress');
    p.hidden = progress === undefined;
    if (progress > 0) p.value = progress; else p.removeAttribute('value');
  }
  const dupText = (c) => `ใบนี้บันทึกไว้แล้ว (${[dayLabel(c.date) + ' ' + c.date.slice(11), c.provider, has(c.cost) && num(c.cost) + ' บาท'].filter(Boolean).join(' · ')})`;
  const sureDup = () => (editing ? null : Core.findDuplicate(S.charges, readCharge()))?.sure;
  let batch = false, skipped = 0; // เลือกมาหลายใบ: ใบที่ซ้ำแน่จะถูกข้ามเอง
  async function nextReceipt() {
    const next = queue.shift();
    if ($('#chargeDlg').open) $('#chargeDlg').close();
    if (next) { await openCharge(); takeReceipt(next); return; }
    if (skipped) toast(`เสร็จแล้ว ข้ามใบที่ซ้ำ ${skipped} ใบ`);
    batch = false;
    skipped = 0;
  }
  let queue = []; // ใบเสร็จที่เลือกมาพร้อมกันและรอตรวจทีละใบ
  async function takeReceipt(file) {
    const id = ++scanId;
    setScan('กำลังเปิดรูป', 0);
    try {
      const [src, sharp] = [await shrink(file), await shrink(file, 2400)];
      if (id !== scanId) return;
      shot = await shotTime(file);
      receipt = src;
      showReceipt(src);
      await scanReceipt(sharp);
    } catch (e) { if (id === scanId) setScan(e.message); }
  }
  function showQueue() {
    $('#chargeTitle').textContent = editing ? 'แก้ไขการชาร์จ' : queue.length ? `บันทึกการชาร์จ (รออีก ${queue.length} ใบ)` : 'บันทึกการชาร์จ';
    $('#saveCharge').textContent = queue.length ? 'บันทึก แล้วดูใบถัดไป' : 'บันทึก';
  }
  async function scanReceipt(src) {
    const id = ++scanId;
    setScan('กำลังเตรียมตัวอ่าน ครั้งแรกอาจใช้เวลาสักครู่', 0);
    try {
      const text = await OCR.read(src, (p) => { if (id === scanId && p !== null) setScan('กำลังอ่านใบเสร็จ', p); });
      if (id !== scanId) return;
      let r = parse(text);
      // ยอดหรือ kWh หาย: อ่านอีกรอบด้วยภาพที่ปรับให้คมขึ้น แล้วเติมเฉพาะที่ขาด
      const odd = (x) => !has(x.cost) || !has(x.kwh) || x.cost / x.kwh > 30 || x.cost / x.kwh < 1;
      if (odd(r)) {
        const again = await OCR.read(src, (p) => { if (id === scanId && p !== null) setScan('อ่านยังไม่ครบ ลองอีกรอบ', p); }, true).catch(() => '');
        if (id !== scanId) return;
        const r2 = parse(again), joined = parse(`${text}\n${again}`);
        r = has(r.cost) && has(r.kwh) && !odd(r2) ? { ...r, ...r2 } : { ...r2, ...r, ...(has(r.cost) && !has(r.kwh) && has(joined.kwh) ? { cost: joined.cost, kwh: joined.kwh } : {}) };
      }
      fillFrom(r);
      if (batch && !touched.size && sureDup()) { skipped++; await nextReceipt(); }
    } catch (e) {
      console.error(e);
      if (id === scanId) setScan(`${e?.message || 'อ่านรูปไม่สำเร็จ'} แนบรูปไว้ให้แล้ว กรอกเองได้เลย`);
    }
  }
  const parse = (text) => Core.parseReceipt(text, { today: today(), charges: S.charges });
  // เวลาถ่ายที่ฝังในรูป (EXIF เก็บเป็นข้อความ) ถ้าไม่มีใช้วันที่ของไฟล์ เว้นแต่เพิ่งถูกสร้างตอนเลือกรูป
  async function shotTime(file) {
    const head = new TextDecoder('latin1').decode(await file.slice(0, 262144).arrayBuffer());
    const m = head.match(/(20[2-4]\d):(0[1-9]|1[0-2]):([0-3]\d) ([0-2]\d):([0-5]\d):[0-5]\d/);
    const s = m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : Date.now() - file.lastModified > 12e4 ? Core.localStamp(file.lastModified) : '';
    return s && s <= nowLocal() ? s : '';
  }
  function fillFrom(r) {
    const e = $('#chargeForm').elements;
    let guess = '';
    if (!r.day && !editing && !touched.has('date')) {
      const byCar = carSession ? Core.localStamp(carSession.from) : Core.undatedCharge(S.samples, S.charges, r.kwh);
      r.date = byCar || shot || undefined;
      guess = carSession ? 'ใบนี้ไม่มีวันที่ ใช้เวลาที่รถชาร์จ' : byCar ? 'ใบนี้ไม่มีวันที่ ใช้เวลาที่รถชาร์จปริมาณใกล้กัน' : shot ? 'ใบนี้ไม่มีวันที่ ใช้เวลาที่ถ่ายรูปแทน ช่วยตรวจเวลาเริ่มชาร์จ' : '';
    }
    if (r.day) r.date = r.day + 'T' + (r.time || e.date.value.slice(11, 16) || '12:00');
    const got = [];
    for (const k of ['cost', 'kwh', 'provider', 'station', 'date', 'socBefore', 'socAfter', 'end', 'listPrice', 'charger', 'ref', 'peak']) {
      const el = e[k];
      if (el.classList.contains('filled')) { el.classList.remove('filled'); if (k !== 'date') el.value = ''; }
      if (!has(r[k]) || touched.has(k) || (editing && el.value)) continue;
      el.value = r[k];
      el.classList.add('filled');
      if (SCAN_LABEL[k]) got.push(SCAN_LABEL[k]);
    }
    if (!r.end && !editing && e.end.value && e.end.value < e.date.value) e.end.value = '';
    const miss = ['cost', 'kwh'].filter((k) => !e[k].value).map((k) => SCAN_LABEL[k]);
    if (!r.day && !r.date && !touched.has('date') && !editing) miss.push('วันที่');
    setScan(got.length ? `อ่านได้: ${got.join(', ')} ตรวจเทียบกับรูปก่อนบันทึก${miss.length ? `\nไม่เจอ: ${miss.join(', ')} ช่วยใส่เอง` : ''}${guess ? '\n' + guess : ''}`
      : 'หาข้อมูลในใบเสร็จไม่เจอ ลองรูปที่ชัดและตรงกว่านี้ หรือกรอกเอง');
    hints();
  }

  function readCharge() {
    const e = $('#chargeForm').elements;
    const o = { date: e.date.value.slice(0, 16), provider: e.provider.value.trim(), station: e.station.value.trim(), note: e.note.value.trim(), end: e.end.value.slice(0, 16), ref: e.ref.value.trim(), charger: e.charger.value.trim(), peak: e.peak.value };
    for (const k of ['cost', 'kwh', 'odo', 'socBefore', 'socAfter', 'listPrice']) o[k] = Core.parseNum(e[k].value);
    return o;
  }
  function hints() {
    const o = readCharge(), h = $('#rateHint');
    h.className = 'hint';
    h.textContent = '';
    if (has(o.cost) && o.kwh > 0) {
      const r = o.cost / o.kwh;
      h.textContent = `ตกหน่วยละ ${fmt(r, 2)} บาท`;
      if (r > 20) { h.textContent += ' สูงผิดปกติ ลองเช็กตัวเลขอีกครั้ง'; h.classList.add('warn'); }
    } else if (!has(o.kwh) && o.socAfter > o.socBefore && has(o.socBefore)) {
      h.textContent = `จาก % แบต น่าจะเข้าแบตราว ${fmt((o.socAfter - o.socBefore) / 100 * BATTERY_KWH, 1)} kWh (ตู้มักคิดมากกว่านี้เล็กน้อย)`;
    }
    const dup = Core.findDuplicate(S.charges, { ...o, id: editing?.id });
    $('#dupHint').textContent = !dup ? '' : dup.sure ? dupText(dup.charge) : 'มีรายการวันเดียวกันยอดเท่ากันอยู่แล้ว ถ้าเป็นคนละครั้งบันทึกต่อได้';
    $('#stations').innerHTML = [...new Set(S.charges.filter((c) => c.station && (!o.provider || c.provider === o.provider)).map((c) => c.station))].map((s) => `<option value="${esc(s)}">`).join('');
    document.querySelectorAll('#places button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.provider === o.provider && b.dataset.station === o.station));
  }

  const NUM_LABEL = { cost: 'ค่าใช้จ่าย', kwh: 'พลังงาน', socBefore: 'แบตก่อนชาร์จ', socAfter: 'แบตหลังชาร์จ', listPrice: 'ราคาก่อนลด' };
  function numError(form, obj) {
    for (const k in NUM_LABEL) {
      const el = form.elements[k];
      if (el && el.value.trim() && !(obj[k] >= 0 && has(obj[k]))) { const box = el.closest('details'); if (box) box.open = true; el.focus(); return `${NUM_LABEL[k]}ต้องเป็นตัวเลขไม่ติดลบ`; }
    }
    return '';
  }
  function chargeError(o) {
    const e = numError($('#chargeForm'), o);
    if (e) return e;
    if (!o.date) return 'ใส่วันและเวลาด้วย';
    if (o.socBefore > 100 || o.socAfter > 100) return 'แบตเตอรี่ต้องไม่เกิน 100%';
    if (has(o.socBefore) && has(o.socAfter) && o.socAfter < o.socBefore) return 'แบตหลังชาร์จต้องไม่น้อยกว่าก่อนชาร์จ';
    if (o.end && (o.end < o.date || Date.parse(o.end) - Date.parse(o.date) > 2 * 864e5)) { $('#more').open = true; return 'เวลาจบต้องอยู่หลังเวลาเริ่ม และไม่เกิน 2 วัน'; }
    if (sureDup()) return 'ใบนี้มีอยู่แล้ว จึงไม่บันทึกซ้ำ';
    const pic = typeof receipt === 'string' || (receipt === undefined && editing?.hasReceipt);
    if (!o.provider && !o.station && !has(o.cost) && !has(o.kwh) && !pic) return 'ใส่อย่างน้อยหนึ่งอย่าง: ค่าย ค่าใช้จ่าย พลังงาน หรือรูปใบเสร็จ';
    return '';
  }
  async function saveCharge() {
    const o = readCharge(), err = chargeError(o);
    $('#chargeError').textContent = err;
    if (err) return;
    const id = editing?.id || newId();
    const c = { ...o, id, lat: editing?.date === o.date ? editing.lat ?? null : null, lng: editing?.date === o.date ? editing.lng ?? null : null, hasReceipt: receipt === undefined ? !!editing?.hasReceipt : receipt !== null,
      receiptFile: receipt === undefined ? editing?.receiptFile || '' : '', rescanned: receipt === undefined ? !!editing?.rescanned : receipt !== null, updatedAt: Date.now() };
    const ops = [['charges', 'put', c]];
    if (typeof receipt === 'string') ops.push(['receipts', 'put', { id, data: receipt }]);
    if (receipt === null) ops.push(['receipts', 'delete', id]);
    await DB.write(ops);
    S.month = Core.monthOf(c) > today().slice(0, 7) ? S.month : Core.monthOf(c);
    $('#chargeDlg').close();
    await reload();
    queueSync();
    toast(Core.isPending(c) ? 'บันทึกแล้ว ค่อยกลับมากรอกที่เหลือได้' : 'บันทึกแล้ว');
    await nextReceipt();
    navigator.storage?.persist?.().catch(() => {});
  }

  // ย่อรูปก่อนเก็บ ให้ยังอ่านตัวเลขได้แต่ไม่กินที่
  async function shrink(file, size = 1800) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('เปิดรูปนี้ไม่ได้')); });
      const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.naturalWidth * k));
      cv.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', 0.8);
    } finally { URL.revokeObjectURL(url); }
  }

  // ---------- ไฟล์ ----------
  async function saveFile(name, text, type) {
    const file = new File([text], name, { type });
    // iPhone: แผ่นแชร์ให้เลือกเก็บลง Files/iCloud ได้ ส่วนคอมดาวน์โหลดตรง
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function restore(file) {
    let b;
    try { b = Core.parseBackup(await file.text()); } catch (e) { return toast(e instanceof SyntaxError ? 'ไฟล์นี้อ่านไม่ได้' : e.message); }
    if (!confirm(`นำเข้าการชาร์จ ${b.charges.length} รายการ และสถานที่ ${b.visits.length} บันทึก รายการเดิมที่ซ้ำกันจะถูกแทนที่ด้วยข้อมูลในไฟล์ ทำต่อไหม`)) return;
    // นับเป็นการแก้ตอนนี้ เพื่อให้รายการที่เคยลบแล้วกลับมาได้
    const at = Date.now();
    await DB.write([...b.charges.map((c) => ['charges', 'put', { ...c, updatedAt: at }]), ...b.receipts.map((r) => ['receipts', 'put', r]), ...b.visits.map((v) => ['visits', 'put', { ...v, updatedAt: at }]), ...b.odos.map((o) => ['odos', 'put', { ...o, updatedAt: at }]), ...b.places.map((o) => ['places', 'put', { ...o, updatedAt: at }]), ...b.photos.map((p) => ['photos', 'put', p])]);
    await reload();
    queueSync();
    toast(`นำเข้าแล้ว ${b.charges.length + b.visits.length} รายการ${b.skipped ? ` ข้ามที่ผิดรูปแบบ ${b.skipped}` : ''}`);
  }

  function demoData() {
    const places = [['EA Anywhere', 'บางนา', 7.5], ['MEA EV', 'คลองเตย', 7.2], ['Spark EV', 'พระราม 9', 8.2], ['iGreen+', 'รังสิต', 6.9], ['ชาร์จที่บ้าน', '', 4.3]];
    const out = [], end = Date.now();
    let odo = 3200;
    for (let i = 0; i < 46; i++) {
      const t = new Date(end - (46 - i) * 6 * 864e5), [provider, station, rate] = places[(i * 7 + (i % 3)) % 5];
      const kwh = 20 + ((i * 13) % 22);
      odo += Math.round(kwh * 6.6);
      const before = 12 + ((i * 5) % 20);
      out.push({ id: 'demo-' + i, date: `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(8 + (i % 12))}:30`, provider, station, kwh, cost: i === 45 ? null : Math.round(kwh * rate), odo, socBefore: before, socAfter: Math.min(100, before + Math.round(kwh * 0.92 / BATTERY_KWH * 100)), note: '', hasReceipt: false });
    }
    return out;
  }

  // ---------- เหตุการณ์ ----------
  let placeAt = null;
  $('#placeForm').elements.home.addEventListener('change', (ev) => { $('#rateWrap').hidden = !ev.target.checked; });
  $('#placeForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const e = ev.target.elements, name = e.name.value.trim(), rate = e.home.checked ? Core.parseNum(e.rate.value) : null, { at, old } = placeAt;
    const err = !name ? 'ใส่ชื่อด้วย' : e.home.checked && !(rate > 0 && rate < 30) ? 'ใส่ค่าไฟต่อหน่วยเป็นตัวเลข เช่น 4.5' : '';
    $('#placeError').textContent = err;
    if (err) return;
    try {
      const { rate: _, ...keep } = old || {};
      await DB.write([['places', 'put', { ...at, ...keep, id: old?.id || newId(), name, ...(rate ? { rate } : {}), updatedAt: Date.now() }]]);
      const n = S.charges.length;
      $('#placeDlg').close(); await reload(); queueSync();
      toast(S.charges.length > n ? `บันทึกแล้ว เพิ่มการชาร์จที่บ้าน ${S.charges.length - n} ครั้ง` : 'บันทึกแล้ว');
    } catch (x) { fail(x); }
  });
  const find = (arr, el) => arr.find((x) => x.id === el.dataset.id);
  const acts = {
    new: () => { queue = []; batch = false; skipped = 0; openCharge(); },
    newFrom: (el) => { queue = []; batch = false; skipped = 0; openCharge(null, waiting().find((m) => m.from === +el.dataset.from)); },
    edit: (el) => { queue = []; batch = false; skipped = 0; openCharge(find(S.charges, el)); },
    close: (el) => { if (queue.length && el.closest('#chargeDlg') && !confirm(`ยังเหลืออีก ${queue.length} ใบที่ยังไม่ได้ดู ปิดเลยไหม`)) return; el.closest('dialog').close(); },
    pick: (el) => { const e = $('#chargeForm').elements; e.provider.value = el.dataset.provider; e.station.value = el.dataset.station; for (const k of ['provider', 'station']) { touched.add(k); e[k].classList.remove('filled'); } hints(); e.cost.focus(); },
    zoomReceipt: (el) => el.classList.toggle('full'),
    pasteReceipt: async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* ผู้ใช้ไม่อนุญาตหรือเบราว์เซอร์ไม่รองรับ */ }
      if (!text.trim()) return setScan('ยังไม่มีข้อความที่คัดลอกไว้ เปิดรูปในแอปรูปภาพ กดค้างที่ตัวหนังสือ เลือกทั้งหมด แล้วคัดลอก');
      scanId++;
      fillFrom(parse(text));
    },
    removeReceipt: () => { scanId++; setScan(''); receipt = null; $('#receiptInput').value = ''; showReceipt(null); },
    deleteCharge: async () => {
      if (!confirm('ลบรายการนี้ รวมถึงรูปใบเสร็จ? กู้คืนไม่ได้')) return;
      await DB.write([['charges', 'delete', editing.id], ['receipts', 'delete', editing.id], ['tombs', 'put', { id: 'charges:' + editing.id, at: Date.now() }]]);
      $('#chargeDlg').close(); await reload(); queueSync(); toast('ลบแล้ว');
    },
    prevMonth: () => { S.month = Core.shiftMonth(S.month, -1); render(); },
    nextMonth: () => { S.month = Core.shiftMonth(S.month, 1); render(); },
    mapIn: () => map?.zoom(1.8),
    mapOut: () => map?.zoom(1 / 1.8),
    mapMine: () => map?.mine(),
    mapAll: () => map?.country(),
    shareMap: async () => { const b = await map?.picture(); if (b) await saveFile(`ora5-map-${today()}.png`, b, 'image/png'); },
    clearPath: () => { S.focus = null; render(); },
    showPath: (el) => {
      const w = world(), r = el.dataset.kind === 'route' ? w.routes[+el.dataset.i] : w.drives[+el.dataset.i];
      if (!r) return;
      const title = el.dataset.kind === 'route' ? `${placeLabel(r.from, w.spots)} → ${placeLabel(r.to, w.spots)}` : `${dayLabel(Core.localStamp(r.to))} ${clock(r.from)} – ${clock(r.to)}`;
      map?.destroy(); map = null;
      Object.assign(S, { focus: { path: r.path, title }, mapView: null, pick: null, carView: 'map' });
      render(); scrollTo(0, 0);
    },
    showPlace: (el) => {
      const p = world().places[+el.dataset.i];
      Object.assign(S, { focus: null, pick: p, carView: 'map' });
      render(); scrollTo(0, 0); setTimeout(() => map?.at(p.lat, p.lng), 60);
    },
    morePlaces: () => { S.more += 30; render(); },
    moreDays: () => { S.days += 14; render(); },
    namePlace: (el) => {
      const at = { lat: +el.dataset.lat, lng: +el.dataset.lng }, old = Core.nearestPlace(S.places, at), e = $('#placeForm').elements;
      placeAt = { at, old };
      e.name.value = old?.name || (el.dataset.home ? 'บ้าน' : '');
      e.home.checked = old?.rate > 0 || !!el.dataset.home;
      e.rate.value = old?.rate ?? '';
      $('#rateWrap').hidden = !e.home.checked;
      $('#placeError').textContent = '';
      $('#deletePlace').hidden = !old;
      $('#placeDlg').showModal();
    },
    deletePlace: async () => {
      const { old } = placeAt;
      await DB.write([['places', 'delete', old.id], ['tombs', 'put', { id: 'places:' + old.id, at: Date.now() }]]);
      $('#placeDlg').close(); await reload(); queueSync();
    },
    syncNow: () => syncNow(),
    syncOff: async () => { if (!confirm('เลิกเชื่อมกับ GitHub? ข้อมูลในเครื่องและใน repo ยังอยู่ แต่จะไม่สำรองอัตโนมัติ')) return; await Sync.disconnect(); S.syncError = ''; await reload(); },
    rescan: () => rescan(),
    demo: async () => { await DB.write(demoData().map((c) => ['charges', 'put', c])); S.tab = 'home'; S.month = Core.monthOf(demoData().at(-1)); await reload(); },
    clearDemo: async () => {
      await DB.write([...S.charges.filter(isDemo).flatMap((c) => [['charges', 'delete', c.id], ['receipts', 'delete', c.id]]),
        ...S.visits.filter(isDemo).flatMap((v) => [['visits', 'delete', v.id], ['photos', 'delete', v.id]])]);
      S.month = today().slice(0, 7); await reload(); toast('ลบข้อมูลตัวอย่างแล้ว');
    },
    newVisit: () => openVisit(),
    editVisit: (el) => openVisit(find(S.visits, el)),
    removePhoto: (el) => { photos.splice(+el.dataset.i, 1); showPhotos(); },
    clearLoc: () => { loc = null; showLoc(); },
    locate: async () => {
      const target = editingVisit;
      showLoc('กำลังหาตำแหน่ง');
      try {
        const p = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 15000 }));
        if (!$('#visitDlg').open || editingVisit !== target) return;
        loc = { lat: p.coords.latitude, lng: p.coords.longitude };
        showLoc();
      } catch (e) { showLoc(e.code === 1 ? 'ยังไม่ได้อนุญาตให้ใช้ตำแหน่ง' : 'หาตำแหน่งไม่ได้ ลองใหม่ในที่โล่ง'); }
    },
    deleteVisit: async () => {
      if (!confirm('ลบบันทึกนี้ รวมถึงรูปทั้งหมด? กู้คืนไม่ได้')) return;
      await DB.write([['visits', 'delete', editingVisit.id], ['photos', 'delete', editingVisit.id], ['tombs', 'put', { id: 'visits:' + editingVisit.id, at: Date.now() }]]);
      $('#visitDlg').close(); await reload(); queueSync(); toast('ลบแล้ว');
    },
    csvVisits: () => saveFile(`ora5-travel-${today()}.csv`, Core.visitsCSV(S.visits), 'text/csv'),
    backup: async () => saveFile(`ora5-backup-${today()}.json`, JSON.stringify({ app: 'ora5-charge-log', version: 1, charges: S.charges, visits: S.visits, odos: S.odos, places: S.places, receipts: await DB.all('receipts'), photos: await DB.all('photos') }), 'application/json'),
    csvAll: () => saveFile(`ora5-charges-${today()}.csv`, Core.toCSV(S.charges), 'text/csv'),
    csvMonth: () => saveFile(`ora5-charges-${S.month}.csv`, Core.toCSV(S.charges.filter((c) => Core.monthOf(c) === S.month)), 'text/csv'),
    sharePic: async () => { $('#shareDlg').showModal(); await drawShare(); },
    shareSet: async (el) => { share[el.dataset.share] = el.dataset.v; await drawShare(); },
    shareSend: async () => { if (share.blob) await saveFile(`ora5-${share.style}-${today()}.png`, share.blob, 'image/png'); },
    holo: () => openHolo(),
    paint: (el) => { localStorage.setItem('carColor', el.dataset.c); document.querySelectorAll('.swatches button').forEach((b) => b.setAttribute('aria-pressed', b === el)); render(); },
    reach: () => { S.reach = S.tab === 'car' && S.carView === 'map' ? !S.reach : true; S.fitReach = S.reach; Object.assign(S, { tab: 'car', carView: 'map', focus: null }); render(); scrollTo(0, 0); },
  };
  $('#holoDlg').addEventListener('close', () => { holo?.stop(); holo = null; });
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act],[data-tab],[data-set],[data-month]');
    if (!el) return;
    if (el.dataset.tab) { S.tab = el.dataset.tab; render(); scrollTo(0, 0); return; }
    if (el.dataset.set) { S[el.dataset.set] = el.dataset.val; render(); $(`[data-set="${el.dataset.set}"][data-val="${el.dataset.val}"]`)?.focus(); return; }
    if (el.dataset.month) { S.month = el.dataset.month; hideTip(); render(); $(`[data-month="${S.month}"]`)?.focus({ preventScroll: true }); return; }
    Promise.resolve().then(() => acts[el.dataset.act](el)).catch(fail);
  });
  document.addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.dataset?.month) { ev.preventDefault(); ev.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  });

  const tip = $('#tip');
  const hideTip = () => { tip.style.opacity = 0; };
  function showTip(g) {
    tip.textContent = g.dataset.tip;
    const r = g.getBoundingClientRect(), w = tip.offsetWidth;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    tip.style.top = Math.max(8, r.top - tip.offsetHeight - 4) + 'px';
    tip.style.opacity = 1;
  }
  const overTip = (ev) => { const g = ev.target.closest?.('[data-tip]'); if (g) showTip(g); else hideTip(); };
  document.addEventListener('pointerover', (ev) => { if (ev.pointerType === 'mouse') overTip(ev); });
  document.addEventListener('focusin', (ev) => { if (ev.target.matches(':focus-visible')) overTip(ev); });
  document.addEventListener('focusout', hideTip);
  addEventListener('scroll', hideTip, { passive: true });
  addEventListener('resize', drawChart);

  const onSubmit = (sel, fn) => $(sel).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = ev.target.querySelector('.primary');
    b.disabled = true;
    try { await fn(); } catch (e) { fail(e); } finally { b.disabled = false; }
  });
  onSubmit('#chargeForm', saveCharge);
  document.addEventListener('submit', async (ev) => {
    if (ev.target.id !== 'syncForm') return;
    ev.preventDefault();
    const f = ev.target, b = f.querySelector('.primary');
    b.disabled = true;
    $('#syncError').textContent = '';
    try { await Sync.connect(f.elements.repo.value.trim(), f.elements.token.value.trim()); await reload(); syncNow(); }
    catch (e) { const el = $('#syncError'); if (el) el.textContent = e.message; b.disabled = false; }
  });
  onSubmit('#visitForm', saveVisit);
  document.addEventListener('input', (ev) => { if (ev.target.id === 'search') { S.query = ev.target.value; $('#placeList').innerHTML = placeList(); } });
  $('#chargeForm').addEventListener('input', (ev) => {
    if (ev.target.name) { touched.add(ev.target.name); ev.target.classList.remove('filled'); }
    hints();
  });
  // event นี้มาช้ากว่าการเปิดใบถัดไปได้ จึงยกเลิกเฉพาะเมื่อฟอร์มปิดอยู่จริง
  $('#chargeDlg').addEventListener('close', () => { if (!$('#chargeDlg').open) scanId++; });
  document.addEventListener('change', async (ev) => {
    if (ev.target.name === 'kind') syncKind();
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      if (ev.target.id === 'receiptInput') {
        const files = [...ev.target.files];
        ev.target.value = '';
        if (!editing && files.length > 1) { queue.push(...files.slice(1)); batch = true; }
        showQueue();
        await takeReceipt(files[0]);
      }
      if (ev.target.id === 'photoInput') {
        const target = editingVisit, files = [...ev.target.files];
        ev.target.value = '';
        for (const f of files) {
          if (photos.length >= 6) { toast('ใส่ได้สูงสุด 6 รูป'); break; }
          const src = await shrink(f, 1600);
          if (!$('#visitDlg').open || editingVisit !== target) break;
          photos.push(src);
          showPhotos();
        }
      }
      if (ev.target.id === 'restoreInput') { await restore(file); ev.target.value = ''; }
    } catch (e) { fail(e); }
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(console.warn);
  addEventListener('online', () => queueSync(500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (syncTimer) syncNow(); } // กำลังจะปิดแอป รีบสำรองที่ค้าง
    else checkNews();
  });
  setInterval(checkNews, 6e4);
  reload().then(() => queueSync(800)).catch((e) => {
    console.error(e);
    $('#view').innerHTML = '<div class="card empty"><div class="stack"><h1>เปิดที่เก็บข้อมูลไม่ได้</h1><p class="muted">ถ้าใช้โหมดส่วนตัว (Private) ให้เปิดในหน้าต่างปกติแทน</p></div></div>';
  });
})();
