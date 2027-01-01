// แผนที่ประเทศไทยแบบซูมได้ วาดจากขอบเขตอำเภอในเครื่อง ไม่เรียกบริการแผนที่ภายนอก
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CarMap = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const merc = (lat) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;

  // TopoJSON -> อำเภอ (วงพิกัด Mercator) และเส้นแบ่งจังหวัด
  function decode(topo) {
    const { scale: [sx, sy], translate: [tx, ty] } = topo.transform;
    const arcs = topo.arcs.map((a) => { let x = 0, y = 0; return a.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, merc(y * sy + ty)]; }); });
    const arc = (i) => (i < 0 ? [...arcs[~i]].reverse() : arcs[i]);
    const owners = arcs.map(() => []);
    const districts = Object.values(topo.objects)[0].geometries.filter((g) => g.arcs).map((g) => {
      const polys = g.type === 'Polygon' ? [g.arcs] : g.arcs, rings = [];
      for (const ring of polys.flat()) {
        ring.forEach((i) => owners[i < 0 ? ~i : i].push(g.properties.p));
        rings.push(ring.flatMap((i, n) => (n ? arc(i).slice(1) : arc(i))));
      }
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      let big = rings[0];
      for (const r of rings) {
        if (r.length > big.length) big = r;
        for (const [x, y] of r) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      }
      const mid = big.reduce((a, [x, y]) => [a[0] + x / big.length, a[1] + y / big.length], [0, 0]);
      return { amphoe: g.properties.a, province: g.properties.p, rings, box, mid };
    });
    return { districts, borders: arcs.filter((_, i) => owners[i].length === 1 || owners[i][0] !== owners[i][1]) };
  }
  function inside(d, x, y) {
    if (x < d.box[0] || x > d.box[2] || y < d.box[1] || y > d.box[3]) return false;
    let hit = false;
    for (const r of d.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }
  const districtAt = (geo, lat, lng) => { const y = merc(lat); return geo.districts.find((d) => inside(d, lng, y)) || null; };
  // อำเภอทั้งหมดที่จุดเหล่านี้ผ่าน จุดติดกันมักอยู่อำเภอเดิม จึงลองอันเดิมก่อน
  function visited(geo, points) {
    const set = new Set();
    let last = null;
    for (const [lat, lng] of points) {
      if (!last || !inside(last, lng, merc(lat))) last = districtAt(geo, lat, lng);
      if (last) set.add(last);
    }
    return set;
  }

  const reach = ({ lat, km }) => km / (111.32 * Math.cos((lat * Math.PI) / 180));
  const provincesWithin = (geo, at) => { const r = reach(at), y = merc(at.lat); return new Set(geo.districts.filter((d) => Math.hypot(d.mid[0] - at.lng, d.mid[1] - y) <= r).map((d) => d.province)); };
  // data: { visited:Set, paths:[[[lat,lng]..]], spots:[{lat,lng,name,count}], focus:[[lat,lng]..]|null }
  function mount(canvas, geo, data, { onPick, view: start } = {}) {
    const ctx = canvas.getContext('2d'), css = (k) => getComputedStyle(canvas).getPropertyValue(k).trim();
    const shape = (list, close) => { const p = new Path2D(); for (const r of list) { r.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); if (close) p.closePath(); } return p; };
    const land = shape(geo.districts.flatMap((d) => d.rings), true), seen = shape([...data.visited].flatMap((d) => d.rings), true), borders = shape(geo.borders), been = new Set([...data.visited].map((d) => d.province)), near = shape(geo.districts.filter((d) => been.has(d.province)).flatMap((d) => d.rings), true);
    const line = (path) => path.map(([lat, lng]) => [lng, merc(lat)]);
    const tracks = shape(data.paths.map(line)), focus = data.focus && shape([line(data.focus)]);
    const spots = data.spots.map((s) => ({ ...s, x: s.lng, y: merc(s.lat) })).sort((a, b) => b.count - a.count);
    const provinces = Object.values(geo.districts.reduce((a, d) => { const b = (a[d.province] ||= { name: d.province, x: 0, y: 0, n: 0 }); b.x += d.mid[0]; b.y += d.mid[1]; b.n++; return a; }, {})).map((p) => ({ name: p.name, x: p.x / p.n, y: p.y / p.n }));
    let W = 0, H = 0, view = start ? { ...start } : null, frame = 0, anim = 0;
    const WORLD = [97.3, merc(5.6), 105.7, merc(20.5)];
    const fitView = ([a, b, c, d], padPx = 28) => ({ x: (a + c) / 2, y: (b + d) / 2, k: Math.min(6000, (W - padPx * 2) / Math.max(c - a, 1e-6), (H - padPx * 2) / Math.max(d - b, 1e-6)) });
    const boxOf = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
    const sx = (x) => (x - view.x) * view.k + W / 2, sy = (y) => H / 2 - (y - view.y) * view.k;
    const clamp = () => { const min = fitView(WORLD, 0).k * 0.8; view.k = Math.min(20000, Math.max(min, view.k)); view.x = Math.min(WORLD[2], Math.max(WORLD[0], view.x)); view.y = Math.min(WORLD[3], Math.max(WORLD[1], view.y)); };

    function draw() {
      frame = 0;
      if (!W || !canvas.isConnected) return;
      const r = canvas.width / W, c = { sea: css('--map-sea'), land: css('--map-land'), seen: css('--map-seen'), prov: css('--map-prov'), line: css('--map-line'), edge: css('--map-edge'), ink: css('--ink'), ink2: css('--ink2'), go: css('--map-go'), card: css('--card') };
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = c.sea; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const k = view.k, world = () => ctx.setTransform(r * k, 0, 0, -r * k, r * (W / 2 - view.x * k), r * (H / 2 + view.y * k));
      world(); ctx.lineJoin = ctx.lineCap = 'round';
      ctx.fillStyle = c.land; ctx.fill(land);
      ctx.fillStyle = c.prov; ctx.fill(near);
      ctx.fillStyle = c.seen; ctx.fill(seen);
      if (data.range) {
        ctx.beginPath(); ctx.arc(data.range.x, data.range.y, data.range.r, 0, 7);
        ctx.fillStyle = c.go; ctx.globalAlpha = 0.14; ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = c.go; ctx.lineWidth = 2 / k; ctx.setLineDash([7 / k, 6 / k]); ctx.stroke(); ctx.setLineDash([]);
      }
      if (k > 90) { ctx.strokeStyle = c.line; ctx.lineWidth = 0.7 / k; ctx.stroke(land); }
      ctx.strokeStyle = c.edge; ctx.lineWidth = 1 / k; ctx.stroke(borders);
      ctx.strokeStyle = c.go; ctx.globalAlpha = focus ? 0.3 : 0.85; ctx.lineWidth = 3 / k; ctx.stroke(tracks); ctx.globalAlpha = 1;
      if (focus) { ctx.strokeStyle = c.card; ctx.lineWidth = 8 / k; ctx.stroke(focus); ctx.strokeStyle = c.go; ctx.lineWidth = 5 / k; ctx.stroke(focus); }
      ctx.setTransform(r, 0, 0, r, 0, 0);
      const boxes = [], text = (name, x, y, size, weight, color, always) => {
        ctx.font = `${weight} ${size}px Anuphan, sans-serif`;
        const w = ctx.measureText(name).width, b = [x - w / 2 - 3, y - size, x + w / 2 + 3, y + 5];
        if (b[2] < 0 || b[0] > W || b[3] < 0 || b[1] > H || (!always && boxes.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]))) return;
        boxes.push(b);
        ctx.lineWidth = 4; ctx.strokeStyle = c.land; ctx.strokeText(name, x - w / 2, y);
        ctx.fillStyle = color; ctx.fillText(name, x - w / 2, y);
      };
      for (const s of spots) {
        const x = sx(s.x), y = sy(s.y), rad = Math.min(10, 5 + Math.log2(s.count));
        boxes.push([x - rad, y - rad, x + rad, y + rad]);
        ctx.beginPath(); ctx.arc(x, y, rad + 2, 0, 7); ctx.fillStyle = c.card; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fillStyle = c.go; ctx.fill();
      }
      for (const s of spots) text(s.name.length > 24 ? s.name.slice(0, 23) + '…' : s.name, sx(s.x), sy(s.y) + 25, 13, 650, c.ink);
      if (k > 350) for (const d of geo.districts) text(d.amphoe, sx(d.mid[0]), sy(d.mid[1]), 12, 400, c.ink2);
      else if (k > 75) for (const p of provinces) text(p.name, sx(p.x), sy(p.y), 12, 500, c.ink2);
    }
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    function to(v, quick) {
      cancelAnimationFrame(anim);
      if (quick || !view || matchMedia('(prefers-reduced-motion:reduce)').matches) { view = v; clamp(); return ask(); }
      const a = { ...view }, t0 = performance.now();
      const step = (t) => { const p = Math.min(1, (t - t0) / 380), e = 1 - (1 - p) ** 3; view = { x: a.x + (v.x - a.x) * e, y: a.y + (v.y - a.y) * e, k: a.k * (v.k / a.k) ** e }; clamp(); ask(); if (p < 1) anim = requestAnimationFrame(step); };
      anim = requestAnimationFrame(step);
    }
    const zoomAt = (f, px = W / 2, py = H / 2, quick) => { const k = Math.min(20000, view.k * f), x = view.x + (px - W / 2) * (1 / view.k - 1 / k), y = view.y - (py - H / 2) * (1 / view.k - 1 / k); to({ x, y, k }, quick); };
    const country = () => to(fitView(WORLD, 8));
    const mine = () => {
      const pts = [...spots.map((s) => [s.x, s.y]), ...data.paths.flatMap(line)];
      if (!pts.length) return country();
      const b = boxOf(pts), m = Math.max(0, 0.06 - (b[2] - b[0])) / 2; // จุดเดียวอย่าซูมจนไม่เห็นรอบข้าง
      to(fitView([b[0] - m, b[1] - m, b[2] + m, b[3] + m], 46));
    };

    // วงระยะที่วิ่งถึง: 1 องศาลองจิจูด = 111.32 x cos(lat) กม. ส่วน Mercator ขยายแนวตั้งเท่ากัน
    if (data.range) data.range = { x: data.range.lng, y: merc(data.range.lat), r: reach(data.range) };
    const ring = () => { const q = data.range; if (q) to(fitView([q.x - q.r, q.y - q.r, q.x + q.r, q.y + q.r], 20)); };
    const size = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, r = Math.min(3, devicePixelRatio || 1);
      if (!w) return;
      W = w; H = h; canvas.width = Math.round(w * r); canvas.height = Math.round(h * r);
      if (!view) view = data.focus?.length ? fitView(boxOf(line(data.focus)), 46) : fitView(WORLD, 8);
      clamp(); draw();
    };
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    document.fonts?.ready.then(() => view && ask());

    const pts = new Map();
    let moved = 0;
    const local = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    canvas.addEventListener('pointerdown', (e) => { cancelAnimationFrame(anim); if (!pts.size) moved = 0; pts.set(e.pointerId, local(e)); canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      const old = pts.get(e.pointerId);
      if (!old) return;
      const now = local(e), other = [...pts].find(([id]) => id !== e.pointerId)?.[1];
      moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
      if (other) {
        const f = Math.hypot(now[0] - other[0], now[1] - other[1]) / Math.max(1, Math.hypot(old[0] - other[0], old[1] - other[1]));
        zoomAt(f, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2, true);
      }
      const share = other ? 2 : 1; // สองนิ้วเลื่อนพร้อมกัน นับนิ้วละครึ่ง
      view.x -= (now[0] - old[0]) / view.k / share; view.y += (now[1] - old[1]) / view.k / share;
      pts.set(e.pointerId, now); clamp(); ask();
    });
    const up = (e) => {
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (e.type !== 'pointerup' || !p || moved > 8 || pts.size) return;
      const near = spots.map((s) => [Math.hypot(sx(s.x) - p[0], sy(s.y) - p[1]), s]).sort((a, b) => a[0] - b[0])[0];
      onPick?.(near && near[0] < 26 ? near[1] : null);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.002), ...local(e), true); }, { passive: false });
    canvas.addEventListener('dblclick', (e) => zoomAt(2, ...local(e)));
    return { zoom: (f) => zoomAt(f), ring, country, mine, at: (lat, lng) => to({ x: lng, y: merc(lat), k: Math.max(view.k, 900) }), view: () => view && { ...view }, picture: () => new Promise((ok) => { draw(); canvas.toBlob(ok, 'image/png'); }), destroy: () => { ro.disconnect(); cancelAnimationFrame(anim); cancelAnimationFrame(frame); } };
  }
  return { decode, districtAt, visited, provincesWithin, mount };
});
