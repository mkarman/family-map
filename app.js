(async function () {
  'use strict';
  const D = await (await fetch('data/family.json', { cache: 'no-cache' })).json();
  const P = D.people, S = Object.fromEntries(D.stories.map(s => [s.id, s])), PH = Object.fromEntries(D.photos.map(p => [p.id, p]));
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const year = d => { const m = String(d || '').match(/\b(\d{4})\b/); return m ? +m[1] : null; };
  const isMobile = () => matchMedia('(max-width: 760px)').matches;
  let healed = false;  // an empty map view repairs itself once

  // ---------- map ----------
  const map = L.map('map', { zoomControl: true, worldCopyJump: true }).setView([42, -40], 3);
  const esri = 'Tiles &copy; Esri';
  const bases = {
    'Street (OpenStreetMap)': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }),
    'Satellite (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: esri + ', Maxar, Earthstar Geographics' }),
    'Topographic (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: esri }),
    'National Geographic style (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: esri + ', National Geographic' }),
    'Terrain contours (OpenTopoMap)': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; <a href="https://opentopomap.org">OpenTopoMap</a>' }),
    'Light gray (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: esri }),
    'US topo maps (USGS)': L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'USGS The National Map' })
  };
  const saved = localStorage.getItem('basemap');
  (bases[saved] || bases['Topographic (Esri)']).addTo(map);
  map.on('baselayerchange', e => { try { localStorage.setItem('basemap', e.name); } catch (_) {} });
  const clusterOpts = { maxClusterRadius: 45, showCoverageOnHover: false, spiderfyOnMaxZoom: true };
  const layers = { photos: null, stories: null, events: null, path: L.layerGroup(), lines: L.layerGroup() };
  // One cluster across content types prevents a photo, story and event at the same
  // place from sitting on top of one another. Phones group a little more widely.
  const combo = L.markerClusterGroup(Object.assign({}, clusterOpts, { maxClusterRadius: isMobile() ? 70 : 50,
    iconCreateFunction: c => {
      const ms = c.getAllChildMarkers(), t = (ms.find(m => m.options.thumb) || {}).options;
      const sz = isMobile() ? 48 : 52;
      if (t) return L.divIcon({ className: '', html: `<div class="photo-pin" style="width:${sz}px;height:${sz}px;position:relative"><img src="${t.thumb}" alt=""><b style="position:absolute;right:2px;bottom:2px;background:#7a4b2a;color:#fff;border-radius:9px;padding:0 6px;font-size:11px">${c.getChildCount()}</b></div>`, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] });
      return L.divIcon({ className: 'marker-cluster marker-cluster-medium combo', html: `<div><span>${c.getChildCount()}</span></div>`, iconSize: [40, 40] });
    } }));
  layers.photos = layers.stories = layers.events = combo;
  const show = { photos: true, stories: true, events: true, lines: !isMobile(), quests: true };

  // legend / layer toggles
  const Legend = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create('div', 'legend');
      d.innerHTML = `<div class="legend-title">Show on map</div>
        <label><input type="checkbox" data-l="photos" checked> 🖼 Photos</label>
        <label><input type="checkbox" data-l="stories" checked> 📖 Stories</label>
        <label><input type="checkbox" data-l="events" checked> ● <span id="events-label">Birthplaces</span></label>
        <label><input type="checkbox" data-l="lines"${show.lines ? ' checked' : ''}> ➝ Family moves (inferred)</label>
        <label><input type="checkbox" data-l="quests" checked> 🧭 Side quests</label>
        <div class="legend-note"><span class="approx-dot"></span> Dashed pin: town or wider area</div>
        <div class="cb"><div id="cb-key"></div></div>
        <label class="om"><input type="checkbox" id="om-on"> 📜 Historical maps</label>
        <div id="om-box" hidden><select id="om-sel"></select><input type="range" id="om-op" min="20" max="100" value="75" title="Historical map opacity"><div id="om-list"></div></div>
        <details class="advanced"><summary>Map &amp; display options</summary>
          <div class="cb advanced-color"><label>Color by <select id="cb-sel"><option value="side">Side</option><option value="line">Family line</option><option value="gen">Generation</option></select></label></div>
          <div class="bm"><label>Map style <select id="bm-sel">${Object.keys(bases).map(k => `<option>${k}</option>`).join('')}</select></label></div>
          <div class="jump">Jump to <button data-jump="us">America</button><button data-jump="eu">Europe</button></div>
          <div class="rst"><button id="reset-map">Reset the map</button> <small style="color:#8a7a6a">build 25</small></div>
        </details>`;
      L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
      d.addEventListener('change', e => { if (e.target.id === 'cb-sel') { colorBy = e.target.value; try { localStorage.setItem('colorby', colorBy); } catch (_) {} colorKey(); renderTree(); render(); return; } if (!e.target.dataset.l) return; show[e.target.dataset.l] = e.target.checked; render(); });
      return d;
    }
  });
  new Legend({ position: 'topleft' }).addTo(map);
  let curBase = bases[saved] ? saved : 'Topographic (Esri)';
  $('#bm-sel').value = curBase;
  $('#bm-sel').onchange = e => { map.removeLayer(bases[curBase]); curBase = e.target.value; bases[curBase].addTo(map); try { localStorage.setItem('basemap', curBase); } catch (_) {} };
  map.on('baselayerchange', e => { curBase = e.name; $('#bm-sel').value = e.name; });
  const US = [[29.5, -97], [45.5, -71]], EU = [[44, -3], [55, 22]];
  $('#reset-map').onclick = () => resetMap();
  document.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => { map.fitBounds(b.dataset.jump === 'us' ? US : EU); document.body.classList.remove('layers-open'); });

  // ---------- colors by side / family line / generation ----------
  let colorBy = localStorage.getItem('colorby') || 'side';
  const bits = n => Math.floor(Math.log2(n));
  const SIDECOL = { W: '#b5562b', K: '#2f6f8f', B: '#3d8b3d', G: '#7b4fa8' };
  const FAMNAME = { W: 'White family', K: 'Karman family', B: 'Bradford family (in-law)', G: 'Gondak family (in-law)' };
  const FAMS = Object.keys(D.roots);
  const inlaw = p => p && (p.side === 'B' || p.side === 'G');
  const LINECOL = { W4: '#b5562b', W5: '#d19a1c', W6: '#8a4fa3', W7: '#c2477a', K4: '#2f6f8f', K5: '#3c9a6b', K6: '#4b63c4', K7: '#7b8a2e' };
  function personAt(side, n) {
    let id = D.roots[side];
    for (let b = bits(n) - 1; b >= 0 && id; b--) {
      const par = (P[id].parents || []).map(x => P[x]).filter(Boolean);
      const want = (n >> b) & 1 ? 'F' : 'M';
      const q = par.find(x => want === 'F' ? x.sex === 'F' : x.sex !== 'F');
      id = q && q.id;
    }
    return id && P[id];
  }
  const LINENAME = {};
  Object.keys(LINECOL).forEach(k => { const q = personAt(k[0], +k[1]); LINENAME[k] = q ? (q.surname || q.name).split(/\s+or\s+/i)[0] : k; });
  const lineOf = p => p.ahn >= 4 ? p.side + (p.ahn >> (bits(p.ahn) - 2)) : null;
  const genOf = p => p.ahn ? bits(p.ahn) : null;
  const GMAX = Math.max(...Object.values(P).map(p => genOf(p) || 0));
  const RAMP = [[242, 193, 78], [224, 123, 57], [194, 65, 59], [142, 44, 92], [75, 42, 107], [31, 42, 90]];
  const genCol = g => { const t = Math.min(1, Math.max(0, (g - 1) / Math.max(1, Math.min(GMAX, 10) - 1))) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i; return 'rgb(' + RAMP[i].map((v, k) => Math.round(v + (RAMP[i + 1][k] - v) * f)).join(',') + ')'; };
  function colorOf(p) {
    if (!p) return '#7a4b2a';
    if (colorBy === 'line') return LINECOL[lineOf(p)] || SIDECOL[p.side];
    if (colorBy === 'gen') return p.ahn ? genCol(genOf(p)) : '#7a4b2a';
    return SIDECOL[p.side] || '#7a4b2a';
  }
  const GNAME = g => g === 1 ? 'Parents' : g === 2 ? 'Grandparents' : g === 3 ? 'Great-grandparents' : `${g - 2}× great-grandparents`;
  function colorKey() {
    $('#cb-sel').value = colorBy;
    const sw = (c, t) => `<span><i style="background:${c}"></i>${esc(t)}</span>`;
    let h = '';
    if (colorBy === 'side') h = FAMS.filter(f => side === 'all' || side[0] === f).map(f => sw(SIDECOL[f], FAMNAME[f])).join('');
    else if (colorBy === 'line') h = Object.keys(LINECOL).filter(k => side === 'all' || k[0] === side[0] && (side.length === 1 || brOfAhn(k[0], +k[1]) === side)).map(k => sw(LINECOL[k], LINENAME[k] + ' line')).join('');
    else h = [1, 2, 3, 4, 5, 6, 8].filter(g => g <= GMAX).map(g => sw(genCol(g), GNAME(g))).concat(GMAX > 8 ? [sw(genCol(10), 'Older')] : []).join('');
    $('#cb-key').innerHTML = h;
  }

  // ---------- old map overlays (georeferenced by Map Warper contributors) ----------
  const OLD = [
    [68526, 'United States, 1839', [15.5, -132.3, 52.4, -60.1], 3, 7],
    [50202, 'Bohemia and Moravia', [47.25, 9.74, 53.98, 21.48], 4, 10],
    [65415, 'Dakota, Minnesota and Nebraska, 1872', [37.34, -105.94, 51.2, -87.48], 5, 10],
    [110759, 'Missouri, 1833', [35.23, -95.54, 41.76, -88.15], 5, 10],
    [66847, 'Indiana, 1850', [36.92, -89.28, 42.78, -82.38], 5, 11],
    [92046, 'Ohio, 1831', [37.28, -86.61, 42.73, -77.2], 5, 11],
    [98178, 'Pennsylvania, 1796', [39.51, -80.72, 42.67, -74.67], 5, 11],
    [55546, 'Virginia, West Virginia and Maryland, 1868', [34.73, -84.03, 40.8, -74.67], 5, 11],
    [91903, 'Maryland, 1855', [36.78, -79.99, 40.83, -74.43], 6, 12],
    [81548, 'New Jersey, 1795', [38.95, -75.63, 41.43, -73.71], 6, 12],
    [39230, 'St. Louis, topographical map', [38.29, -90.79, 38.95, -90.06], 8, 15],
    [79224, 'Pueblo area, USGS 1891', [37.95, -105.05, 38.53, -104.47], 8, 15],
    [64221, 'Denver, 1859', [39.71, -105.05, 39.79, -104.96], 11, 17]
  ];
  map.createPane('old'); map.getPane('old').style.zIndex = 250; map.getPane('old').style.opacity = .75;
  const oldLayers = OLD.map(([id, title, b, minZ, maxZ], i) => ({ title, minZ, maxZ, bounds: L.latLngBounds([b[0], b[1]], [b[2], b[3]]),
    layer: L.tileLayer(`https://mapwarper.net/maps/tile/${id}/{z}/{x}/{y}.png`, { pane: 'old', bounds: [[b[0], b[1]], [b[2], b[3]]], minZoom: minZ, maxZoom: maxZ, zIndex: i + 1 }), id }));
  let oldPick = 'auto', oldCur = null;
  const area = o => (o.bounds.getNorth() - o.bounds.getSouth()) * (o.bounds.getEast() - o.bounds.getWest());
  function bestOld() {
    const z = map.getZoom(), c = map.getCenter();
    return oldLayers.filter(o => z >= o.minZ - 1 && z <= o.maxZ && o.bounds.contains(c)).sort((x, y) => area(x) - area(y))[0] || null;
  }
  function showOld() {
    const on = $('#om-on').checked;
    const want = !on ? null : oldPick === 'auto' ? bestOld() : oldLayers[+oldPick];
    if (want !== oldCur) { if (oldCur) map.removeLayer(oldCur.layer); if (want) want.layer.addTo(map); oldCur = want; }
    if (on) $('#om-list').innerHTML = (want ? `<a href="https://mapwarper.net/maps/${want.id}" target="_blank" rel="noopener">${esc(want.title)}</a>` : 'No old map here. Zoom out or move the map.') + '<br><small>Georeferenced by Map Warper contributors</small>';
  }
  function setOld(on) {
    $('#om-box').hidden = !on; showOld();
    map.attributionControl[on ? 'addAttribution' : 'removeAttribution']('Old maps: <a href="https://mapwarper.net" target="_blank" rel="noopener">Map Warper</a>');
    try { localStorage.setItem('oldmaps', on ? '1' : ''); } catch (_) {}
  }
  $('#om-sel').innerHTML = '<option value="auto">Best map for this view</option>' + oldLayers.map((o, i) => `<option value="${i}">${esc(o.title)}</option>`).join('');
  $('#om-sel').onchange = e => {
    oldPick = e.target.value;
    if (oldPick !== 'auto') { const o = oldLayers[+oldPick]; map.flyToBounds(o.bounds, { maxZoom: o.minZ + 2, duration: 1.2 }); }
    showOld();
  };
  map.on('moveend zoomend', () => { if ($('#om-on').checked) showOld(); });
  $('#om-on').onchange = e => setOld(e.target.checked);
  $('#om-op').oninput = e => map.getPane('old').style.opacity = e.target.value / 100;
  if (localStorage.getItem('oldmaps')) { $('#om-on').checked = true; setOld(true); }

  // ---------- migrations ----------
  const birthOf = p => (p.events || []).find(e => e.ll && /Born|Christened|Baptized/.test(e.t) && e.prec !== 'country');
  const dist = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180)) * 111;
  const MIG = (() => {
    const m = {};
    Object.values(P).forEach(p => {
      if (p.living || !p.ahn) return;
      const b = birthOf(p); if (!b) return;
      p.parents.forEach(q => {
        const pq = P[q]; if (!pq || pq.living) return;
        const a = birthOf(pq); if (!a || dist(a.ll, b.ll) < 40) return;
        const k = a.ll + '|' + b.ll;
        (m[k] = m[k] || { from: a, to: b, people: new Set(), side: p.side, year: year(b.date) || year(a.date) && year(a.date) + 25 }).people.add(p.id);
      });
    });
    return Object.values(m).map(x => Object.assign(x, { people: [...x.people] }));
  })();
  function migrationLayer(list, faded) {
    list.forEach(mg => {
      const col = colorOf(P[mg.people[0]]);
      const f = map.project(mg.from.ll, 3), t = map.project(mg.to.ll, 3);
      const mx = (f.x + t.x) / 2, my = (f.y + t.y) / 2, dx = t.x - f.x, dy = t.y - f.y;
      const c = L.point(mx - dy * .18, my + dx * .18);
      const q = u => L.point((1 - u) * (1 - u) * f.x + 2 * (1 - u) * u * c.x + u * u * t.x, (1 - u) * (1 - u) * f.y + 2 * (1 - u) * u * c.y + u * u * t.y);
      const pts = []; for (let i = 0; i <= 24; i++) pts.push(map.unproject(q(i / 24), 3));
      const fade = faded && faded(mg);
      const opacity = fade ? .25 : .7;
      const line = L.polyline(pts, { color: col, weight: 2, opacity });
      const names = mg.people.map(id => `<a data-person="${id}">${esc(P[id].name)}</a>`).join(', ');
      line.bindPopup(`<h4>Inferred family move</h4>From ${esc(mg.from.place)}<br>to ${esc(mg.to.place)}${mg.year ? ' (by ' + mg.year + ')' : ''}<br><small>Born at the new place: ${names}</small><p><small>Inferred from birthplaces. The actual route and travel date are unknown.</small></p>`);
      line.on('mouseover', () => { line.setStyle({ weight: 3, opacity: 1 }); line.bringToFront(); });
      line.on('mouseout', () => line.setStyle({ weight: 2, opacity }));
      layers.lines.addLayer(line);
      const p0 = q(.68), p1 = q(.72);
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180 / Math.PI;
      layers.lines.addLayer(L.marker(map.unproject(q(.7), 3), { interactive: false, icon: L.divIcon({ className: '', html: `<div class="arrow" style="transform:rotate(${ang}deg);border-left-color:${col};opacity:${fade ? .35 : .9}"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] }) }));
    });
  }

  // ---------- timeline ----------
  let tl = null; // null = all years, else the current year
  const allYears = Object.values(P).filter(p => p.ahn && !p.living).flatMap(p => (p.events || []).map(e => year(e.date)).filter(Boolean));
  const Y0 = Math.max(1600, Math.floor(Math.min(...allYears) / 10) * 10), Y1 = Math.min(2000, Math.ceil(Math.max(...allYears) / 10) * 10);
  const WINDOW = 25;
  let playTimer = null;
  const TL = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create('div', 'timeline');
      if (isMobile()) d.classList.add('mini');
      d.innerHTML = `<button class="tl-open" id="tl-open" title="Timeline">🕰</button><button id="tl-play" title="Play through the years">▶</button>
        <input id="tl-range" type="range" min="${Y0}" max="${Y1}" step="5" value="${Y0}" aria-label="Year">
        <span id="tl-year">All years</span>
        <button id="tl-all" title="Show all years" hidden>✕</button>`;
      L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
      return d;
    }
  });
  new TL({ position: 'bottomright' }).addTo(map);
  $('#tl-open').onclick = () => $('.timeline').classList.toggle('mini');
  function setYear(y) {
    tl = y;
    $('#tl-year').textContent = y == null ? 'All years' : `${y - WINDOW + 1}–${y}`;
    $('#tl-range').setAttribute('aria-label', y == null ? 'Year' : `Show events from ${y - WINDOW + 1} through ${y}`);
    $('#tl-all').hidden = y == null;
    if (y != null) $('#tl-range').value = y;
    if ((selected || couple) && y != null) { selected = null; couple = null; renderTree(); renderCard(); setHash(''); }
    render();
  }
  function setYearQuiet() { tl = null; $('#tl-year').textContent = 'All years'; $('#tl-range').setAttribute('aria-label', 'Year'); $('#tl-all').hidden = true; }
  function stopPlay() { clearInterval(playTimer); playTimer = null; $('#tl-play').textContent = '▶'; }
  $('#tl-range').addEventListener('input', e => { stopPlay(); setYear(+e.target.value); });
  $('#tl-all').onclick = () => { stopPlay(); setYear(null); };
  $('#tl-play').onclick = () => {
    if (playTimer) return stopPlay();
    let y = tl == null || tl >= Y1 ? Y0 : tl;
    $('#tl-play').textContent = '❚❚'; setYear(y);
    playTimer = setInterval(() => { y += 5; if (y > Y1) { stopPlay(); return; } setYear(y); }, 700);
  };

  // ---------- state ----------
  let selected = null, couple = null;
  const FAMCODE = { W: 'white', W0: 'white-white', W1: 'white-koetter', K: 'karman', K0: 'karman-karman', K1: 'karman-carter', B: 'bradford', B0: 'bradford-bradford', B1: 'bradford-vejvoda', G: 'gondak', G0: 'gondak-gondak', G1: 'gondak-boyer', all: 'everyone' };
  const CODEFAM = Object.fromEntries(Object.entries(FAMCODE).map(([k, v]) => [v, k]));
  let side = CODEFAM[new URLSearchParams(location.hash.slice(1)).get('family')] || (FAMCODE[localStorage.getItem('family')] && localStorage.getItem('family')) || 'W';
  if (!D.roots[side[0]] && side !== 'all') side = 'W';
  $('#family').value = side;
  colorKey();
  const photoSide = ph => (ph.people[0] && P[ph.people[0]] && P[ph.people[0]].side) || (ph.story && S[ph.story].side) || 'W';
  // side is 'all', a side ('W' White side, 'K' Karman side) or one main branch:
  // 'W0' White, 'W1' Koetter, 'K0' Karman, 'K1' Carter (the four grandparent couples' lines).
  const BRANCHES = { W0: 'White', W1: 'Koetter', K0: 'Karman', K1: 'Carter', B0: 'Bradford', B1: 'Vejvoda', G0: 'Gondak', G1: 'Boyer' };
  const brOfAhn = (sd, a) => a >= 4 ? sd + ((a >> (bits(a) - 1)) & 1) : null;
  const BR = {};
  function branchesOf(id, seen) {
    if (BR[id]) return BR[id];
    const p = P[id]; if (!p) return [];
    seen = seen || new Set(); if (seen.has(id)) return []; seen.add(id);
    let r = [];
    const own = p.ahn && brOfAhn(p.side, p.ahn);
    if (own) r = [own];
    else if (p.ahn) r = [];  // Kristin, Mike, or their parents: in both branches of their side
    else if (p.sibOf) r = branchesOf(p.sibOf, seen);
    else if (p.fosterChildren) r = [...new Set(p.fosterChildren.flatMap(x => branchesOf(x, seen)))];
    if (!r.length && !p.ahn) for (const k of ['parents', 'children', 'spouses']) { r = [...new Set((p[k] || []).flatMap(x => branchesOf(x, seen)))]; if (r.length) break; }
    if (!r.length) r = [p.side + '0', p.side + '1'];
    return (BR[id] = r);
  }
  const onSide = (x, brs) => side === 'all' || x === side || (side.length === 2 && (brs || []).includes(side));
  const pOn = p => onSide(p.side, branchesOf(p.id));
  const listOn = ids => { const b = [...new Set(ids.filter(id => P[id]).flatMap(id => branchesOf(id)))]; return b; };
  const storyBr = s => s._br || (s._br = (() => { const b = listOn(s.people || []); return b.length ? b : [s.side + '0', s.side + '1']; })());
  const sOn = s => onSide(s.side, storyBr(s)) || (s.also || []).some(f => side === f || side[0] === f);
  const phOn = ph => { const b = listOn(ph.people || []); return onSide(photoSide(ph), b.length ? b : ph.story && S[ph.story] ? storyBr(S[ph.story]) : []); };

  function photoMarker(ph) {
    const sz = 46;
    const m = L.marker(ph.ll, {
      thumb: ph.thumb,
      icon: L.divIcon({ className: '', html: `<div class="photo-pin" style="width:${sz}px;height:${sz}px"><img src="${ph.thumb}" alt="${esc(ph.caption)}" loading="lazy"></div>`, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }),
      title: ph.caption
    });
    m.on('click', () => openPhoto(ph.id, true));
    return m;
  }
  // Each story gets ONE pin, at its main place (the first listed). Its other places
  // appear as small markers only while that story is open in the drawer.
  function storyMarkers(s) {
    const pl = s.places.find(p => p.ll && p.ll[0] > -80);
    if (!pl) return [];
    const m = L.marker(pl.ll, {
      icon: L.divIcon({ className: '', html: `<div class="pin-hit"><div class="story-pin side-${s.side}${s.quest ? ' quest' : ''}"><span>${s.quest ? '🧭' : '📖'}</span></div></div>`, iconSize: [44, 44], iconAnchor: [22, 37], popupAnchor: [0, -34] }),
      title: s.title
    });
    const th = s.photos.slice(0, 4).map(id => `<img src="${PH[id].thumb}" data-photo="${id}" alt="">`).join('');
    const more = s.places.length - 1;
    m.bindPopup(`${s.quest ? '<div class="quest-tag">🧭 Side quest</div>' : ''}<h4>${esc(s.title)}</h4><div>${esc(pl.label)}</div>${more > 0 ? `<div><small>+ ${more} more place${more === 1 ? '' : 's'} in this story, shown when you open it</small></div>` : ''}${th ? `<div class="pop-thumbs">${th}</div>` : ''}<p><a data-story="${s.id}">Read the story →</a></p>`);
    return [m];
  }
  const storyPlaces = L.layerGroup();
  function showStoryPlaces(s) {
    storyPlaces.clearLayers();
    s.places.forEach((pl, i) => {
      if (!pl.ll || pl.ll[0] < -80) return;
      L.marker(pl.ll, { icon: L.divIcon({ className: '', html: `<div class="pin-hit small"><div class="story-place side-${s.side}">${i + 1}</div></div>`, iconSize: [36, 36], iconAnchor: [18, 18] }), title: pl.label, zIndexOffset: 500 })
        .bindTooltip(esc(pl.label)).addTo(storyPlaces);
    });
    storyPlaces.addTo(map);
  }
  function fitTo(pts) {
    map.invalidateSize();
    const b = L.latLngBounds(pts);
    const small = Math.abs(b.getNorth() - b.getSouth()) < 0.3 && Math.abs(b.getEast() - b.getWest()) < 0.3;
    if (small) map.setView(b.getCenter(), 10, { animate: false });
    else map.fitBounds(b.pad(0.25), { maxZoom: 9, animate: false });
  }
  window.addEventListener('resize', () => map.invalidateSize());
  function evLabel(e) { return `${e.t}${e.date ? ' ' + e.date : ''}`; }
  const PREC = { city: 'town or city center', cemetery: 'cemetery location', county: 'approximate: county', state: 'approximate: state', country: 'approximate: country' };
  const COUPLE_COLORS = ['#b5562b', '#2f6f8f'];

  // A street address (house number first) gets a link to see the spot today in Google Maps / Street View.
  function streetLink(place) {
    if (!place || !/^\s*\d+[A-Za-z]?\s+[A-Za-z]/.test(place)) return '';
    const q = encodeURIComponent(place.replace(/,\s*(USA|United States)\s*$/i, ''));
    return `<br><a class="sv-link" href="https://www.google.com/maps/search/?api=1&query=${q}" target="_blank" rel="noopener">📷 See this spot today (Google Maps)</a><br><small>House numbers sometimes changed, and the building may be newer.</small>`;
  }
  // Burial pins without a photo of their own: search Find a Grave for this person (photos there belong to their contributors, so we link rather than copy).
  function graveLink(p, e) {
    if (!/Buried/.test(e.t) || e.photo || (p.events || []).some(x => /Buried/.test(x.t) && x.photo)) return '';
    const parts = (p.name || '').replace(/"[^"]*"/g, '').replace(/,?\s+(Jr|Sr|II|III|IV)\.?$/i, '').trim().split(/\s+/);
    if (parts.length < 2) return '';
    const yrs = (p.years || '').match(/\d{4}/g) || [];
    // married women are usually listed under their last husband's surname
    const sp = p.sex === 'F' && (p.spouses || []).map(x => P[x]).filter(Boolean).pop();
    const spLast = sp && (sp.name || '').replace(/,?\s+(Jr|Sr|II|III|IV)\.?$/i, '').trim().split(/\s+/).pop();
    const q = new URLSearchParams({ firstname: parts[0], lastname: spLast && !/^Living$/i.test(sp.name) ? spLast : parts[parts.length - 1] });
    if (yrs[0] && !/^\?/.test(p.years)) { q.set('birthyear', yrs[0]); q.set('birthyearfilter', '2'); }
    const dy = (p.years || '').split('–')[1]; if (dy && /\d{4}/.test(dy)) { q.set('deathyear', dy.match(/\d{4}/)[0]); q.set('deathyearfilter', '2'); }
    return `<br><a class="sv-link" href="https://www.findagrave.com/memorial/search?${q}" target="_blank" rel="noopener">🪦 Look for this grave on Find a Grave</a>`;
  }
  function eventMarker(p, e, num, opts = {}) {
    const precision = PREC[e.prec];
    const approx = ['city', 'county', 'state', 'country'].includes(e.prec);
    const sz = num ? 22 : 12, col = opts.color || colorOf(p), people = opts.people || [p];
    const ph = e.photo && PH[e.photo];
    const icon = ph
      ? L.divIcon({ className: '', html: `<div class="pin-hit"><div class="photo-pin ev-photo" style="width:40px;height:40px;border-color:${col}"><img src="${ph.thumb}" alt="" loading="lazy">${num ? `<b class="ev-num">${num}</b>` : ''}</div></div>`, iconSize: [44, 44], iconAnchor: [22, 22], popupAnchor: [0, -20] })
      : L.divIcon({ className: '', html: `<div class="pin-hit"><div class="ev-pin${approx ? ' approx' : ''}" style="width:${sz}px;height:${sz}px${num ? ';background:' + col : !opts.color && inlaw(p) ? ';background:#fff;border:3px solid ' + col + (approx ? ';opacity:.65' : '') : ';background:' + col + (approx ? ';opacity:.65' : '')}">${num || ''}</div></div>`, iconSize: [44, 44], iconAnchor: [22, 22], popupAnchor: [0, -10] });
    const names = people.map(q => `<a data-person="${q.id}">${esc(q.name)}</a>`).join(' &amp; ');
    const m = L.marker(e.ll, {
      icon,
      title: `${people.map(q => q.name).join(' & ')}: ${evLabel(e)}`
    });
    m.bindPopup(`<h4>${names}</h4>${esc(evLabel(e))}<br>${esc(e.place)}${e.note ? '<br><i>' + esc(e.note) + '</i>' : ''}${precision ? `<br><small>(${precision})</small>` : ''}${streetLink(e.place)}${graveLink(p, e)}${ph ? `<div class="pop-thumbs"><img src="${ph.thumb}" data-photo="${ph.id}" alt="" style="width:120px;height:120px"></div><small>${esc(ph.caption)}</small>${ph.symbols ? `<p class="symbols">🔍 <b>On the stone:</b> ${esc(ph.symbols)}</p>` : ''}` : ''}`);
    return m;
  }

  const eventRank = t => t === 'Born' || t === 'Christened' || t === 'Baptized' ? 0 : t === 'Died' ? 2 : t === 'Buried' ? 3 : 1;
  function sortedEvents(p) {
    return (p.events || []).slice().sort((a, b) => {
      const ra = eventRank(a.t), rb = eventRank(b.t);
      if (ra === 0 && rb !== 0) return -1; if (rb === 0 && ra !== 0) return 1;
      if (ra >= 2 && rb < 2) return 1; if (rb >= 2 && ra < 2) return -1;
      return (year(a.date) ?? 9999) - (year(b.date) ?? 9999) || ra - rb;
    });
  }
  function addEventSegments(evs, color) {
    // Keep each person's path separate, and make connections involving an
    // undated event visibly less certain than dated chronological steps.
    for (let i = 1; i < evs.length; i++) {
      const dated = year(evs[i - 1].date) && year(evs[i].date);
      layers.path.addLayer(L.polyline([evs[i - 1].ll, evs[i].ll], { color, weight: 2, dashArray: dated ? '5 6' : '2 6', opacity: dated ? .7 : .25 }));
    }
  }
  function coupleEntries() {
    if (!couple) return [];
    const merged = new Map(), out = [];
    [couple.a, couple.b].forEach((id, pi) => {
      const p = P[id]; if (!p) return;
      sortedEvents(p).filter(e => e.ll).forEach(e => {
        const key = [e.t, e.date, e.place, e.ll].join('|');
        if (merged.has(key)) {
          const prior = merged.get(key);
          if (!prior.people.includes(p)) prior.people.push(p);
          return;
        }
        const item = { p, e, people: [p], color: COUPLE_COLORS[pi] };
        merged.set(key, item); out.push(item);
      });
    });
    return out.sort((a, b) => (year(a.e.date) ?? 9999) - (year(b.e.date) ?? 9999) || eventRank(a.e.t) - eventRank(b.e.t));
  }

  function render() {
    Object.values(layers).forEach(l => { l.clearLayers(); map.removeLayer(l); });
    $('#events-label').textContent = selected || tl != null ? 'Life events' : 'Birthplaces';
    const pts = [];
    if (couple) {
      const cp = [P[couple.a], P[couple.b]].filter(Boolean), entries = coupleEntries();
      if (show.events) {
        entries.forEach((x, i) => { layers.path.addLayer(eventMarker(x.p, x.e, i + 1, { color: x.color, people: x.people })); pts.push(x.e.ll); });
        cp.forEach((p, i) => addEventSegments(sortedEvents(p).filter(e => e.ll), COUPLE_COLORS[i]));
      }
      const onPins = new Set(show.events ? entries.map(x => x.e.photo).filter(Boolean) : []);
      const photoIds = [...new Set(cp.flatMap(p => p.photos || []))].filter(id => !onPins.has(id));
      const storyIds = [...new Set(cp.flatMap(p => p.stories || []))];
      if (show.photos) photoIds.map(id => PH[id]).filter(ph => ph && ph.ll).forEach(ph => { layers.path.addLayer(photoMarker(ph)); pts.push(ph.ll); });
      if (show.stories) storyIds.map(id => S[id]).filter(Boolean).forEach(s => storyMarkers(s).forEach(m => { layers.path.addLayer(m); pts.push(m.getLatLng()); }));
      $('#filter-banner').innerHTML = `<span>Couple view: <b>${esc(P[couple.a].name)} &amp; ${esc(P[couple.b].name)}</b> · ${entries.length} events · ${photoIds.length} photos · ${storyIds.length} stories</span><button id="clear-sel">End couple view</button>`;
      $('#filter-banner').hidden = false;
      $('#clear-sel').onclick = () => select(couple.a);
    } else if (!selected) {
      if (tl == null) {
        if (show.photos) D.photos.filter(ph => ph.ll && phOn(ph)).forEach(ph => layers.photos.addLayer(photoMarker(ph)));
        if (show.stories) D.stories.filter(s => sOn(s) && (!s.quest || show.quests)).forEach(s => storyMarkers(s).forEach(m => layers.stories.addLayer(m)));
        if (show.events) Object.values(P).forEach(p => {
          if (p.living || !p.ahn || !pOn(p)) return;
          const b = (p.events || []).find(e => e.ll && /Born|Christened|Baptized/.test(e.t));
          if (b) layers.events.addLayer(eventMarker(p, b, 0));
        });
        if (show.lines) migrationLayer(MIG.filter(m => onSide(m.side, listOn([...m.people]))));
        $('#filter-banner').hidden = true;
      } else {
        let n = 0;
        if (show.events) Object.values(P).forEach(p => {
          if (p.living || !p.ahn || !pOn(p)) return;
          (p.events || []).forEach(e => { const y = year(e.date); if (e.ll && y && y > tl - WINDOW && y <= tl) { layers.events.addLayer(eventMarker(p, e, 0)); n++; } });
        });
        if (show.lines) migrationLayer(MIG.filter(m => onSide(m.side, listOn([...m.people])) && m.year && m.year <= tl), m => m.year <= tl - WINDOW);
        $('#filter-banner').innerHTML = `<span><b>${tl - WINDOW + 1}–${tl}</b>: ${n} life event${n === 1 ? '' : 's'} on the map. Older moves are faded.</span><button id="clear-sel">All years</button>`;
        $('#filter-banner').hidden = false;
        $('#clear-sel').onclick = () => { stopPlay(); setYear(null); };
      }
    } else {
      const p = P[selected];
      const evs = sortedEvents(p).filter(e => e.ll);
      if (show.events) {
        evs.forEach((e, i) => { layers.path.addLayer(eventMarker(p, e, i + 1)); pts.push(e.ll); });
        addEventSegments(evs, '#7a4b2a');
      }
      const onPins = new Set(show.events ? evs.map(e => e.photo).filter(Boolean) : []);
      if (show.photos) (p.photos || []).filter(id => !onPins.has(id)).map(id => PH[id]).filter(ph => ph.ll).forEach(ph => { layers.path.addLayer(photoMarker(ph)); pts.push(ph.ll); });
      if (show.stories) (p.stories || []).map(id => S[id]).forEach(s => storyMarkers(s).forEach(m => { layers.path.addLayer(m); pts.push(m.getLatLng()); }));
      const n = (p.photos || []).length, ns = (p.stories || []).length;
      $('#filter-banner').innerHTML = `<span>Showing <b>${esc(p.name)}</b>: ${evs.length} place${evs.length === 1 ? '' : 's'}, ${n} photo${n === 1 ? '' : 's'}, ${ns} stor${ns === 1 ? 'y' : 'ies'}</span><button id="clear-sel">Family overview</button>`;
      $('#filter-banner').hidden = false;
      $('#clear-sel').onclick = () => select(null);
    }
    const seen = new Set();
    let shown = 0;
    Object.values(layers).forEach(l => { if (seen.has(l)) return; seen.add(l); if (l.getLayers().length) { shown += l.getLayers().length; l.addTo(map); } });
    if (!shown && !selected && tl == null && !healed) {  // empty overview: put it right by itself, once
      healed = true;
      resetMap();
      return;
    }
    if (!shown && !selected && tl == null) {
      $('#filter-banner').innerHTML = '<span>Nothing to show with the current choices.</span><button id="clear-sel">Reset the map</button>';
      $('#filter-banner').hidden = false;
      $('#clear-sel').onclick = resetMap;
    }
    if (selected && pts.length) fitTo(pts);
  }

  // ---------- tree ----------
  const expanded = new Set();
  function nodeHTML(id, depth) {
    const p = P[id]; if (!p) return '';
    const par = p.parents.filter(x => P[x]);
    const open = expanded.has(id);
    const badges = [(p.photos || []).length ? '🖼' : '', (p.stories || []).length ? '📖' : ''].join('');
    let h = `<li><div class="node${p.living ? ' living' : ''}${selected === id ? ' selected' : ''}" data-id="${id}">
      <span class="caret${par.length ? '' : ' empty'}" data-toggle="${id}">${open ? '▼' : '▶'}</span>
      <span class="nm">${p.ahn ? `<i class="ln" style="background:${colorOf(p)}"></i>` : ''}${esc(p.name)}${p.aka ? ` <i class="aka">"${esc(p.aka)}"</i>` : ''}</span>${p.years ? `<span class="yrs">${esc(p.years)}</span>` : ''}<span class="badges">${badges}</span></div>`;
    if (par.length && open) {
      const ord = par.slice().sort((a, b) => (P[a].sex === 'F') - (P[b].sex === 'F'));
      h += `<ul class="tree">${ord.map(x => nodeHTML(x, depth + 1)).join('')}</ul>`;
    }
    return h + '</li>';
  }
  function expandDepth(id, d) { if (d <= 0 || !P[id]) return; expanded.add(id); P[id].parents.forEach(x => expandDepth(x, d - 1)); }
  function renderTree() {
    const r = D.roots;
    if (BRANCHES[side]) {
      const a = side[0], b = +side[1], base = 4 + 2 * b;
      // walk from the root by ahnentafel bits, so a living (hidden) parent still links the line above
      const atAhn = n => Object.values(P).find(p => p.side === a && p.ahn === n) || (() => {
        let id = r[a];
        for (const bit of n.toString(2).slice(1)) {
          const ps = (P[id]?.parents || []).map(x => P[x]).filter(Boolean);
          const want = bit === '0' ? 'M' : 'F';
          const q = ps.find(x => x.sex === want) || (ps.length === 1 && !ps[0].sex ? ps[0] : null);
          if (!q) return null; id = q.id;
        }
        return P[id];
      })();
      const top = [base, base + 1].map(atAhn).filter(Boolean);
      $('#tree').innerHTML = `<div class="branch-title"><span class="dot" style="background:${SIDECOL[a]}"></span>${BRANCHES[side]} line</div>` +
        top.map(p => `<ul class="tree root">${nodeHTML(p.id, 0)}</ul>`).join('');
      return;
    }
    $('#tree').innerHTML = FAMS.filter(f => onSide(f)).map(f => `
      <div class="branch-title"><span class="dot" style="background:${SIDECOL[f]}"></span>${FAMNAME[f]}</div>
      <ul class="tree root">${nodeHTML(r[f], 0)}</ul>`).join('');
  }
  $('#tree').addEventListener('click', e => {
    const t = e.target.closest('[data-toggle]');
    if (t && !t.classList.contains('empty')) { const id = t.dataset.toggle; expanded.has(id) ? expanded.delete(id) : expanded.add(id); renderTree(); return; }
    const n = e.target.closest('.node'); if (n) select(n.dataset.id);
  });
  // reveal a person in the tree by expanding their descendants' path
  function reveal(id) {
    const r = Object.values(D.roots);
    const path = (from, target, seen = new Set()) => {
      if (from === target) return [from];
      if (seen.has(from)) return null; seen.add(from);
      for (const x of (P[from]?.parents || [])) { const q = path(x, target, seen); if (q) return [from, ...q]; }
      return null;
    };
    for (const root of r) { const q = path(root, id); if (q) { q.slice(0, -1).forEach(x => expanded.add(x)); return true; } }
    return false;
  }

  // ---------- person card ----------
  function personLink(id) { const p = P[id]; return p ? `<a data-person="${id}">${esc(p.name)}</a>` : ''; }
  function renderCoupleCard(c) {
    const a = P[couple.a], b = P[couple.b], entries = coupleEntries();
    let h = `<button class="card-close" id="card-close" aria-label="Close couple view">×</button><h2>${esc(a.name)} &amp; ${esc(b.name)}</h2><p class="rel">Couple view · two life paths, combined events and photographs</p>`;
    h += `<div class="couple-key">${[a, b].map((p, i) => `<span><i style="background:${COUPLE_COLORS[i]}"></i><b>${esc(p.name)}</b>${p.years ? ` <small>${esc(p.years)}</small>` : ''}</span>`).join('')}</div>`;
    h += `<div class="couple-actions"><button class="chip" data-person="${a.id}">View ${esc(a.name)} alone</button><button class="chip" data-person="${b.id}">View ${esc(b.name)} alone</button></div>`;
    if (entries.length) h += `<h3>Mapped life events</h3><ul class="evlist couple-events">${entries.map((x, i) => `<li data-ll="${x.e.ll}"><span class="n" style="background:${x.color}">${i + 1}</span><span><b>${esc(x.e.t)}</b> ${esc(x.e.date)}${x.e.place ? ', ' + esc(x.e.place) : ''}<br><small>${esc(x.people.map(p => p.name).join(' & '))}</small>${PREC[x.e.prec] ? ` <span class="approx">(${PREC[x.e.prec]})</span>` : ''}</span></li>`).join('')}</ul>`;
    else h += '<p>This couple has no mapped life events yet.</p>';
    if (entries.some(x => !year(x.e.date))) h += '<p class="path-note">Faint map connections involve an undated event and do not imply a certain sequence.</p>';
    c.innerHTML = h; c.hidden = false; c.scrollTop = 0;
    $('#card-close').onclick = () => select(null);
  }
  function renderCard() {
    const c = $('#person-card');
    if (couple) { renderCoupleCard(c); return; }
    if (!selected) { c.hidden = true; return; }
    const p = P[selected];
    let h = `<button class="card-close" id="card-close" aria-label="Close">×</button><h2>${esc(p.name)}</h2>`;
    if (p.living) {
      h += `<p class="rel">Living person. Details are kept private.</p>`;
    } else {
      h += `<p class="rel">${esc(p.years || '')}${p.rel ? ' · ' + esc(p.rel) : ''}</p>`;
      if (p.aka) h += `<p class="aka-line">Also known as <b>"${esc(p.aka)}"</b>${p.note ? '. ' + esc(p.note) : ''}</p>`;
      else if (p.note) h += `<p class="aka-line">${esc(p.note)}</p>`;
      const spouses = (p.spouses || []).filter(id => P[id]);
      if (spouses.length) h += `<div class="couple-launch"><label for="couple-spouse">Explore as a couple</label><div><select id="couple-spouse">${spouses.map(id => `<option value="${id}">${esc(P[id].name)}${P[id].years ? ' · ' + esc(P[id].years) : ''}</option>`).join('')}</select><button id="open-couple" class="chip">Open couple view</button></div></div>`;
      const evs = sortedEvents(p); let n = 0;
      if (evs.length) h += `<h3>Life events</h3><ul class="evlist">${evs.map(e => {
        const num = e.ll ? ++n : '';
        return `<li ${e.ll ? `data-ll="${e.ll}"` : ''}><span class="n${e.ll ? '' : ' nomap'}">${num || '–'}</span><span><b>${esc(e.t)}</b> ${esc(e.date)}${e.place ? ', ' + esc(e.place) : ''}${e.with ? ' (to ' + personLink(e.with) + ')' : ''}${e.note ? ' · <i>' + esc(e.note) + '</i>' : ''}${PREC[e.prec] ? ` <span class="approx">(${PREC[e.prec]})</span>` : ''}${streetLink(e.place) ? ` <a class="sv-link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.place.replace(/,\s*(USA|United States)\s*$/i, ''))}" target="_blank" rel="noopener" title="See this spot today">📷</a>` : ''}</span></li>`;
      }).join('')}</ul>`;
      if (evs.some(e => e.ll && !year(e.date))) h += '<p class="path-note">Faint map connections involve an undated event and do not imply a certain sequence.</p>';
    }
    if ((p.stories || []).length) h += `<h3>Stories</h3><div class="links">${p.stories.map(id => `<a data-story="${id}">${S[id].quest ? '🧭 ' : ''}${esc(S[id].title)}</a>`).join('')}</div>`;
    const fq = D.stories.filter(s => s.quest && !(p.stories || []).includes(s.id) && s.people.some(id => P[id].sibOf === p.id || (P[id].parents || []).includes(p.id) || (P[id].sibOf && P[P[id].sibOf].parents.includes(p.id))));
    if (fq.length) h += `<h3>🧭 Side quests in the family</h3><div class="links">${fq.map(s => `<a data-story="${s.id}">${esc(s.title)}</a>`).join('')}</div>`;
    if ((p.photos || []).length) h += `<h3>Photos</h3><div class="thumbs">${p.photos.map(id => `<img src="${PH[id].thumb}" data-photo="${id}" alt="${esc(PH[id].caption)}" title="${esc(PH[id].caption)}">`).join('')}</div>`;
    const fam = [['Parents', p.parents], ['Foster parents', p.fosterParents], ['Spouses', p.spouses], ['Children', p.children], ['Foster child', p.fosterChildren]].filter(([, l]) => l && l.length);
    fam.forEach(([k, l]) => { h += `<h3>${k}</h3><div class="links">${l.map(personLink).join('')}</div>`; });
    c.innerHTML = h; c.hidden = false; c.scrollTop = 0;
    $('#card-close').onclick = () => select(null);
    const openCouple = $('#open-couple');
    if (openCouple) openCouple.onclick = () => selectCouple(p.id, $('#couple-spouse').value);
  }
  $('#person-card').addEventListener('click', e => {
    const li = e.target.closest('li[data-ll]');
    if (li && !e.target.closest('a')) { const [a, b] = li.dataset.ll.split(',').map(Number); map.setView([a, b], 10); if (isMobile()) $('#sidebar').classList.remove('open'); }
  });

  function select(id, opts = {}) {
    const hadFocus = !!(selected || couple);
    selected = id; couple = null; closeWelcome();
    if (id && tl != null) { stopPlay(); setYearQuiet(); }
    if (id && P[id] && !pOn(P[id])) setFamily(P[id].side, true);
    if (id) reveal(id);
    renderTree(); renderCard(); render();
    if (!id && hadFocus) fitAll();
    if (!opts.noHash) setHash(id ? 'person=' + encodeURIComponent(id) : '');
    if (id) { const n = document.querySelector(`.node[data-id="${CSS.escape(id)}"]`); if (n) n.scrollIntoView({ block: 'nearest' }); }
  }
  function selectCouple(a, b, opts = {}) {
    if (!P[a] || !P[b] || a === b) return;
    stopPlay(); setYearQuiet(); closeWelcome();
    selected = a; couple = { a, b };
    if (!pOn(P[a])) setFamily(P[a].side, true);
    reveal(a);
    renderTree(); renderCard(); render();
    if (!opts.noHash) setHash('couple=' + [a, b].map(x => encodeURIComponent(x)).join(','));
    if (isMobile()) $('#sidebar').classList.add('open');
  }

  // ---------- story drawer ----------
  let tour = null;
  function startTour(pid) {
    const p = pid && P[pid];
    let list;
    if (pid === 'intro') {
      const eligible = D.stories.filter(s => sOn(s) && !s.quest);
      const preferred = eligible.filter(s => s.photos.length && s.places.some(pl => pl.ll));
      list = [...preferred, ...eligible].filter((s, i, a) => a.findIndex(x => x.id === s.id) === i).slice(0, 5).map(s => s.id);
    } else list = pid === 'quests' ? D.stories.filter(s => s.quest && sOn(s)).map(s => s.id) : (p ? (p.stories || []) : D.stories.filter(s => sOn(s)).map(s => s.id));
    if (!list.length) return;
    tour = { list, i: 0, pid: p ? pid : (pid === 'quests' || pid === 'intro' ? pid : null) };
    openStory(list[0], null, true);
  }
  function tourStep(d) {
    if (!tour) return;
    tour.i = Math.max(0, Math.min(tour.list.length - 1, tour.i + d));
    openStory(tour.list[tour.i], null, true);
  }
  function flyToStory(s) {
    const lls = s.places.map(p => p.ll).filter(ll => ll && ll[0] > -80);
    if (!lls.length) return;
    if (isMobile()) return;
    const b = L.latLngBounds(lls);
    const opts = { paddingTopLeft: [40, 40], paddingBottomRight: [$('#drawer').offsetWidth + 40, 60], maxZoom: 9, duration: 1.6 };
    if (lls.length === 1 || b.getNorthEast().distanceTo(b.getSouthWest()) < 5000) map.flyTo(lls[0], 9, { duration: 1.6 });
    else map.flyToBounds(b, opts);
  }
  function openStory(sid, heroPhoto, fromTour) {
    const s = S[sid]; if (!s) return;
    closeWelcome();
    $('#drawer').classList.remove('gallery-mode');
    if (!fromTour) tour = null;
    const hero = heroPhoto ? PH[heroPhoto] : (s.photos[0] ? PH[s.photos[0]] : null);
    const others = s.photos.filter(id => !hero || id !== hero.id);
    if (!$('#drawer').hidden && $('#drawer-body .storylist')) listScroll = $('#drawer').scrollTop;
    const backGallery = listMode === 'gallery' && !tour;
    const backPid = !backGallery && selected && (P[selected].stories || []).length ? selected : null;
    const backQ = !backGallery && !backPid && (listMode === 'quests' || (tour && tour.pid === 'quests'));
    const backTarget = backGallery ? 'gallery' : backPid || (backQ ? 'quests' : 'all');
    listMode = 'story';
    let h = `<button class="back" data-list="${backTarget}">← ${backGallery ? 'Photo gallery' : backPid ? 'Stories about ' + esc(P[backPid].name) : backQ ? 'Side quests' : 'All stories'}</button>`;
    const tourBar = tour ? `<div class="tourbar"><button class="tour-nav" data-tour="-1" ${tour.i ? '' : 'disabled'}>‹ Previous</button><span>Tour · ${tour.i + 1} of ${tour.list.length}</span><button class="tour-nav" data-tour="1" ${tour.i < tour.list.length - 1 ? '' : 'disabled'}>Next story ›</button></div>` : '';
    h += tourBar;
    h += `<p class="grp">${esc(s.group || '')}</p>${s.quest ? `<p class="quest-tag">🧭 Side quest: ${esc(s.quest)}</p>` : ''}<h2>${esc(s.title)}</h2>`;
    if (hero) h += `<img class="hero" src="${hero.src}" data-photo="${hero.id}" alt="${esc(hero.caption)}"><p class="herocap">${esc(hero.caption)}</p>${hero.symbols ? `<p class="symbols">🔍 <b>On the stone:</b> ${esc(hero.symbols)}</p>` : ''}`;
    if (others.length) h += `<div class="thumbs">${others.map(id => `<img src="${PH[id].thumb}" data-photo="${id}" alt="${esc(PH[id].caption)}" title="${esc(PH[id].caption)}">`).join('')}</div>`;
    if (s.people.length) h += `<div class="people">${s.people.map(id => `<button class="chip" data-person="${id}" title="${esc(P[id].rel || '')}">${esc(P[id].name)}${!P[id].ahn && P[id].rel ? ` <small>(${esc(P[id].rel.replace(/^\w+'s /, ''))})</small>` : ''}</button>`).join('')}</div>`;
    if (s.places.length) h += `<div class="places">📍 ${s.places.map((pl, i) => `<a data-goto="${pl.ll}">${i + 1}. ${esc(pl.label)}</a>`).join(' · ')}</div>`;
    h += `<div class="story">${s.html}</div>`;
    if (tour) h += tourBar.replace('class="tourbar"', 'class="tourbar end"');
    $('#drawer-body').innerHTML = h; $('#drawer').hidden = false; $('#drawer').scrollTop = 0;
    setHash('story=' + sid);
    showStoryPlaces(s);
    flyToStory(s);
  }
  let listScroll = 0, listFor = null;
  let listMode = 'all';
  function storyList(pid) {
    closeWelcome();
    $('#drawer').classList.remove('gallery-mode');
    storyPlaces.clearLayers();
    const q = pid === 'quests';
    const p = !q && pid && P[pid];
    const items = q ? D.stories.filter(s => s.quest && sOn(s)) : p ? (p.stories || []).map(id => S[id]) : D.stories.filter(s => sOn(s));
    listFor = p ? pid : q ? 'quests' : null; listMode = q ? 'quests' : 'all';
    let h = `<h2>${q ? '🧭 Side quests' : p ? 'Stories about ' + esc(p.name) : side === 'all' ? 'All stories' : BRANCHES[side] ? BRANCHES[side] + ' line stories' : FAMNAME[side] + ' stories'}</h2>`;
    if (q) h += `<p class="grp">Stories about brothers, aunts, uncles and cousins off the direct line, and family legends. <a class="backlink" data-list="all">See all stories</a></p>`;
    else if (p) h += `<p class="grp"><a class="backlink" data-list="all">See all stories</a></p>`;
    if (items.length > 1) h += `<button class="tour-start" data-tourstart="${q ? 'quests' : p ? pid : ''}">▶ Take the ${q ? 'side-quest' : 'guided'} tour (${items.length} stories)</button>`;
    h += `<ul class="storylist">`; let g = null;
    items.forEach(s => {
      if (s.group !== g) { g = s.group; h += `<li class="grp-h">${esc(g)}</li>`; }
      h += `<li data-story="${s.id}"><h4>${s.quest ? '🧭 ' : ''}${esc(s.title)}</h4><small>${esc(s.places.map(p => p.label).join(' · '))}</small></li>`;
    });
    $('#drawer-body').innerHTML = h + '</ul>'; $('#drawer').hidden = false; $('#drawer').scrollTop = 0;
    setHash(selectionHash());
  }
  function openGallery() {
    closeWelcome(); tour = null; storyPlaces.clearLayers();
    listMode = 'gallery'; listFor = null;
    $('#drawer').classList.add('gallery-mode');
    const available = D.photos.filter(phOn);
    const kinds = [...new Set(available.map(ph => ph.kind).filter(Boolean))].sort();
    const collection = side === 'all' ? 'All four families' : BRANCHES[side] ? BRANCHES[side] + ' line' : FAMNAME[side];
    $('#drawer-body').innerHTML = `<p class="grp">${esc(collection)} · use the Family selector to change collections</p><h2>Photo gallery</h2>
      <div class="gallery-tools"><label><span>Search photos</span><input id="gallery-q" type="search" placeholder="Caption, person, place or story…" autocomplete="off"></label>
      <label><span>Type</span><select id="gallery-kind"><option value="">All types</option>${kinds.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('')}</select></label></div>
      <p id="gallery-count" class="grp" aria-live="polite"></p><div id="gallery-grid" class="gallery-grid"></div>`;
    $('#drawer').hidden = false; $('#drawer').scrollTop = 0;
    const draw = () => {
      const q = $('#gallery-q').value.trim().toLowerCase(), kind = $('#gallery-kind').value;
      const words = q.split(/\s+/).filter(Boolean);
      const items = available.filter(ph => {
        if (kind && ph.kind !== kind) return false;
        const text = [ph.caption, ph.place, ph.kind, ph.story && S[ph.story] && S[ph.story].title, ...ph.people.map(id => P[id] && P[id].name)].filter(Boolean).join(' ').toLowerCase();
        return words.every(w => text.includes(w));
      });
      $('#gallery-count').textContent = `${items.length} of ${available.length} photo${available.length === 1 ? '' : 's'}`;
      $('#gallery-grid').innerHTML = items.length ? items.map(ph => `<button class="photo-card" data-photo="${ph.id}" type="button"><img src="${ph.thumb}" alt="${esc(ph.caption)}" loading="lazy"><span class="photo-card-body"><b>${esc(ph.caption)}</b>${ph.place ? `<small>📍 ${esc(ph.place)}</small>` : ''}${ph.kind ? `<em>${esc(ph.kind)}</em>` : ''}</span></button>`).join('') : '<p class="gallery-empty">No photos match these filters. Try a different name, place or type.</p>';
    };
    $('#gallery-q').addEventListener('input', draw);
    $('#gallery-kind').addEventListener('change', draw);
    draw(); setHash('gallery=1');
  }
  function selectionHash() {
    if (couple) return 'couple=' + [couple.a, couple.b].map(x => encodeURIComponent(x)).join(',');
    return selected ? 'person=' + encodeURIComponent(selected) : '';
  }
  function closeDrawer() { tour = null; storyPlaces.clearLayers(); $('#drawer').hidden = true; $('#drawer').classList.remove('gallery-mode'); listMode = 'all'; setHash(selectionHash()); }
  $('#drawer-close').onclick = closeDrawer;

  // ---------- photos ----------
  function openPhoto(id, fromMap) {
    const ph = PH[id];
    if (fromMap && ph.story) { openStory(ph.story, id); return; }
    $('#lb-img').src = ph.src; $('#lb-img').alt = ph.caption;
    const ppl = ph.people.map(x => `<a data-person="${x}">${esc(P[x].name)}</a>`).join(', ');
    $('#lb-cap').innerHTML = `${esc(ph.caption)}${ph.place ? ' · ' + esc(ph.place) : ''}${ppl ? '<br>' + ppl : ''}${ph.story && ($('#drawer').hidden || listMode === 'gallery') ? `<br><a data-story="${ph.story}">Read the story →</a>` : ''}${ph.symbols ? `<p class="symbols">🔍 <b>On the stone:</b> ${esc(ph.symbols)}</p>` : ''}`;
    $('#lightbox').hidden = false;
  }
  const closeLb = () => { $('#lightbox').hidden = true; };
  $('#lb-close').onclick = closeLb;
  $('#lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox') closeLb(); });
  document.addEventListener('keydown', e => { if (tour && $('#lightbox').hidden && !e.target.closest('input') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { tourStep(e.key === 'ArrowRight' ? 1 : -1); return; } if (e.key === 'Escape') { if (!$('#lightbox').hidden) closeLb(); else if (!$('#drawer').hidden) closeDrawer(); else if (!$('#welcome').hidden) closeWelcome(); } });

  // ---------- welcome / discovery ----------
  function closeWelcome() {
    const w = $('#welcome'); if (!w || w.hidden) return;
    w.hidden = true;
    try { localStorage.setItem('welcomeSeen', '1'); } catch (_) {}
  }
  function openWelcome() {
    tour = null; storyPlaces.clearLayers(); listMode = 'all'; listFor = null;
    $('#drawer').hidden = true; $('#drawer').classList.remove('gallery-mode');
    $('#sidebar').classList.remove('open'); document.body.classList.remove('layers-open');
    $('#welcome').hidden = false; setHash(selectionHash());
  }
  $('#welcome-close').onclick = closeWelcome;
  $('#welcome-tour').onclick = () => { closeWelcome(); startTour('intro'); };
  $('#welcome-people').onclick = () => {
    closeWelcome();
    if (isMobile()) $('#sidebar').classList.add('open');
    $('#search').focus();
  };
  $('#welcome-photos').onclick = openGallery;
  $('#btn-start').onclick = openWelcome;

  // ---------- global link handling ----------
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-person],[data-story],[data-photo],[data-goto]');
    if (!a || a.closest('#tree')) return;
    if (a.dataset.person) { closeLb(); if (!$('#drawer').hidden) closeDrawer(); select(a.dataset.person); if (isMobile()) $('#sidebar').classList.add('open'); }
    else if (a.dataset.story) { closeLb(); map.closePopup(); openStory(a.dataset.story); }
    else if (a.dataset.photo) openPhoto(a.dataset.photo, false);
    else if (a.dataset.goto) { const [x, y] = a.dataset.goto.split(',').map(Number); map.setView([x, y], 9); if (isMobile()) $('#drawer').hidden = true; }
  });
  $('#btn-all').onclick = () => select(null);
  function fitAll() {
    const births = Object.values(P).filter(p => !p.living && p.ahn && pOn(p)).map(p => (p.events || []).find(e => e.ll && /Born|Christened|Baptized/.test(e.t))).filter(Boolean).map(e => e.ll);
    const all = [...D.photos.filter(p => p.ll && phOn(p)).map(p => p.ll), ...D.stories.filter(s => sOn(s)).flatMap(s => s.places.map(p => p.ll)), ...births].filter(ll => ll && ll[0] > -80);
    if (all.length) map.fitBounds(L.latLngBounds(all).pad(0.05), { animate: false });
  }
  function resetMap() {
    Object.keys(show).forEach(k => { show[k] = k !== 'lines' || !isMobile(); });
    document.querySelectorAll('.legend [data-l]').forEach(cb => { cb.checked = !!show[cb.dataset.l]; });
    stopPlay(); setYearQuiet();
    document.body.classList.remove('layers-open');
    $('#sidebar').classList.remove('open');
    selected = null; couple = null;
    try { localStorage.removeItem('family'); } catch (_) {}
    $('#filter-banner').hidden = true;
    setFamily('W');
    renderTree(); renderCard(); render(); fitAll();
  }
  window.resetMap = resetMap;

  function setFamily(v, quiet) {
    side = v; $('#family').value = v; colorKey();
    try { localStorage.setItem('family', v); } catch (_) {}
    FAMS.forEach(f => { if (onSide(f)) expandDepth(D.roots[f], 4); });
    if (quiet) return;
    if (selected && !pOn(P[selected])) select(null); else { renderTree(); render(); }
    if (!selected) fitAll();
    if (!$('#drawer').hidden && listMode === 'gallery') openGallery();
    else if (!$('#drawer').hidden && $('#drawer-body .storylist') && !listFor) storyList();
    setHash(location.hash.replace(/^#/, '').split('&').filter(x => x && !x.startsWith('family=')).join('&'));
  }
  $('#family').onchange = e => setFamily(e.target.value);
  $('#btn-stories').onclick = () => storyList();
  $('#btn-photos').onclick = openGallery;
  $('#btn-quests').onclick = () => storyList('quests');
  $('#drawer').addEventListener('click', e => {
    const t = e.target.closest('[data-tour],[data-tourstart]');
    if (t) { if (t.dataset.tour) tourStep(+t.dataset.tour); else startTour(t.dataset.tourstart || null); return; }
    const b = e.target.closest('[data-list]'); if (!b) return;
    tour = null;
    const back = b.classList.contains('back');
    const pid = b.dataset.list === 'all' ? null : b.dataset.list;
    if (pid === 'gallery') { openGallery(); return; }
    const keep = back && listFor === pid;
    storyList(pid);
    if (keep) $('#drawer').scrollTop = listScroll;
  });
  $('#toggle-sidebar').onclick = () => $('#sidebar').classList.toggle('open');
  document.querySelectorAll('[data-bb]').forEach(b => b.onclick = () => {
    const k = b.dataset.bb, body = document.body;
    if (k !== 'layers') body.classList.remove('layers-open');
    if (k === 'people') { closeDrawer(); $('#sidebar').classList.toggle('open'); }
    else if (k === 'stories' || k === 'quests') { $('#sidebar').classList.remove('open'); storyList(k === 'quests' ? 'quests' : undefined); }
    else if (k === 'photos') { $('#sidebar').classList.remove('open'); openGallery(); }
    else { $('#sidebar').classList.remove('open'); body.classList.toggle('layers-open'); }
  });
  map.on('click', () => { closeWelcome(); if (isMobile()) { $('#sidebar').classList.remove('open'); document.body.classList.remove('layers-open'); } });

  // ---------- search ----------
  const idx = Object.values(P).map(p => ({ id: p.id, n: (p.name + ' ' + (p.aka || '')).toLowerCase(), p }));
  let act = -1;
  $('#search').addEventListener('input', () => {
    const q = $('#search').value.trim().toLowerCase(); const ul = $('#search-results');
    if (q.length < 2) { ul.hidden = true; return; }
    const words = q.split(/\s+/);
    const res = idx.filter(x => words.every(w => x.n.includes(w))).sort((a, b) => (!!b.p.ahn - !!a.p.ahn) || a.n.localeCompare(b.n)).slice(0, 25);
    ul.innerHTML = res.length ? res.map(x => `<li data-id="${x.id}">${esc(x.p.name)}${x.p.aka ? ` <i>"${esc(x.p.aka)}"</i>` : ''} <span class="yrs">${esc(x.p.years || '')}</span></li>`).join('') : '<li>No match</li>';
    ul.hidden = false; act = -1;
  });
  $('#search').addEventListener('keydown', e => {
    const lis = [...$('#search-results').querySelectorAll('li[data-id]')]; if (!lis.length) return;
    if (e.key === 'ArrowDown') act = Math.min(act + 1, lis.length - 1); else if (e.key === 'ArrowUp') act = Math.max(act - 1, 0);
    else if (e.key === 'Enter') { (lis[act] || lis[0]).click(); return; } else return;
    e.preventDefault(); lis.forEach((l, i) => l.classList.toggle('active', i === act));
  });
  $('#search-results').addEventListener('click', e => {
    const li = e.target.closest('li[data-id]'); if (!li) return;
    $('#search-results').hidden = true; $('#search').value = ''; select(li.dataset.id);
  });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#search-results').hidden = true; });

  // ---------- hash routing ----------
  function setHash(h) { const f = side === 'W' ? '' : 'family=' + FAMCODE[side]; const all = [h, f].filter(Boolean).join('&'); history.replaceState(null, '', all ? '#' + all : location.pathname + location.search); }
  function fromHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const pair = (h.get('couple') || '').split(',');
    if (pair.length === 2 && P[pair[0]] && P[pair[1]]) selectCouple(pair[0], pair[1], { noHash: true });
    else if (h.get('person') && P[h.get('person')]) select(h.get('person'), { noHash: true });
    if (h.get('gallery')) openGallery();
    if (h.get('story') && S[h.get('story')]) openStory(h.get('story'));
  }

  // init
  FAMS.forEach(f => expandDepth(D.roots[f], 4));
  renderTree(); render();
  if (!/(person|couple)=/.test(location.hash)) { if (isMobile()) map.fitBounds(US, { animate: false }); else fitAll(); }
  fromHash();
  if (!location.hash) {
    let seen = null; try { seen = localStorage.getItem('welcomeSeen'); } catch (_) {}
    if (!seen) openWelcome();
  }
})();
