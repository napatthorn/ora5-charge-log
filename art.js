// งานภาพทั้งหมดของแอป วาดเป็น SVG และ canvas เอง ไม่มีไฟล์รูปหรือไลบรารีภายนอก
window.Art = (() => {
  const COLORS = { mint: ['#8cc7b3', '#5f9f8b'], cream: ['#f3ead2', '#cbbd9a'], sky: ['#8dbbe0', '#5c8db6'], coral: ['#e8785e', '#b9503a'], grey: ['#a5adb3', '#747d84'], black: ['#3b4247', '#20262a'] };
  const COLOR_NAMES = { mint: 'เขียวมินต์', cream: 'ครีม', sky: 'ฟ้า', coral: 'ส้มแดง', grey: 'เทา', black: 'ดำ' };
  const SKY = {
    dawn: { top: '#f4b79a', low: '#fdebc8', sun: '#fff3d1', far: '#b98f9c', mid: '#7f8f86', field: '#a9b665', field2: '#7c9a55', road: '#4b4a50', ink: '#2c2330' },
    day: { top: '#7cc4dc', low: '#e6f4e3', sun: '#fff6cf', far: '#86b0b0', mid: '#5b8f7d', field: '#b5cb62', field2: '#7fae50', road: '#4a5156', ink: '#10292e' },
    dusk: { top: '#4b3a6b', low: '#f59a5b', sun: '#ffd88a', far: '#8a4d6c', mid: '#573c5c', field: '#7c6a45', field2: '#57543c', road: '#38323f', ink: '#ffffff' },
    night: { top: '#0c1a33', low: '#2f5573', sun: '#f6efd2', far: '#22405a', mid: '#16303f', field: '#214b45', field2: '#173a36', road: '#232a33', ink: '#ffffff' },
  };
  const timeOfDay = (h) => (h < 5.5 || h >= 19 ? 'night' : h < 8 ? 'dawn' : h < 16.5 ? 'day' : 'dusk');
  const r1 = (n) => Math.round(n * 10) / 10;

  // รถหันขวา กว้าง 320 ล้อแตะพื้นที่ y=124
  function car(color = 'mint', { night = false } = {}) {
    const [c, d] = COLORS[color] || COLORS.mint;
    const wheel = (x) => `<g transform="translate(${x} 98)"><circle r="26" fill="#20262a"/><g class="wheel"><circle r="17" fill="#d9dfe0"/><circle r="17" fill="none" stroke="#8a9396" stroke-width="2"/>${[0, 72, 144, 216, 288].map((a) => `<path d="M-3.500 0 0-15 3.500 0z" fill="#8a9396" transform="rotate(${a})"/>`).join('')}<circle r="4" fill="#20262a"/></g></g>`;
    return `<g class="car"><ellipse cx="160" cy="124" rx="150" ry="5" fill="#000" opacity=".22"/>
      <path d="M12 88C8 74 9 62 16 52L34 22Q42 8 62 6.500C100 3 142 3 172 8c26 5 44 20 63 40l40 7c22 4 32 15 31 33q0 12-9 13H22q-8 0-10-13z" fill="${c}"/>
      <path d="M12 88q-2-7-1-13c60 7 232 8 295 2q2 5 0 11 0 12-9 13H22q-8 0-10-13z" fill="${d}"/>
      <path d="M33 47 48 21q6-9 19-10c36-3 72-3 102 1 22 4 39 17 55 35l-3 3H37q-5 0-4-3z" fill="#16262b"/>
      <path d="M42 45 54 24q4-7 13-7.500l65-1.500v31H43zM138 15q36 0 52 10 13 8 24 21h-76z" fill="${night ? '#ffe9a8' : '#b9dbe2'}" opacity="${night ? 0.85 : 1}"/>
      <path d="M160 17 142 46h16l16-27zM74 17 56 46h10l18-29z" fill="#fff" opacity=".35"/>
      <path d="M135 48v49M222 51c5 15 3 30-5 44M88 48c-5 14-2 24 8 34" fill="none" stroke="#1b2b2e" stroke-opacity=".35" stroke-width="1.800"/>
      <path d="M145 60h16M98 60h16" stroke="#1b2b2e" stroke-opacity=".5" stroke-width="3.400" stroke-linecap="round"/>
      <path d="M215 43q9-5 14 3l-2 6h-11z" fill="${d}"/><path d="M58 4h86" stroke="#1b2b2e" stroke-width="2.500" stroke-linecap="round"/>
      <ellipse cx="290" cy="70" rx="10" ry="11.500" fill="#1b2b2e"/><ellipse cx="291" cy="70" rx="7.500" ry="9" fill="${night ? '#fff6c8' : '#f4fbfb'}"/><circle cx="292" cy="70" r="3.500" fill="${night ? '#fff' : '#a9c6cb'}"/>
      <path d="M12 62q3-8 13-8l1 11q-6 5-15 4z" fill="#d6413a"/>
      ${wheel(70)}${wheel(246)}</g>`;
  }
  const palm = (x, y, s, fill) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${fill}"><path d="M-2.500 0-1.500-62h3L2.500 0z"/>${[-80, -52, -26, 0, 26, 52, 80, 108, -108].map((a) => `<path d="M0 0q-7-13 0-25 7 12 0 25z" transform="translate(0 -62) rotate(${a})"/>`).join('')}</g>`;
  // หลักกิโลเมตร
  function stone(x, y, s, top, big, font = 'Chonburi') {
    return `<g transform="translate(${x} ${y}) scale(${s})"><ellipse cx="2" cy="0" rx="36" ry="5" fill="#000" opacity=".2"/><path d="M-27 0v-62a27 27 0 0 1 54 0V0z" fill="#fbfaf4"/><path d="M14-85.600A27 27 0 0 1 27-62V0H16v-62q0-14-2-23.600z" fill="#d5d6cb"/><path d="M-31 0v-9h62v9z" fill="#c2c4b9"/>
      ${big === null ? '' : `<text text-anchor="middle" x="-3" y="-56" font-family="Anuphan" font-size="12" font-weight="600" fill="#1c2b2a">${top}</text><text text-anchor="middle" x="-3" y="-31" font-family="${font}" font-size="${big.length > 6 ? 11 : big.length > 5 ? 13 : 15.5}" fill="#1c2b2a">${big}</text>`}</g>`;
  }
  const charger = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-15 0v-80q0-8 8-8H7q8 0 8 8V0z" fill="#fbfaf4"/><path d="M6-88h1q8 0 8 8V0H6z" fill="#d5d6cb"/><rect x="-10" y="-80" width="15" height="16" rx="2" fill="#16262b"/><path class="bolt" d="M0-57-8-43h6l-2 11L5-47h-6z" fill="#f5b81c"/></g>`;

  // ฉากกว้าง 1000 สูง 320 ของสำคัญอยู่กลางภาพช่วง x 305–695
  function land(t, { stars = true } = {}) {
    const p = SKY[t], id = 'g' + t;
    return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2=".66"><stop offset="0" stop-color="${p.top}"/><stop offset="1" stop-color="${p.low}"/></linearGradient></defs>
      <rect width="1000" height="320" fill="url(#${id})"/>
      ${t === 'night' && stars ? Array.from({ length: 46 }, (_, i) => `<circle cx="${(i * 211) % 1000}" cy="${(i * 67) % 150}" r="${i % 5 ? 0.9 : 1.700}" fill="#fff" opacity="${0.45 + (i % 4) * 0.15}"/>`).join('') : ''}
      ${t === 'night' ? `<path d="M574 57a20 20 0 1 0 15 29 17 17 0 1 1-15-29z" fill="${p.sun}"/>` : `<circle cx="${t === 'day' ? 574 : 600}" cy="${t === 'day' ? 76 : 150}" r="30" fill="${p.sun}"/>`}
      ${t === 'day' ? '<g fill="#fff" opacity=".8" class="clouds"><path d="M455 70q4-13 18-11 8-13 22-6 13-3 15 9 12 0 12 8z"/><path d="M180 98q4-10 14-8 7-11 19-5 13-2 13 8 9 1 9 5zM800 66q5-12 17-9 9-13 24-4 13-1 14 9 9 1 9 4z"/></g>' : ''}
      <path fill="${p.far}" d="M0 205q20-44 44-46 12-30 32-32 20 2 26 42 24-20 42 2 12-52 38-54 26 4 34 60 22-18 44 0 14-40 32-42 22 0 30 44 12-62 42-66 28 2 36 60 24-28 48-6 12-32 28-32 20 2 28 40 24-22 46-2 14-56 40-58 28 4 36 58 24-20 42 0 12-34 30-36 22 4 28 44 30-26 60-2 10-46 34-48 22 4 30 50 26-20 50 2 10-28 24-30 14 4 20 18v60H0z"/>
      <path fill="${p.mid}" d="M0 222q90-34 190-14 90-26 190 2 100-24 200-4 110-26 210 2 110-28 210-4v60H0z"/>
      <path fill="${p.field}" d="M0 226q250-16 500-6t500 0v60H0z"/><path fill="${p.field2}" d="M0 246q260-14 520-6t480-2v60H0z"/>
      <g stroke="${p.field2}" stroke-width="1.500" opacity=".65">${[120, 250, 395, 560, 690, 840].map((x) => `<path d="M${x} 222 ${x + (x - 500) * 0.25} 246"/>`).join('')}</g>
      ${[[90, 232, 0.9], [118, 236, 1.15], [292, 230, 0.75], [352, 234, 1.05], [676, 232, 0.9], [778, 236, 1.2], [806, 231, 0.8], [935, 234, 1]].map(([x, y, s]) => palm(x, y, s, p.mid)).join('')}`;
  }
  // soc: เส้นกลางถนนสว่างตามแบต
  function scene({ hour = 12, color, soc = null, odo = null, charging = false } = {}) {
    const t = timeOfDay(hour), p = SKY[t], night = t === 'night' || t === 'dusk', lit = soc === null ? 20 : Math.round(soc / 5);
    return `<svg class="land" viewBox="0 0 1000 320" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${land(t)}
      <rect y="262" width="1000" height="58" fill="${p.road}"/><rect y="262" width="1000" height="3" fill="#fff" opacity=".55"/>
      ${stone(652, 263, 0.92, 'กม.', odo === null ? null : Math.round(odo).toLocaleString('en-US'))}
      ${charging ? charger(604, 264, 0.85) + `<path class="wire" d="M592 222q-14 46-26 18-4-14-10-12" fill="none" stroke="#16262b" stroke-width="3.500" stroke-linecap="round"/>` : ''}
      <g class="drive"><g transform="translate(326 194) scale(.74)">${night ? '<path d="M298 62 560 30v110L298 84z" fill="#fff2b0" opacity=".2"/>' : ''}${car(color, { night })}</g></g>
      <g>${Array.from({ length: 20 }, (_, i) => `<rect x="${322 + i * 18}" y="301" width="11" height="4.500" rx="1" fill="${i < lit ? (soc !== null && soc <= 20 ? '#ff7a4d' : '#ffc629') : '#fff'}" opacity="${i < lit ? 1 : 0.2}"/>`).join('')}</g></svg>`;
  }

  // ---------- รูปแชร์ ----------
  const toImage = (svg) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('สร้างรูปไม่ได้')); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  const fonts = () => Promise.all(['80px Chonburi', '600 40px Anuphan', '400 40px Anuphan', '700 40px Anuphan'].map((f) => document.fonts.load(f, 'กขA0')));
  const sheet = (W, H) => {
    const cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = W; cv.height = H;
    const put = (t, px, y, font, color, { align = 'left', max } = {}) => {
      let size = +font.match(/(\d+)px/)[1], f = font;
      x.font = f;
      while (max && x.measureText(t).width > max && size > 18) { size -= 2; f = font.replace(/\d+px/, size + 'px'); x.font = f; }
      x.fillStyle = color; x.textAlign = align; x.fillText(t, px, y); x.textAlign = 'left';
    };
    return { cv, x, put };
  };
  const done = (cv) => new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('สร้างรูปไม่ได้'))), 'image/png'));

  // d: { title, range, cost, count, kwh, perKm, odo, best:{name,rate} } เป็นข้อความพร้อมแสดงทั้งหมด
  async function poster(d, { color, hour = 17.5 } = {}) {
    await fonts();
    const W = 1080, H = 1350, t = timeOfDay(hour), p = SKY[t], { cv, x, put } = sheet(W, H), night = t === 'night' || t === 'dusk';
    const art = await toImage(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2=".62"><stop offset="0" stop-color="${p.top}"/><stop offset="1" stop-color="${p.low}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#s)"/>
      <svg x="0" y="330" width="${W}" height="768" viewBox="290 20 420 300" preserveAspectRatio="xMidYMax slice">${land(t, { stars: false }).replace(/<rect width="1000" height="320"[^>]*>/, '')}<rect y="262" width="1000" height="58" fill="${p.road}"/></svg>
      <rect y="946" width="${W}" height="${H - 946}" fill="${p.road}"/><rect y="946" width="${W}" height="6" fill="#fff" opacity=".6"/>
      ${stone(914, 952, 2.7, '', null)}
      <g transform="translate(70 690) scale(2.15)">${night ? '<path d="M298 62 560 30v110L298 84z" fill="#fff2b0" opacity=".22"/>' : ''}${car(color, { night })}</g></svg>`);
    x.drawImage(art, 0, 0);
    const ink = p.ink;
    put(d.title, 70, 170, '104px Chonburi', ink, { max: 940 });
    put(d.range, 74, 240, '500 38px Anuphan', ink);
    if (d.odo) { put('กม.', 906, 812, '600 34px Anuphan', '#1c2b2a', { align: 'center' }); put(d.odo, 906, 874, '50px Chonburi', '#1c2b2a', { align: 'center', max: 122 }); }
    // ป้ายทางหลวง
    x.fillStyle = '#00664f'; x.beginPath(); x.roundRect(60, 1010, 960, 290, 30); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 6; x.beginPath(); x.roundRect(74, 1024, 932, 262, 20); x.stroke();
    put('ค่าชาร์จ', 112, 1088, '500 36px Anuphan', '#d8efe7'); put(d.cost, 112, 1188, '96px Chonburi', '#fff', { max: 470 }); put(`บาท · ${d.count} · ${d.kwh}`, 112, 1246, '500 34px Anuphan', '#d8efe7', { max: 480 });
    x.fillStyle = '#fff'; x.fillRect(620, 1056, 4, 198);
    if (d.perKm) { put('กิโลเมตรละ', 660, 1088, '500 34px Anuphan', '#d8efe7'); put(`${d.perKm} บาท`, 660, 1146, '52px Chonburi', '#ffd34d', { max: 320 }); }
    if (d.best) { put('ค่ายถูกสุด', 660, 1198, '500 34px Anuphan', '#d8efe7'); put(`${d.best.name} ${d.best.rate}`, 660, 1250, '600 40px Anuphan', '#fff', { max: 320 }); }
    return done(cv);
  }

  // rows: [[ชื่อ, รายละเอียด, ยอด]]
  async function slip(d, rows, { color } = {}) {
    await fonts();
    const W = 1080, list = rows.slice(0, 7), H = Math.max(1350, 1010 + list.length * 92), { cv, x, put } = sheet(W, H), ink = '#1d2422', dim = '#68716e', L = 170, R = 910;
    x.fillStyle = '#ffc629'; x.fillRect(0, 0, W, H);
    const top = 90, end = H - 90;
    x.save(); x.shadowColor = 'rgba(60,40,0,.35)'; x.shadowBlur = 40; x.shadowOffsetY = 14; x.fillStyle = '#fdfdfb'; x.beginPath(); x.moveTo(110, top);
    for (let i = 0; i < 43; i++) x.lineTo(110 + (i + 0.5) * 20, top + (i % 2 ? 0 : 14));
    x.lineTo(970, top); x.lineTo(970, end);
    for (let i = 0; i < 43; i++) x.lineTo(970 - (i + 0.5) * 20, end - (i % 2 ? 0 : 14));
    x.lineTo(110, end); x.closePath(); x.fill(); x.restore();
    const dash = (y) => { x.strokeStyle = '#a9b0ad'; x.lineWidth = 3; x.setLineDash([10, 9]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.stroke(); x.setLineDash([]); };
    x.drawImage(await toImage(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="165" viewBox="0 0 320 132">${car(color)}</svg>`), 340, 140);
    put('ORA 5 ของฉัน', W / 2, 378, '64px Chonburi', ink, { align: 'center', max: 720 });
    put(d.range.replace('ORA 5 · ', ''), W / 2, 430, '400 32px Anuphan', dim, { align: 'center' });
    dash(470);
    let y = 530;
    for (const [a, b, c] of list) { put(a, L, y, '600 36px Anuphan', ink, { max: 500 }); put(c, R, y, '600 38px Anuphan', ink, { align: 'right' }); put(b, L, y + 38, '400 28px Anuphan', dim); y += 92; }
    dash(y - 22); y += 62;
    put('รวม', L, y, '600 44px Anuphan', ink); put(`${d.cost} บาท`, R, y + 6, '76px Chonburi', ink, { align: 'right', max: 560 }); y += 70;
    put(`${d.count} · ${d.kwh}`, L, y, '400 32px Anuphan', dim); y += 54;
    if (d.perKm) { put('ตกกิโลเมตรละ', L, y, '400 34px Anuphan', ink); put(`${d.perKm} บาท`, R, y, '600 36px Anuphan', ink, { align: 'right' }); y += 48; }
    if (d.odo) { put('เลขไมล์', L, y, '400 34px Anuphan', ink); put(`${d.odo} กม.`, R, y, '600 36px Anuphan', ink, { align: 'right' }); }
    dash(end - 110); put('ขับดี ๆ แล้วเจอกันหัวจ่ายหน้า', W / 2, end - 52, '500 32px Anuphan', ink, { align: 'center' });
    return done(cv);
  }

  // ---------- ตราประทับจังหวัด ----------
  const INK = ['#b3372b', '#1f5f9e', '#00664f', '#7b3f8c'];
  function stamp(name, date) {
    const h = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7), c = INK[h % 4], size = name.length > 10 ? 10.5 : name.length > 8 ? 15 : 19;
    return `<svg viewBox="0 0 120 120" role="img" aria-label="${name} มาครั้งแรก ${date}" style="transform:rotate(${(h % 23) - 11}deg);color:${c}"><g fill="none" stroke="currentColor"><circle cx="60" cy="60" r="55" stroke-width="3.500"/><circle cx="60" cy="60" r="48" stroke-width="1.200"/><path d="M14 75h92M14 45h92" stroke-width="1.200"/></g><g transform="translate(43 24) scale(.105)" fill="currentColor"><path d="M12 88C8 74 9 62 16 52L34 22Q42 8 62 6.500C100 3 142 3 172 8c26 5 44 20 63 40l40 7c22 4 32 15 31 33q0 12-9 13H22q-8 0-10-13z"/><circle cx="70" cy="98" r="30"/><circle cx="246" cy="98" r="30"/></g><text x="60" y="66" text-anchor="middle" font-family="Chonburi" font-size="${size}" fill="currentColor">${name}</text><text x="60" y="92" text-anchor="middle" font-family="Anuphan" font-weight="600" font-size="11" fill="currentColor">${date}</text></svg>`;
  }

  // ---------- โฮโลแกรมรถ ลากเพื่อหมุน ----------
  const HULL = [[2.22, .56, .36, .64, .72, .4], [2.06, .82, .26, .84, .94, .6], [1.5, .91, .24, .98, 1.07, .7], [.98, .91, .24, 1.04, 1.12, .72], [.3, .91, .24, 1.07, 1.62, .6], [-.4, .91, .24, 1.08, 1.7, .63], [-1.2, .91, .24, 1.09, 1.68, .62], [-1.82, .89, .26, 1.1, 1.58, .58], [-2.12, .84, .28, 1.02, 1.14, .6], [-2.22, .72, .38, .66, .74, .46]];
  function hologram(canvas, { onFrame, still = false } = {}) {
    const ctx = canvas.getContext('2d'), faces = [], rings = HULL.map(([x, w, lo, belt, roof, rw]) => { const half = [[w * .9, lo], [w, (lo + belt) / 2], [w * .96, belt], [rw, roof], [rw * .5, roof + .03]]; return [...half.map(([y, z]) => [x, y, z]), ...[...half].reverse().map(([y, z]) => [x, -y, z])]; });
    for (let i = 1; i < rings.length; i++) for (let j = 0; j < 10; j++) { const k = (j + 1) % 10; faces.push({ p: [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]], glass: i >= 4 && i <= 7 && (j === 2 || j === 6) || (i === 4 && j > 2 && j < 6) }); }
    faces.push({ p: rings[0] }, { p: rings[rings.length - 1] });
    for (const wx of [1.36, -1.36]) for (const s of [1, -1]) {
      const ring = (r, y) => Array.from({ length: 22 }, (_, i) => [wx + Math.cos((i / 22) * 6.283) * r, y * s, .34 + Math.sin((i / 22) * 6.283) * r]);
      faces.push({ p: ring(.34, .95), wheel: 1 }, { p: ring(.2, .96), wheel: 1 });
    }
    for (const s of [.56, -.56]) faces.push({ p: Array.from({ length: 14 }, (_, i) => [2.17, s + Math.cos(i * .449) * .12, .62 + Math.sin(i * .449) * .12]), lamp: 1 });
    const wheels = { FL: [1.36, .95, .34], FR: [1.36, -.95, .34], RL: [-1.36, .95, .34], RR: [-1.36, -.95, .34] };
    let yaw = -.7, pitch = .36, raf = 0, drag = null, idle = 0, W = 0, H = 0;
    const turn = ([x, y, z]) => { const a = x * Math.cos(yaw) - y * Math.sin(yaw), b = x * Math.sin(yaw) + y * Math.cos(yaw), h = z - .75, depth = b * Math.cos(pitch) - h * Math.sin(pitch), up = h * Math.cos(pitch) + b * Math.sin(pitch), f = 9 / (9 + depth), k = W / 5.600; return [W / 2 + a * k * f, H * .53 - up * k * f, depth]; };
    const path = (pts) => { ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); };
    function draw() {
      const r = Math.min(3, devicePixelRatio || 1);
      if (canvas.clientWidth !== W || canvas.width !== Math.round(W * r)) { W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = Math.round(W * r); canvas.height = Math.round(H * r); }
      if (!W) return;
      ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, W, H); ctx.lineJoin = 'round';
      for (const [rad, al] of [[2.6, .5], [2.1, .22], [1.5, .14]]) { path(Array.from({ length: 48 }, (_, i) => turn([Math.cos(i * .1309) * rad, Math.sin(i * .1309) * rad, 0]))); ctx.strokeStyle = `rgba(96,240,220,${al})`; ctx.lineWidth = 1.200; ctx.stroke(); }
      const list = faces.map((f) => { const q = f.p.map(turn); return { ...f, q, d: q.reduce((a, b) => a + b[2], 0) / q.length - (f.wheel ? .12 : f.lamp ? .2 : 0) }; }).sort((a, b) => b.d - a.d);
      for (const f of list) {
        const near = Math.max(0, Math.min(1, .5 - f.d / 4));
        path(f.q); ctx.fillStyle = f.lamp ? 'rgba(255,244,190,.9)' : f.glass ? 'rgba(20,96,108,.62)' : f.wheel ? 'rgba(4,24,32,.9)' : 'rgba(5,40,50,.72)'; ctx.fill();
        ctx.strokeStyle = `rgba(110,245,225,${.14 + near * .75})`; ctx.lineWidth = f.wheel ? 1.800 : 1.100; ctx.stroke();
      }
      onFrame?.(Object.fromEntries(Object.entries(wheels).map(([k, p]) => [k, turn(p)])), W, H);
    }
    const loop = () => { if (!canvas.isConnected) return; if (!drag && performance.now() > idle) yaw += .005; draw(); raf = requestAnimationFrame(loop); };
    canvas.onpointerdown = (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture?.(e.pointerId); };
    canvas.onpointermove = (e) => { if (!drag) return; yaw += (e.clientX - drag[0]) * .011; pitch = Math.max(.05, Math.min(1.35, pitch + (e.clientY - drag[1]) * .008)); drag = [e.clientX, e.clientY]; if (still) draw(); };
    canvas.onpointerup = canvas.onpointercancel = () => { drag = null; idle = performance.now() + 2500; };
    if (still) requestAnimationFrame(draw); else loop();
    return { stop: () => cancelAnimationFrame(raf), redraw: draw };
  }
  return { COLORS, COLOR_NAMES, timeOfDay, ink: (h) => SKY[timeOfDay(h)].ink, car, scene, stone, stamp, poster, slip, hologram };
})();
