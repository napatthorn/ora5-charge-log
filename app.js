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

  const S = { charges: [], maint: [], visits: [], travelBy: 'trips', query: '', tab: 'home', month: today().slice(0, 7), metric: 'cost', rankKey: 'provider', rankScope: 'all' };
  let editing = null, editingMaint = null;
  let receipt; // undefined = ไม่เปลี่ยน, null = เอาออก, string = รูปใหม่

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const fail = (e) => { console.error(e); toast('ไม่สำเร็จ: ' + (e?.message || e)); };

  async function reload() {
    [S.charges, S.maint, S.visits] = await Promise.all([DB.all('charges'), DB.all('maint'), DB.all('visits')]);
    S.charges.sort(Core.byDate);
    S.visits.sort(Core.visitOrder);
    render();
  }

  // ---------- หน้าจอ ----------
  function render() {
    document.querySelectorAll('[data-tab]').forEach((b) => b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    $('#view').innerHTML = { home: viewHome, list: viewList, travel: viewTravel, care: viewCare, data: viewData }[S.tab]();
    if (S.tab === 'home') drawChart();
  }

  const latestOdo = () => Core.currentOdo([...S.charges, ...S.visits], S.maint);
  const isDemo = (x) => x.id.startsWith('demo-');
  const demoNotice = () => [...S.charges, ...S.visits].some(isDemo)
    ? '<div class="notice row"><span>กำลังแสดงข้อมูลตัวอย่าง ไม่ใช่ข้อมูลจริง</span><button class="link" data-act="clearDemo">ลบข้อมูลตัวอย่าง</button></div>' : '';

  function maintRows() {
    const odo = latestOdo();
    const order = { due: 0, soon: 1, unset: 2, ok: 3 };
    return S.maint.map((m) => ({ m, st: Core.maintStatus(m, odo, today()) })).sort((a, b) => order[a.st.state] - order[b.st.state]);
  }

  // iOS แยกที่เก็บข้อมูลของ Safari กับแอปบนหน้าจอโฮม เตือนก่อนที่จะกรอกผิดที่
  const installNotice = () => navigator.standalone === false
    ? '<div class="notice">เพิ่มแอปไปยังหน้าจอโฮมก่อนเริ่มกรอก: กดปุ่มแชร์ของ Safari แล้วเลือก "เพิ่มไปยังหน้าจอโฮม" ข้อมูลที่กรอกใน Safari จะไม่ตามไปในแอป</div>' : '';
  const emptyState = () => `<div class="stack">${installNotice()}<div class="card empty"><div class="stack">
    <h1>ยังไม่มีประวัติการชาร์จ</h1>
    <p class="muted">เลือกรูปใบเสร็จหรือภาพหน้าจอจากแอปชาร์จ แล้วแอปจะอ่านและกรอกให้ หรือจะพิมพ์เองก็ได้</p>
    <button class="primary" data-act="new">บันทึกการชาร์จ</button>
    <button class="link" data-act="demo">ดูหน้าตาด้วยข้อมูลตัวอย่าง</button>
    <button class="link" data-tab="data">นำเข้าไฟล์สำรอง</button></div></div></div>`;

  function viewHome() {
    if (!S.charges.length) return emptyState();
    const inMonth = S.charges.filter((c) => Core.monthOf(c) === S.month);
    const s = Core.summarize(inMonth);
    const d = Core.distanceStats(S.charges, S.month);
    const prevM = Core.shiftMonth(S.month, -1);
    const prev = Core.summarize(S.charges.filter((c) => Core.monthOf(c) === prevM));
    const alerts = maintRows().filter((x) => x.st.state === 'due' || x.st.state === 'soon');
    const perKm = d && d.perKm !== null ? num(d.perKm) : '–';
    const kmNote = !d ? 'ต้องมีเลขไมล์อย่างน้อย 2 ครั้ง' : d.perKm === null ? `รอค่าใช้จ่าย ${d.missingCost} ครั้ง` : `จาก ${fmt(d.km)} กม.`;
    return `<div class="stack">${installNotice()}${demoNotice()}
      ${alerts.length ? `<div class="notice row"><span>${alerts.map((a) => `${esc(a.m.name)}: ${leftText(a.st)}`).join('<br>')}</span><button class="link" data-tab="care">ดูรายการ</button></div>` : ''}
      <section class="card hero">
      <div class="monthbar">
        <button data-act="prevMonth" aria-label="เดือนก่อนหน้า">‹</button>
        <h1>${monthLong(S.month)}</h1>
        <button data-act="nextMonth" aria-label="เดือนถัดไป" ${S.month >= today().slice(0, 7) ? 'disabled' : ''}>›</button>
      </div>
        <div><p class="muted">${S.month === today().slice(0, 7) ? "ค่าชาร์จเดือนนี้" : "ค่าชาร์จทั้งเดือน"}</p>
          <p class="big">${fmt(s.cost)} <small>บาท</small></p>
          <p class="muted">${s.count} ครั้ง${prev.count ? ` · ${monthShort(prevM)} ทั้งเดือน ${fmt(prev.cost)} บาท` : ''}</p>
          ${s.pending ? `<p><button class="link" data-tab="list">มี ${s.pending} รายการที่ยังกรอกไม่ครบ</button></p>` : ''}</div>
        <dl class="facts">
          <div><dt>พลังงาน</dt><dd>${fmt(s.kwh, 1)}<small>kWh</small></dd></div>
          <div><dt>เฉลี่ยต่อ kWh</dt><dd>${s.perKwh === null ? '–' : fmt(s.perKwh, 2)}<small>บาท</small></dd></div>
          <div><dt>ต่อกิโลเมตร</dt><dd>${perKm}<small>${perKm === '–' ? kmNote : 'บาท ' + kmNote}</small></dd></div>
        </dl>
        ${d && d.kwhPer100 !== null ? `<p class="muted">ใช้ไฟประมาณ ${fmt(d.kwhPer100, 1)} kWh ต่อ 100 กม.</p>` : ''}
        <div><button class="btn" data-act="share">แชร์สรุปเดือนนี้</button></div>
      </section>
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
      <div><button class="btn" data-tab="data">สำรองและส่งออกข้อมูล</button></div></div>`;
  }
  const seg = (key, val, label) => `<button data-set="${key}" data-val="${val}" aria-pressed="${S[key] === val}">${label}</button>`;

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
    const meta = [dayLabel(c.date) + ' ' + c.date.slice(11), has(c.kwh) && num(c.kwh) + ' kWh',
      has(c.socBefore) && has(c.socAfter) && `${num(c.socBefore)}→${num(c.socAfter)}%`, has(c.odo) && num(c.odo) + ' กม.', c.hasReceipt && 'มีรูป'].filter(Boolean).join(' · ');
    return `<li><button class="entry charge" data-act="edit" data-id="${esc(c.id)}"><span class="av" aria-hidden="true">${esc((c.provider || '?').replace(/^ชาร์จที่/, '').slice(0, 2))}</span><span class="title">${esc(title)}</span>
      <span class="amt">${has(c.cost) ? fmt(c.cost, Number.isInteger(c.cost) ? 0 : 2) + ' บาท' : ''} ${pend ? '<span class="tag">กรอกต่อ</span>' : ''}</span>
      <span class="muted">${esc(meta)}${c.socAfter > c.socBefore && has(c.socBefore) ? `<span class="soc"><i style="left:${c.socBefore}%;width:${c.socAfter - c.socBefore}%"></i></span>` : ''}</span><span class="muted">${!pend && c.kwh > 0 ? fmt(c.cost / c.kwh, 2) + ' /kWh' : ''}</span></button></li>`;
  }
  function viewList() {
    if (!S.charges.length) return emptyState();
    const groups = {};
    for (const c of S.charges) (groups[Core.monthOf(c)] ||= []).push(c);
    const pend = S.charges.filter(Core.isPending);
    return `<div class="stack"><h1>ประวัติการชาร์จ</h1>${demoNotice()}
      ${pend.length ? `<section class="card"><h2>รอกรอกให้ครบ</h2><ul class="entries">${pend.map(entryRow).join('')}</ul></section>` : ''}
      ${Object.keys(groups).sort().reverse().map((m) => `<section class="card"><div class="row"><h2>${monthLong(m)}</h2><span class="muted">${fmt(Core.summarize(groups[m]).cost)} บาท</span></div>
        <ul class="entries">${[...groups[m]].reverse().map(entryRow).join('')}</ul></section>`).join('')}</div>`;
  }

  function leftText(st) {
    const p = [];
    if (has(st.kmLeft)) p.push(st.kmLeft < 0 ? `เกินมา ${fmt(-st.kmLeft)} กม.` : `เหลือ ${fmt(st.kmLeft)} กม.`);
    if (has(st.daysLeft)) p.push(st.daysLeft < 0 ? `เกินมา ${fmt(-st.daysLeft)} วัน` : `เหลือ ${fmt(st.daysLeft)} วัน`);
    return p.join(' หรือ ') || 'ใส่ครั้งล่าสุดที่ทำ เพื่อเริ่มนับ';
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
    if (!S.visits.length) return `<div class="card empty"><div class="stack"><h1>ยังไม่มีบันทึกการเดินทาง</h1>
      <p class="muted">เก็บที่เที่ยว ที่พัก และร้านที่แวะ พร้อมรูปกับเรื่องราว ใส่ชื่อทริปเดียวกัน แล้วแอปจะรวมค่าใช้จ่ายและค่าชาร์จของทริปให้</p>
      <button class="primary" data-act="newVisit">บันทึกสถานที่</button></div></div>`;
    return `<div class="stack"><div class="row"><h1>การเดินทาง</h1><button class="primary" data-act="newVisit">บันทึกสถานที่</button></div>${demoNotice()}
      <div class="seg" role="group" aria-label="มุมมอง" style="justify-self:start">${seg('travelBy', 'trips', 'ตามทริป')}${seg('travelBy', 'places', 'ตามสถานที่')}</div>
      ${S.travelBy === 'trips' ? tripList() : `<input class="search" id="search" type="search" aria-label="ค้นหาสถานที่" placeholder="ค้นหาชื่อ ทริป หรือบันทึก" value="${esc(S.query)}"><section class="card" id="placeList">${placeList()}</section>`}</div>`;
  }
  function tripList() {
    const loose = S.visits.filter((v) => !v.trip).reverse();
    return Core.trips(S.visits, S.charges).map((t) => `<section class="card"><h2>${esc(t.name)}</h2>
      <p class="muted">${[dayRange(t.start, t.end), t.visits.length + ' แห่ง', t.nights && t.nights + ' คืน', t.km && fmt(t.km) + ' กม.'].filter(Boolean).join(' · ')}</p>
      <p>รวม ${fmt(t.total)} บาท <span class="muted">(ที่เที่ยวและที่พัก ${fmt(t.spent)} · ชาร์จ ${t.chargeCount} ครั้ง ${fmt(t.chargeCost)})</span></p>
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
    v.thumb = photos.length ? await shrink(await (await fetch(photos[0])).blob(), 220) : '';
    await DB.write([['visits', 'put', v], photos.length ? ['photos', 'put', { id: v.id, data: photos }] : ['photos', 'delete', v.id]]);
    $('#visitDlg').close();
    S.tab = 'travel';
    await reload();
    toast('บันทึกแล้ว');
    navigator.storage?.persist?.().catch(() => {});
  }

  function viewCare() {
    const odo = latestOdo();
    const tag = { due: '<span class="tag">ถึงกำหนดแล้ว</span>', soon: '<span class="tag">ใกล้ถึง</span>', ok: '<span class="tag ok">ปกติ</span>', unset: '' };
    return `<div class="stack"><h1>ดูแลรถ</h1>
      <p class="muted">${odo === null ? 'ยังไม่มีเลขไมล์ ใส่ตอนบันทึกการชาร์จได้เลย' : `เลขไมล์ล่าสุด ${fmt(odo)} กม. (จากที่บันทึกไว้ในแอป)`}</p>
      <section class="card"><ul class="entries">${maintRows().map(({ m, st }) => `<li class="row">
        <button class="entry" style="flex:1 1 220px;width:auto" data-act="editMaint" data-id="${esc(m.id)}"><span><strong>${esc(m.name)}</strong></span><span>${tag[st.state]}</span><span class="muted full">${leftText(st)}<br>ทุก ${[has(m.everyKm) && fmt(m.everyKm) + ' กม.', has(m.everyMonths) && fmt(m.everyMonths) + ' เดือน'].filter(Boolean).join(' หรือ ')}</span></button>
        <button class="btn" data-act="doneMaint" data-id="${esc(m.id)}">ทำแล้ววันนี้</button></li>`).join('') || '<li class="muted">ยังไม่มีรายการ</li>'}</ul></section>
      <div><button class="btn" data-act="newMaint">เพิ่มรายการ</button></div>
      <p class="muted">ระยะที่ตั้งมาให้เป็นค่าเริ่มต้นทั่วไป ไม่ใช่ตารางของ GWM ปรับให้ตรงกับสมุดรับประกันของรถ การเตือนจะขึ้นในหน้าภาพรวมเมื่อเปิดแอป</p></div>`;
  }

  function viewData() {
    return `<div class="stack"><h1>ข้อมูลของคุณ</h1>
      <p>การชาร์จ ${fmt(S.charges.length)} รายการ และสถานที่ ${fmt(S.visits.length)} บันทึก เก็บอยู่ในเครื่องนี้เท่านั้น ไม่ได้ส่งไปที่ไหน</p>
      <section class="card stack"><h2>สำรองข้อมูล</h2>
        <p class="muted">ถ้าลบแอปหรือล้างข้อมูลเบราว์เซอร์ ข้อมูลจะหายหมด ควรสำรองไว้เป็นระยะ ไฟล์รวมรูปทั้งหมดด้วย</p>
        <div class="row" style="justify-content:flex-start"><button class="primary" data-act="backup">บันทึกไฟล์สำรอง</button>
        <label class="btn">นำเข้าไฟล์สำรอง<input id="restoreInput" class="sr" type="file" accept=".json,application/json"></label></div></section>
      <section class="card stack"><h2>ส่งออก CSV</h2><p class="muted">เปิดใน Excel หรือ Google Sheets ได้</p>
        <div class="row" style="justify-content:flex-start"><button class="btn" data-act="csvAll">ทั้งหมด</button><button class="btn" data-act="csvMonth">เฉพาะ${monthLong(S.month)}</button><button class="btn" data-act="csvVisits">การเดินทาง</button></div></section></div>`;
  }

  // ---------- ฟอร์มการชาร์จ ----------
  async function openCharge(c) {
    const f = $('#chargeForm');
    f.reset();
    editing = c || null;
    receipt = undefined;
    scanId++;
    touched.clear();
    f.querySelectorAll('.filled').forEach((x) => x.classList.remove('filled'));
    setScan('');
    $('#more').open = !!c && (has(c.socBefore) || has(c.socAfter) || !!c.note);
    showQueue();
    $('#deleteCharge').hidden = !c;
    $('#chargeError').textContent = '';
    $('#receiptInput').value = '';
    f.elements.date.value = c ? c.date : nowLocal();
    if (c) for (const k of ['provider', 'station', 'note', 'cost', 'kwh', 'odo', 'socBefore', 'socAfter']) f.elements[k].value = c[k] ?? '';
    $('#places').innerHTML = c ? '' : Core.frequentPlaces(S.charges, 6).map((p) =>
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
  const SCAN_LABEL = { cost: 'ค่าใช้จ่าย', kwh: 'พลังงาน', provider: 'ค่าย', station: 'สถานี', date: 'วันที่', socBefore: '% แบต' };
  function setScan(msg, progress) {
    $('#scanStatus').textContent = msg;
    const p = $('#scanProgress');
    p.hidden = progress === undefined;
    if (progress > 0) p.value = progress; else p.removeAttribute('value');
  }
  let queue = []; // ใบเสร็จที่เลือกมาพร้อมกันและรอตรวจทีละใบ
  async function takeReceipt(file) {
    const id = ++scanId;
    setScan('กำลังเปิดรูป', 0);
    try {
      const [src, sharp] = [await shrink(file), await shrink(file, 2400)];
      if (id !== scanId) return;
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
      if (id === scanId) fillFrom(text);
    } catch (e) {
      console.error(e);
      if (id === scanId) setScan(`${e?.message || 'อ่านรูปไม่สำเร็จ'} แนบรูปไว้ให้แล้ว กรอกเองได้เลย`);
    }
  }
  function fillFrom(text) {
    const r = Core.parseReceipt(text, { today: today(), charges: S.charges });
    const e = $('#chargeForm').elements;
    if (r.day) r.date = r.day + 'T' + (r.time || e.date.value.slice(11, 16) || '12:00');
    const got = [];
    for (const k of ['cost', 'kwh', 'provider', 'station', 'date', 'socBefore', 'socAfter']) {
      const el = e[k];
      if (el.classList.contains('filled')) { el.classList.remove('filled'); if (k !== 'date') el.value = ''; }
      if (!has(r[k]) || touched.has(k) || (editing && el.value)) continue;
      el.value = r[k];
      el.classList.add('filled');
      if (SCAN_LABEL[k]) got.push(SCAN_LABEL[k]);
    }
    if (has(r.socBefore)) $('#more').open = true;
    const miss = ['cost', 'kwh'].filter((k) => !e[k].value).map((k) => SCAN_LABEL[k]);
    if (!r.day && !touched.has('date') && !editing) miss.push('วันที่');
    setScan(got.length ? `อ่านได้: ${got.join(', ')} ตรวจเทียบกับรูปก่อนบันทึก${miss.length ? `\nไม่เจอ: ${miss.join(', ')} ช่วยใส่เอง` : ''}`
      : 'หาข้อมูลในใบเสร็จไม่เจอ ลองรูปที่ชัดและตรงกว่านี้ หรือกรอกเอง');
    hints();
  }

  function readCharge() {
    const e = $('#chargeForm').elements;
    const o = { date: e.date.value.slice(0, 16), provider: e.provider.value.trim(), station: e.station.value.trim(), note: e.note.value.trim() };
    for (const k of ['cost', 'kwh', 'odo', 'socBefore', 'socAfter']) o[k] = Core.parseNum(e[k].value);
    return o;
  }
  function hints() {
    const o = readCharge(), h = $('#rateHint'), g = $('#odoHint');
    h.className = g.className = 'hint';
    h.textContent = g.textContent = '';
    if (has(o.cost) && o.kwh > 0) {
      const r = o.cost / o.kwh;
      h.textContent = `ตกหน่วยละ ${fmt(r, 2)} บาท`;
      if (r > 20) { h.textContent += ' สูงผิดปกติ ลองเช็กตัวเลขอีกครั้ง'; h.classList.add('warn'); }
    } else if (!has(o.kwh) && o.socAfter > o.socBefore && has(o.socBefore)) {
      h.textContent = `จาก % แบต น่าจะเข้าแบตราว ${fmt((o.socAfter - o.socBefore) / 100 * BATTERY_KWH, 1)} kWh (ตู้มักคิดมากกว่านี้เล็กน้อย)`;
    }
    const dup = has(o.cost) && S.charges.find((c) => c.id !== editing?.id && c.cost === o.cost && c.date.slice(0, 10) === o.date.slice(0, 10));
    $('#dupHint').textContent = dup ? 'มีรายการวันเดียวกันยอดเท่ากันอยู่แล้ว อาจบันทึกซ้ำ' : '';
    const bad = Core.odoConflict(S.charges, { ...o, id: editing?.id });
    if (bad) {
      g.textContent = bad.kind === 'low' ? `น้อยกว่าครั้งก่อนหน้า (${fmt(bad.km)} กม.)` : `มากกว่าครั้งถัดไป (${fmt(bad.km)} กม.)`;
      g.classList.add('warn');
    } else if (!has(o.odo) && !editing) {
      const last = Core.currentOdo(S.charges, []);
      if (has(last)) g.textContent = `ครั้งล่าสุด ${fmt(last)} กม.`;
    }
    $('#stations').innerHTML = [...new Set(S.charges.filter((c) => c.station && (!o.provider || c.provider === o.provider)).map((c) => c.station))].map((s) => `<option value="${esc(s)}">`).join('');
    document.querySelectorAll('#places button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.provider === o.provider && b.dataset.station === o.station));
  }

  const NUM_LABEL = { cost: 'ค่าใช้จ่าย', kwh: 'พลังงาน', odo: 'เลขไมล์', socBefore: 'แบตก่อนชาร์จ', socAfter: 'แบตหลังชาร์จ', everyKm: 'ระยะกิโลเมตร', everyMonths: 'จำนวนเดือน', lastKm: 'เลขไมล์ล่าสุด' };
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
    const pic = typeof receipt === 'string' || (receipt === undefined && editing?.hasReceipt);
    if (!o.provider && !o.station && !has(o.cost) && !has(o.kwh) && !pic) return 'ใส่อย่างน้อยหนึ่งอย่าง: ค่าย ค่าใช้จ่าย พลังงาน หรือรูปใบเสร็จ';
    return '';
  }
  async function saveCharge() {
    const o = readCharge(), err = chargeError(o);
    $('#chargeError').textContent = err;
    if (err) return;
    const id = editing?.id || newId();
    const c = { ...o, id, hasReceipt: receipt === undefined ? !!editing?.hasReceipt : receipt !== null };
    const ops = [['charges', 'put', c]];
    if (typeof receipt === 'string') ops.push(['receipts', 'put', { id, data: receipt }]);
    if (receipt === null) ops.push(['receipts', 'delete', id]);
    await DB.write(ops);
    S.month = Core.monthOf(c) > today().slice(0, 7) ? S.month : Core.monthOf(c);
    $('#chargeDlg').close();
    await reload();
    const next = queue.shift();
    if (next) { await openCharge(); takeReceipt(next); }
    toast(Core.isPending(c) ? 'บันทึกแล้ว ค่อยกลับมากรอกที่เหลือได้' : 'บันทึกแล้ว');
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

  // ---------- ดูแลรถ ----------
  function openMaint(m) {
    const f = $('#maintForm');
    f.reset();
    editingMaint = m || null;
    $('#maintError').textContent = '';
    $('#deleteMaint').hidden = !m;
    if (m) for (const k of ['name', 'everyKm', 'everyMonths', 'lastKm', 'lastDate']) f.elements[k].value = m[k] ?? '';
    $('#maintDlg').showModal();
  }
  async function saveMaint() {
    const f = $('#maintForm'), e = f.elements;
    const m = { id: editingMaint?.id || newId(), name: e.name.value.trim(), lastDate: e.lastDate.value };
    for (const k of ['everyKm', 'everyMonths', 'lastKm']) m[k] = Core.parseNum(e[k].value);
    const err = numError(f, m) || (!m.name ? 'ใส่ชื่อรายการด้วย' : !(m.everyKm > 0) && !(m.everyMonths > 0) ? 'ใส่ระยะกิโลเมตรหรือจำนวนเดือนอย่างน้อยหนึ่งอย่าง'
      : has(m.everyMonths) && !Number.isInteger(m.everyMonths) ? 'จำนวนเดือนต้องเป็นจำนวนเต็ม' : '');
    $('#maintError').textContent = err;
    if (err) return;
    if (!m.everyKm) m.everyKm = null;
    if (!m.everyMonths) m.everyMonths = null;
    await DB.write([['maint', 'put', m]]);
    $('#maintDlg').close();
    await reload();
  }
  async function seedMaint() {
    if (await DB.get('meta', 'seeded')) return;
    const mk = (id, name, everyKm, everyMonths) => ['maint', 'put', { id, name, everyKm, everyMonths, lastKm: null, lastDate: '' }];
    await DB.write([mk('tire-pressure', 'เช็กลมยาง', null, 1), mk('tire-rotate', 'สลับยาง', 10000, null), mk('service', 'เข้าศูนย์เช็กระยะ', 20000, 12), ['meta', 'put', { id: 'seeded' }]]);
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
    await DB.write([...b.charges.map((c) => ['charges', 'put', c]), ...b.maint.map((m) => ['maint', 'put', m]), ...b.receipts.map((r) => ['receipts', 'put', r]), ...b.visits.map((v) => ['visits', 'put', v]), ...b.photos.map((p) => ['photos', 'put', p])]);
    await reload();
    toast(`นำเข้าแล้ว ${b.charges.length + b.visits.length} รายการ${b.skipped ? ` ข้ามที่ผิดรูปแบบ ${b.skipped}` : ''}`);
  }
  function monthReport() {
    const list = S.charges.filter((c) => Core.monthOf(c) === S.month), s = Core.summarize(list), d = Core.distanceStats(S.charges, S.month);
    return [`สรุปค่าชาร์จ ${monthLong(S.month)}`, `รวม ${fmt(s.cost)} บาท · ${fmt(s.kwh, 1)} kWh · ${s.count} ครั้ง`,
      s.perKwh !== null && `เฉลี่ย ${fmt(s.perKwh, 2)} บาท/kWh`, d && d.perKm !== null && `วิ่ง ${fmt(d.km)} กม. ตกกิโลละ ${num(d.perKm)} บาท`,
      ...Core.rankBy(list, 'provider').map((p) => `- ${p.name}: ${fmt(p.cost)} บาท (${fmt(p.perKwh, 2)}/kWh)`),
      s.pending && `ยังกรอกไม่ครบ ${s.pending} รายการ`].filter(Boolean).join('\n');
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
  function demoVisits() {
    const day = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const mk = (i, o) => ({ id: 'demo-v' + i, endDate: '', trip: 'เขาใหญ่ (ตัวอย่าง)', cost: null, odo: null, lat: null, lng: null, thumb: '', photoCount: 0, note: '', ...o });
    return [
      mk(1, { name: 'อุทยานแห่งชาติเขาใหญ่', kind: 'sight', date: day(20), cost: 120, note: 'ไปถึงเช้า อากาศเย็น ควรชาร์จให้พอก่อนขึ้นเขา' }),
      mk(2, { name: 'ที่พักปากช่อง', kind: 'stay', date: day(20), endDate: day(18), cost: 3200 }),
      mk(3, { name: 'ร้านข้าวริมทาง', kind: 'food', date: day(18), cost: 340 }),
      mk(4, { name: 'อุทยานแห่งชาติเขาใหญ่', kind: 'sight', date: day(150), trip: '', cost: 120 }),
    ];
  }

  // ---------- เหตุการณ์ ----------
  const find = (arr, el) => arr.find((x) => x.id === el.dataset.id);
  const acts = {
    new: () => { queue = []; openCharge(); },
    edit: (el) => { queue = []; openCharge(find(S.charges, el)); },
    close: (el) => { if (queue.length && el.closest('#chargeDlg') && !confirm(`ยังเหลืออีก ${queue.length} ใบที่ยังไม่ได้ดู ปิดเลยไหม`)) return; el.closest('dialog').close(); },
    pick: (el) => { const e = $('#chargeForm').elements; e.provider.value = el.dataset.provider; e.station.value = el.dataset.station; for (const k of ['provider', 'station']) { touched.add(k); e[k].classList.remove('filled'); } hints(); e.cost.focus(); },
    zoomReceipt: (el) => el.classList.toggle('full'),
    pasteReceipt: async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* ผู้ใช้ไม่อนุญาตหรือเบราว์เซอร์ไม่รองรับ */ }
      if (!text.trim()) return setScan('ยังไม่มีข้อความที่คัดลอกไว้ เปิดรูปในแอปรูปภาพ กดค้างที่ตัวหนังสือ เลือกทั้งหมด แล้วคัดลอก');
      scanId++;
      fillFrom(text);
    },
    removeReceipt: () => { scanId++; setScan(''); receipt = null; $('#receiptInput').value = ''; showReceipt(null); },
    deleteCharge: async () => {
      if (!confirm('ลบรายการนี้ รวมถึงรูปใบเสร็จ? กู้คืนไม่ได้')) return;
      await DB.write([['charges', 'delete', editing.id], ['receipts', 'delete', editing.id]]);
      $('#chargeDlg').close(); await reload(); toast('ลบแล้ว');
    },
    prevMonth: () => { S.month = Core.shiftMonth(S.month, -1); render(); },
    nextMonth: () => { S.month = Core.shiftMonth(S.month, 1); render(); },
    newMaint: () => openMaint(),
    editMaint: (el) => openMaint(find(S.maint, el)),
    doneMaint: async (el) => {
      const m = find(S.maint, el), odo = latestOdo();
      if (!confirm(`บันทึกว่า "${m.name}" ทำแล้ววันนี้${has(odo) ? ` ที่ ${fmt(odo)} กม.` : ''}?`)) return;
      await DB.write([['maint', 'put', { ...m, lastDate: today(), lastKm: odo }]]); await reload();
    },
    deleteMaint: async () => { if (!confirm('ลบรายการนี้?')) return; await DB.write([['maint', 'delete', editingMaint.id]]); $('#maintDlg').close(); await reload(); },
    demo: async () => { await DB.write([...demoData().map((c) => ['charges', 'put', c]), ...demoVisits().map((v) => ['visits', 'put', v])]); S.tab = 'home'; S.month = Core.monthOf(demoData().at(-1)); await reload(); },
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
      await DB.write([['visits', 'delete', editingVisit.id], ['photos', 'delete', editingVisit.id]]);
      $('#visitDlg').close(); await reload(); toast('ลบแล้ว');
    },
    csvVisits: () => saveFile(`ora5-travel-${today()}.csv`, Core.visitsCSV(S.visits), 'text/csv'),
    backup: async () => saveFile(`ora5-backup-${today()}.json`, JSON.stringify({ app: 'ora5-charge-log', version: 1, charges: S.charges, maint: S.maint, visits: S.visits, receipts: await DB.all('receipts'), photos: await DB.all('photos') }), 'application/json'),
    csvAll: () => saveFile(`ora5-charges-${today()}.csv`, Core.toCSV(S.charges), 'text/csv'),
    csvMonth: () => saveFile(`ora5-charges-${S.month}.csv`, Core.toCSV(S.charges.filter((c) => Core.monthOf(c) === S.month)), 'text/csv'),
    share: async () => {
      const text = monthReport();
      if (navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({ text }).catch((e) => { if (e.name !== 'AbortError') throw e; });
      await navigator.clipboard.writeText(text); toast('คัดลอกสรุปแล้ว');
    },
  };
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
  onSubmit('#maintForm', saveMaint);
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
        if (!editing) queue.push(...files.slice(1));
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
  seedMaint().then(reload).catch((e) => {
    console.error(e);
    $('#view').innerHTML = '<div class="card empty"><div class="stack"><h1>เปิดที่เก็บข้อมูลไม่ได้</h1><p class="muted">ถ้าใช้โหมดส่วนตัว (Private) ให้เปิดในหน้าต่างปกติแทน</p></div></div>';
  });
})();
