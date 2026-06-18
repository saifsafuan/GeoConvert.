/* =============================================================================
 *  GeoConvert — application logic
 * ========================================================================== */
(function () {
  'use strict';

  const WGS84 = 'EPSG:4326';
  const byCode = {};
  SYSTEMS.forEach(s => { byCode[s.code] = s; });

  // ---- DOM ----
  const el = id => document.getElementById(id);
  const fromSel = el('fromSystem'), toSel = el('toSystem');
  const inX = el('inX'), inY = el('inY'), inGrid = el('inGrid');
  const inLabelX = el('inLabelX'), inLabelY = el('inLabelY');
  const gridField = el('gridField'), inputFields = el('inputFields');
  const dmsFields = el('dmsFields');
  const latD = el('latD'), latM = el('latM'), latS = el('latS'), latH = el('latH');
  const lngD = el('lngD'), lngM = el('lngM'), lngS = el('lngS'), lngH = el('lngH');
  const dmsToggle = el('dmsToggle'), dmsToggleWrap = el('dmsToggleWrap');
  const inputTypeBadge = el('inputTypeBadge'), outputTypeBadge = el('outputTypeBadge');
  const outX = el('outX'), outY = el('outY'), outWgs = el('outWgs'), outDms = el('outDms');
  const outLabelX = el('outLabelX'), outLabelY = el('outLabelY');
  const statusEl = el('status');

  // -------------------------------------------------------------------------
  //  Populate selects (grouped)
  // -------------------------------------------------------------------------
  function buildOptions(select, selectedCode) {
    const groups = {};
    SYSTEMS.forEach(s => { (groups[s.group] = groups[s.group] || []).push(s); });
    select.innerHTML = '';
    Object.keys(groups).forEach(g => {
      const og = document.createElement('optgroup');
      og.label = g;
      groups[g].forEach(s => {
        const o = document.createElement('option');
        o.value = s.code;
        const showCode = /^EPSG:\d+$/.test(s.code); // hide internal disambiguators
        o.textContent = s.name + (showCode ? '  ·  ' + s.code : '');
        if (s.code === selectedCode) o.selected = true;
        og.appendChild(o);
      });
      select.appendChild(og);
    });
  }
  buildOptions(fromSel, WGS84);
  buildOptions(toSel, 'EPSG:27700');
  el('systemCount').textContent = SYSTEMS.length + ' coordinate systems';

  // -------------------------------------------------------------------------
  //  DMS helpers
  // -------------------------------------------------------------------------
  function toDMS(dec, isLat) {
    const hemi = dec < 0 ? (isLat ? 'S' : 'W') : (isLat ? 'N' : 'E');
    const a = Math.abs(dec);
    let d = Math.floor(a);
    let m = Math.floor((a - d) * 60);
    let s = ((a - d) * 60 - m) * 60;
    if (s >= 59.9995) { s = 0; m++; }
    if (m === 60) { m = 0; d++; }
    return d + '° ' + String(m).padStart(2, '0') + "' " + s.toFixed(3) + '" ' + hemi;
  }
  // Split a decimal degree into {d, m, s, hemi} for the structured fields
  function dmsParts(dec, isLat) {
    const hemi = dec < 0 ? (isLat ? 'S' : 'W') : (isLat ? 'N' : 'E');
    const a = Math.abs(dec);
    let d = Math.floor(a);
    let m = Math.floor((a - d) * 60);
    let s = ((a - d) * 60 - m) * 60;
    if (s >= 59.9995) { s = 0; m++; }
    if (m === 60) { m = 0; d++; }
    return { d: d, m: m, s: +s.toFixed(3), hemi: hemi };
  }
  // Assemble structured D/M/S fields into a decimal degree
  function dmsToDecimal(d, m, s, hemi) {
    d = Number(d) || 0; m = Number(m) || 0; s = Number(s) || 0;
    let dec = Math.abs(d) + m / 60 + s / 3600;
    if (hemi === 'S' || hemi === 'W' || d < 0) dec = -dec;
    return dec;
  }

  // Parse a DMS or decimal string into decimal degrees
  function parseFlexible(str) {
    if (str == null) return NaN;
    str = String(str).trim();
    if (str === '') return NaN;
    if (!/[0-9]/.test(str)) return NaN; // pure text (e.g. a label) is not a number
    const plain = Number(str);
    if (!isNaN(plain) && /^[+-]?[\d.]+$/.test(str)) return plain;
    const hemi = (str.match(/[NSEW]/i) || [''])[0].toUpperCase();
    const nums = str.replace(/[^\d.\-]+/g, ' ').trim().split(/\s+/).map(Number).filter(n => !isNaN(n));
    if (!nums.length) return NaN;
    let dec = Math.abs(nums[0]) + (nums[1] || 0) / 60 + (nums[2] || 0) / 3600;
    if (hemi === 'S' || hemi === 'W' || nums[0] < 0) dec = -dec;
    return dec;
  }

  // -------------------------------------------------------------------------
  //  UI sync for the chosen systems
  // -------------------------------------------------------------------------
  function syncInputUI() {
    const s = byCode[fromSel.value];
    inputTypeBadge.textContent = s.type;
    const isGrid = s.type === 'grid';
    const isGeo = s.type === 'geographic';
    const dms = isGeo && dmsToggle.checked;
    gridField.style.display = isGrid ? 'flex' : 'none';
    dmsFields.style.display = dms ? 'flex' : 'none';
    inputFields.style.display = (isGrid || dms) ? 'none' : 'grid';
    dmsToggleWrap.style.display = isGeo ? 'flex' : 'none';
    if (!isGrid) {
      inLabelY.textContent = s.axis.y;
      inLabelX.textContent = s.axis.x;
    }
  }
  function syncOutputUI() {
    const s = byCode[toSel.value];
    outputTypeBadge.textContent = s.type;
    if (s.type === 'grid') {
      outLabelY.textContent = 'Grid reference';
      outLabelX.textContent = '—';
    } else {
      outLabelY.textContent = s.axis.y;
      outLabelX.textContent = s.axis.x;
    }
  }

  // -------------------------------------------------------------------------
  //  Core conversion.  Returns { lat, lng, outA, outB } or throws.
  //  Internal pivot is always WGS84 lon/lat.
  // -------------------------------------------------------------------------
  function toWgs(sys, a, b) {
    // a = first field (Y / lat / northing), b = second field (X / lng / easting)
    if (sys.type === 'grid') {
      const pt = window.mgrs.toPoint(String(a).replace(/\s+/g, '').toUpperCase());
      return { lng: pt[0], lat: pt[1] };
    }
    if (sys.code === WGS84 || sys.proj4.indexOf('+proj=longlat') === 0 || sys.type === 'geographic') {
      // geographic: a=lat, b=lng — reproject through its datum to WGS84
      const r = proj4(sys.code, WGS84, [b, a]); // proj4 wants [lng, lat]
      return { lng: r[0], lat: r[1] };
    }
    // projected: a=northing(Y), b=easting(X) — proj4 wants [easting, northing]
    const r = proj4(sys.code, WGS84, [b, a]);
    return { lng: r[0], lat: r[1] };
  }
  function fromWgs(sys, lng, lat) {
    if (sys.type === 'grid') {
      const g = window.mgrs.forward([lng, lat], 5);
      // format 30UXC9904009328 -> spaced for readability
      return { grid: g.replace(/^(\d+[C-X])([A-Z]{2})(\d+)$/, (_, z, sq, n) => {
        const h = n.length / 2;
        return z + ' ' + sq + ' ' + n.slice(0, h) + ' ' + n.slice(h);
      }) };
    }
    if (sys.type === 'geographic') {
      const r = proj4(WGS84, sys.code, [lng, lat]); // [lng, lat]
      return { x: r[0], y: r[1] }; // x=lng, y=lat
    }
    const r = proj4(WGS84, sys.code, [lng, lat]); // [easting, northing]
    return { x: r[0], y: r[1] };
  }

  function fmt(n, type, isY) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    if (type === 'geographic') return n.toFixed(8);
    return n.toFixed(3);
  }

  // -------------------------------------------------------------------------
  function convert(opts) {
    opts = opts || {};
    const from = byCode[fromSel.value];
    const to = byCode[toSel.value];
    setStatus('');

    let wgs, srcText = '';
    try {
      if (from.type === 'grid') {
        if (!inGrid.value.trim()) { return; }
        srcText = inGrid.value.trim();
        wgs = toWgs(from, srcText);
      } else {
        let a, b;
        if (from.type === 'geographic' && dmsToggle.checked) {
          // structured degrees / minutes / seconds fields
          a = dmsToDecimal(latD.value, latM.value, latS.value, latH.value);
          b = dmsToDecimal(lngD.value, lngM.value, lngS.value, lngH.value);
          if ([latD, latM, latS, lngD, lngM, lngS].every(f => f.value.trim() === '')) {
            if (!opts.silent) setStatus('Enter the degrees / minutes / seconds values.', 'err');
            return;
          }
        } else {
          a = parseFlexible(inY.value); b = parseFlexible(inX.value);
        }
        if (isNaN(a) || isNaN(b)) {
          if (!opts.silent) setStatus('Enter valid numbers in both fields.', 'err');
          return;
        }
        srcText = fmt(a, from.type, true) + ', ' + fmt(b, from.type, false);
        wgs = toWgs(from, a, b);
      }
    } catch (e) {
      setStatus('Could not read the input: ' + e.message, 'err');
      return;
    }

    if (!wgs || isNaN(wgs.lat) || isNaN(wgs.lng) || Math.abs(wgs.lat) > 90.0001) {
      setStatus('Input is out of range for this coordinate system.', 'err');
      return;
    }

    // Output system
    let t1 = '', t2 = '';
    try {
      const res = fromWgs(to, wgs.lng, wgs.lat);
      if (to.type === 'grid') {
        t1 = res.grid; t2 = '';
        outY.textContent = res.grid;
        outX.textContent = '—';
      } else {
        t1 = fmt(res.y, to.type, true); t2 = fmt(res.x, to.type, false);
        outY.textContent = t1;
        outX.textContent = t2;
      }
    } catch (e) {
      outY.textContent = '—'; outX.textContent = '—';
      setStatus('Target projection failed: ' + e.message, 'err');
    }

    outWgs.textContent = wgs.lat.toFixed(8) + ', ' + wgs.lng.toFixed(8);
    outDms.textContent = toDMS(wgs.lat, true) + '   ' + toDMS(wgs.lng, false);

    // remember the latest single conversion (used for CSV export in single mode)
    lastSingle = {
      label: 'Point 1',
      fromCode: from.code, fromName: from.name,
      srcText: srcText, toCode: to.code, toName: to.name,
      t1: t1, t2: t2, lat: wgs.lat, lng: wgs.lng
    };
    if (!coords.length) exportCsvBtn.disabled = false;

    updateMap(wgs.lat, wgs.lng, opts.fromMap);
    if (!opts.silent) setStatus('Converted successfully.', 'ok');
  }
  let lastSingle = null;

  function setStatus(msg, kind) {
    statusEl.textContent = msg;
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  // -------------------------------------------------------------------------
  //  Map
  // -------------------------------------------------------------------------
  const map = L.map('map', { zoomControl: true, worldCopyJump: true })
    .setView([30, 10], 2);

  const bases = {
    streets: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap'
    }),
    satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Tiles © Esri'
    }),
    topo: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Tiles © Esri'
    })
  };
  bases.streets.addTo(map);
  let activeBase = bases.streets;
  const listLayer = L.layerGroup().addTo(map); // numbered markers for the list

  // Leaflet must recompute its pixel size whenever the container changes size
  // (window resize, preview-pane resize, or the initial layout settling in a
  // flex container) — otherwise it renders blank/gray tiles and looks broken.
  function refreshMapSize() { map.invalidateSize(false); }
  window.addEventListener('load', refreshMapSize);
  window.addEventListener('resize', refreshMapSize);
  setTimeout(refreshMapSize, 200);
  setTimeout(refreshMapSize, 800);
  if (window.ResizeObserver) {
    new ResizeObserver(refreshMapSize).observe(document.getElementById('map'));
  }

  let marker = null;

  function updateMap(lat, lng, fromMap) {
    const ll = [lat, lng];
    if (!marker) {
      marker = L.marker(ll, { draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        setFromLatLng(p.lat, p.lng);
      });
    } else {
      marker.setLatLng(ll);
    }
    marker.bindPopup('<b>WGS84</b><br>' + lat.toFixed(6) + ', ' + lng.toFixed(6)).openPopup();
    if (!fromMap) {
      map.setView(ll, Math.max(map.getZoom(), 12), { animate: true });
    }
    el('mapReadout').textContent = 'Point: ' + lat.toFixed(6) + ', ' + lng.toFixed(6) + ' (WGS84)';
  }

  // Fill BOTH the decimal and D/M/S fields so the two stay in sync
  function fillLatLng(lat, lng) {
    if (isNaN(lat) || isNaN(lng)) return;
    inY.value = lat.toFixed(8);
    inX.value = lng.toFixed(8);
    const la = dmsParts(lat, true), lo = dmsParts(lng, false);
    latD.value = la.d; latM.value = la.m; latS.value = la.s; latH.value = la.hemi;
    lngD.value = lo.d; lngM.value = lo.m; lngS.value = lo.s; lngH.value = lo.hemi;
  }
  // Read the current geographic input as decimal lat/lng (either entry mode)
  function currentGeoDecimal() {
    if (dmsToggle.checked) {
      return {
        lat: dmsToDecimal(latD.value, latM.value, latS.value, latH.value),
        lng: dmsToDecimal(lngD.value, lngM.value, lngS.value, lngH.value)
      };
    }
    return { lat: parseFlexible(inY.value), lng: parseFlexible(inX.value) };
  }

  // When the map is clicked/dragged, push WGS84 back into the input fields
  function setFromLatLng(lat, lng) {
    // Switch source to WGS84 so the round-trip is exact and intuitive
    fromSel.value = WGS84;
    syncInputUI();
    fillLatLng(lat, lng);
    convert({ fromMap: true, silent: true });
  }

  // Map-click pin mode: 'input' sets the single input, 'list' pins to the batch list
  let pinMode = 'input';
  // Apply a WGS84 point picked from the map / search. opts.center flies the map there.
  function applyMapPoint(lat, lng, opts) {
    opts = opts || {};
    if (pinMode === 'list') {
      pushPoint({ fromCode: WGS84, srcText: lat.toFixed(6) + ', ' + lng.toFixed(6), lat: lat, lng: lng });
      afterListChange();          // re-render list + results + numbered markers
      el('mapReadout').textContent = 'Pinned point ' + coords.length + ': ' + lat.toFixed(6) + ', ' + lng.toFixed(6);
      setStatus('Pinned point ' + coords.length + (opts.label ? ' (' + opts.label + ')' : '') + '.', 'ok');
      if (opts.center) map.setView([lat, lng], Math.max(map.getZoom(), 14), { animate: true });
    } else {
      setFromLatLng(lat, lng);    // fills input, converts, and (since not fromMap) re-centers
    }
  }
  function handleMapClick(e) { applyMapPoint(e.latlng.lat, e.latlng.lng); }
  map.on('click', handleMapClick);

  // Pin-mode switch
  document.querySelectorAll('.pin-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pin-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      pinMode = btn.dataset.pin;
      el('mapReadout').textContent = pinMode === 'list'
        ? 'Pin mode: each map click (or search result) adds a point to the coordinate list.'
        : 'Set-input mode: a map click (or search result) fills the input coordinate above.';
    });
  });

  // -------------------------------------------------------------------------
  //  Location search (Nominatim / OpenStreetMap geocoding)
  // -------------------------------------------------------------------------
  const searchInput = el('searchInput'), searchResults = el('searchResults'),
        searchBtn = el('searchBtn'), searchClear = el('searchClear');
  let searchActive = -1, lastResults = [];

  function showSearchMsg(text) {
    searchResults.innerHTML = '';
    const li = document.createElement('li'); li.className = 'msg'; li.textContent = text;
    searchResults.appendChild(li); searchResults.hidden = false;
  }
  function hideSearchResults() { searchResults.hidden = true; searchResults.innerHTML = ''; searchActive = -1; }

  function renderSearchResults(list) {
    lastResults = list; searchActive = -1;
    searchResults.innerHTML = '';
    if (!list.length) { showSearchMsg('No matching places found.'); return; }
    list.forEach((r, i) => {
      const li = document.createElement('li');
      const name = r.display_name || '';
      const main = name.split(',')[0];
      li.innerHTML = '<span class="res-pin">📍</span><span class="res-text"><b></b><span class="res-sub"></span></span>';
      li.querySelector('b').textContent = main;
      li.querySelector('.res-sub').textContent = name;
      li.addEventListener('click', () => chooseResult(i));
      searchResults.appendChild(li);
    });
    searchResults.hidden = false;
  }

  function chooseResult(i) {
    const r = lastResults[i]; if (!r) return;
    const lat = parseFloat(r.lat), lng = parseFloat(r.lon);
    searchInput.value = (r.display_name || '').split(',')[0];
    hideSearchResults();
    applyMapPoint(lat, lng, { center: true, label: searchInput.value });
  }

  function runSearch() {
    const q = searchInput.value.trim();
    if (!q) { hideSearchResults(); return; }
    showSearchMsg('Searching…');
    searchBtn.disabled = true;
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=0&q=' + encodeURIComponent(q);
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(res => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(list => renderSearchResults(Array.isArray(list) ? list : []))
      .catch(() => showSearchMsg('Search is unavailable right now — check your connection.'))
      .finally(() => { searchBtn.disabled = false; });
  }

  searchBtn.addEventListener('click', runSearch);
  searchInput.addEventListener('input', () => { searchClear.hidden = !searchInput.value; });
  searchClear.addEventListener('click', () => { searchInput.value = ''; searchClear.hidden = true; hideSearchResults(); searchInput.focus(); });
  searchInput.addEventListener('keydown', e => {
    const items = searchResults.querySelectorAll('li:not(.msg)');
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchActive >= 0 && lastResults[searchActive]) chooseResult(searchActive);
      else runSearch();
    } else if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault(); searchActive = Math.min(searchActive + 1, items.length - 1);
      items.forEach((it, k) => it.classList.toggle('active', k === searchActive));
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault(); searchActive = Math.max(searchActive - 1, 0);
      items.forEach((it, k) => it.classList.toggle('active', k === searchActive));
    } else if (e.key === 'Escape') { hideSearchResults(); }
  });
  // close the dropdown when clicking outside the search box
  document.addEventListener('click', e => { if (!e.target.closest('.map-search')) hideSearchResults(); });

  // Basemap switcher
  document.querySelectorAll('.base-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.base-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      map.removeLayer(activeBase);
      activeBase = bases[btn.dataset.base];
      activeBase.addTo(map);
    });
  });

  // -------------------------------------------------------------------------
  //  Events
  // -------------------------------------------------------------------------
  el('convertBtn').addEventListener('click', () => { if (coords.length) renderResults(); else convert(); });
  fromSel.addEventListener('change', () => { syncInputUI(); if (!coords.length) convert({ silent: true }); });
  toSel.addEventListener('change', () => { syncOutputUI(); if (coords.length) renderResults(); else convert({ silent: true }); });
  dmsToggle.addEventListener('change', () => {
    // carry the current value across to the newly shown fields
    const c = currentGeoDecimal();
    fillLatLng(c.lat, c.lng);
    syncInputUI();
    convert({ silent: true });
  });
  [inX, inY, inGrid, latD, latM, latS, lngD, lngM, lngS].forEach(inp => {
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') convert(); });
  });

  el('swapBtn').addEventListener('click', () => {
    const f = fromSel.value, t = toSel.value;
    fromSel.value = t; toSel.value = f;
    syncInputUI(); syncOutputUI();
    // seed input from current output (via WGS84 round trip)
    convert({ silent: true });
  });

  // Quick-location chips
  document.querySelectorAll('.chip[data-lat]').forEach(c => {
    c.addEventListener('click', () => {
      fromSel.value = WGS84; syncInputUI();
      fillLatLng(parseFloat(c.dataset.lat), parseFloat(c.dataset.lng));
      convert();
    });
  });

  // Use my current location (browser Geolocation API)
  const locateBtn = el('locateBtn');
  let accuracyCircle = null;
  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      setStatus('Geolocation is not supported by this browser.', 'err');
      return;
    }
    const label = locateBtn.querySelector('svg').outerHTML;
    locateBtn.disabled = true;
    locateBtn.innerHTML = label + ' Locating…';
    setStatus('Requesting your location…', '');
    navigator.geolocation.getCurrentPosition(
      pos => {
        locateBtn.disabled = false;
        locateBtn.innerHTML = label + ' Use my location';
        const lat = pos.coords.latitude, lng = pos.coords.longitude, acc = pos.coords.accuracy;
        fromSel.value = WGS84; syncInputUI();
        fillLatLng(lat, lng);
        convert();
        if (accuracyCircle) map.removeLayer(accuracyCircle);
        accuracyCircle = L.circle([lat, lng], {
          radius: acc, color: '#1f6feb', weight: 1, fillColor: '#1f6feb', fillOpacity: 0.12
        }).addTo(map);
        setStatus('Located you (±' + Math.round(acc) + ' m). Coordinate set as WGS84 input.', 'ok');
      },
      err => {
        locateBtn.disabled = false;
        locateBtn.innerHTML = label + ' Use my location';
        let msg = 'Could not get your location.';
        if (err.code === 1) msg = 'Location permission denied — enable it in your browser to use this.';
        else if (err.code === 2) msg = 'Your location is unavailable right now.';
        else if (err.code === 3) msg = 'The location request timed out — try again.';
        setStatus(msg, 'err');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });

  // Copy buttons
  document.querySelectorAll('.copy').forEach(btn => {
    btn.addEventListener('click', () => {
      const txt = el(btn.dataset.copy).textContent;
      if (!txt || txt === '—') return;
      navigator.clipboard.writeText(txt).then(() => {
        btn.classList.add('copied'); btn.textContent = '✓';
        setTimeout(() => { btn.classList.remove('copied'); btn.textContent = '⧉'; }, 1200);
      });
    });
  });

  // -------------------------------------------------------------------------
  //  Multiple coordinates  +  CSV import / export
  // -------------------------------------------------------------------------
  const coords = [];                 // each: { label, fromCode, srcText, lat, lng }
  const coordList = el('coordList'), coordItems = el('coordItems'), listCount = el('listCount');
  const resultsWrap = el('resultsWrap'), resultsBody = el('resultsBody'), resColHead = el('resColHead');
  const resultBox = el('resultBox'), resultSecondary = el('resultSecondary');
  const exportCsvBtn = el('exportCsvBtn');

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function coordPair(a, b) { return (b === '' || b == null) ? a : a + ', ' + b; }
  function numIcon(n) {
    return L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 24],
      html: '<div class="num-marker"><span>' + n + '</span></div>' });
  }

  // Read whatever is currently in the input widget as a WGS84 point.
  function readInputPoint() {
    const from = byCode[fromSel.value];
    try {
      if (from.type === 'grid') {
        const g = inGrid.value.trim();
        if (!g) return null;
        const w = toWgs(from, g);
        if (!w || isNaN(w.lat)) return null;
        return { fromCode: from.code, srcText: g, lat: w.lat, lng: w.lng };
      }
      let a, b;
      if (from.type === 'geographic' && dmsToggle.checked) {
        a = dmsToDecimal(latD.value, latM.value, latS.value, latH.value);
        b = dmsToDecimal(lngD.value, lngM.value, lngS.value, lngH.value);
      } else {
        a = parseFlexible(inY.value); b = parseFlexible(inX.value);
      }
      if (isNaN(a) || isNaN(b)) return null;
      const w = toWgs(from, a, b);
      if (!w || isNaN(w.lat) || isNaN(w.lng) || Math.abs(w.lat) > 90.0001) return null;
      return { fromCode: from.code, srcText: fmt(a, from.type, true) + ', ' + fmt(b, from.type, false), lat: w.lat, lng: w.lng };
    } catch (e) { return null; }
  }

  function pushPoint(p, label) {
    coords.push({ label: label || ('Point ' + (coords.length + 1)),
      fromCode: p.fromCode, srcText: p.srcText, lat: p.lat, lng: p.lng });
  }

  // ----- render the input list -----
  function renderList() {
    coordItems.innerHTML = '';
    coords.forEach((c, i) => {
      const li = document.createElement('li');
      const sysName = (byCode[c.fromCode] || {}).name || c.fromCode;
      li.innerHTML = '<span class="li-idx">' + (i + 1) + '</span>' +
        '<span class="li-main"><span class="li-label"></span>' +
        '<span class="li-sub">' + escapeHtml(c.srcText) + '  ·  ' + escapeHtml(sysName) + '</span></span>' +
        '<button class="li-del" title="Remove">✕</button>';
      li.querySelector('.li-label').textContent = c.label;
      li.querySelector('.li-del').addEventListener('click', () => { coords.splice(i, 1); afterListChange(); });
      coordItems.appendChild(li);
    });
    listCount.textContent = coords.length;
    coordList.hidden = coords.length === 0;
  }

  // ----- render the output (table for many, single box for one/none) -----
  function renderResults() {
    const to = byCode[toSel.value];
    if (!coords.length) {                 // single mode
      resultsWrap.hidden = true;
      resultsBody.innerHTML = '';
      resultBox.style.display = '';
      resultSecondary.style.display = '';
      listLayer.clearLayers();
      exportCsvBtn.disabled = !lastSingle;
      convert({ silent: true });
      return;
    }
    // multi mode
    resultBox.style.display = 'none';
    resultSecondary.style.display = 'none';
    resultsWrap.hidden = false;
    if (marker) { map.removeLayer(marker); marker = null; }
    resColHead.textContent = 'Target — ' + to.code;
    resultsBody.innerHTML = '';
    listLayer.clearLayers();
    coords.forEach((c, i) => {
      let t1 = '', t2 = '';
      try {
        const res = fromWgs(to, c.lng, c.lat);
        if (to.type === 'grid') { t1 = res.grid; }
        else { t1 = fmt(res.y, to.type, true); t2 = fmt(res.x, to.type, false); }
      } catch (e) { t1 = '—'; }
      c._t1 = t1; c._t2 = t2;            // cached for export
      const tr = document.createElement('tr');
      tr.innerHTML = '<td class="r-idx">' + (i + 1) + '</td>' +
        '<td></td>' +
        '<td class="r-coord">' + escapeHtml(coordPair(t1, t2)) + '</td>' +
        '<td class="r-coord">' + c.lat.toFixed(6) + ', ' + c.lng.toFixed(6) + '</td>' +
        '<td><button class="r-act" title="Zoom to">◎</button></td>';
      tr.children[1].textContent = c.label;
      tr.querySelector('.r-act').addEventListener('click', () => map.setView([c.lat, c.lng], Math.max(map.getZoom(), 13)));
      resultsBody.appendChild(tr);

      L.marker([c.lat, c.lng], { icon: numIcon(i + 1) }).addTo(listLayer)
        .bindPopup('<b>' + (i + 1) + '. ' + escapeHtml(c.label) + '</b><br>' +
          escapeHtml(to.name) + '<br>' + escapeHtml(coordPair(t1, t2)) +
          '<br><small>' + c.lat.toFixed(6) + ', ' + c.lng.toFixed(6) + '</small>');
    });
    exportCsvBtn.disabled = false;
  }

  function fitToList() {
    if (!coords.length) return;
    if (coords.length === 1) { map.setView([coords[0].lat, coords[0].lng], Math.max(map.getZoom(), 12)); return; }
    map.fitBounds(L.latLngBounds(coords.map(c => [c.lat, c.lng])).pad(0.2));
  }

  function afterListChange(fit) {
    renderList();
    renderResults();
    if (fit) fitToList();
  }

  // ----- Add current input to the list -----
  el('addToListBtn').addEventListener('click', () => {
    const p = readInputPoint();
    if (!p) { setStatus('Enter a valid coordinate above before adding it.', 'err'); return; }
    pushPoint(p);
    afterListChange(true);
    setStatus('Added to list — ' + coords.length + ' coordinate' + (coords.length === 1 ? '' : 's') + '.', 'ok');
  });

  el('clearListBtn').addEventListener('click', () => { coords.length = 0; afterListChange(); convert({ silent: true }); });

  // ----- CSV import -----
  function parseCsvRows(text) {
    const rows = []; let row = [], cur = '', inq = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inq) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inq = false; }
        else cur += ch;
      } else if (ch === '"') { inq = true; }
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (ch !== '\r') { cur += ch; }
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  function importCsvText(text) {
    const rows = parseCsvRows(text);
    if (!rows.length) { setStatus('That CSV looks empty.', 'err'); return; }
    let added = 0, failed = 0;

    // Detect a header row with latitude / longitude columns
    const head = rows[0].map(h => h.trim().toLowerCase());
    const find = names => head.findIndex(h => names.includes(h));
    const latI = find(['lat', 'latitude', 'wgs84_latitude', 'y']);
    const lngI = find(['lng', 'lon', 'long', 'longitude', 'wgs84_longitude', 'x']);
    const lblI = find(['label', 'name', 'id', 'point']);
    const hasHeader = latI !== -1 && lngI !== -1;
    const from = byCode[fromSel.value];

    const dataRows = hasHeader ? rows.slice(1) : rows;
    dataRows.forEach(r => {
      try {
        if (hasHeader) {
          const lat = parseFlexible(r[latI]), lng = parseFlexible(r[lngI]);
          if (isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90.0001) throw 0;
          pushPoint({ fromCode: WGS84, srcText: lat.toFixed(6) + ', ' + lng.toFixed(6), lat: lat, lng: lng },
            lblI !== -1 ? (r[lblI] || '').trim() : '');
        } else {
          const parts = r.map(s => s.trim()).filter(s => s !== '');
          let label = '', a, b;
          if (parts.length >= 3 && isNaN(parseFlexible(parts[0]))) { label = parts[0]; a = parseFlexible(parts[1]); b = parseFlexible(parts[2]); }
          else if (parts.length >= 2) { a = parseFlexible(parts[0]); b = parseFlexible(parts[1]); }
          else throw 0;
          if (isNaN(a) || isNaN(b)) throw 0;
          const w = toWgs(from, a, b);
          if (!w || isNaN(w.lat) || Math.abs(w.lat) > 90.0001) throw 0;
          pushPoint({ fromCode: from.code, srcText: fmt(a, from.type, true) + ', ' + fmt(b, from.type, false), lat: w.lat, lng: w.lng }, label);
        }
        added++;
      } catch (e) { failed++; }
    });
    afterListChange(true);
    setStatus('Imported ' + added + ' coordinate' + (added === 1 ? '' : 's') +
      (failed ? ' · ' + failed + ' row(s) skipped' : '') +
      (hasHeader ? ' (lat/long columns)' : ' (read in ' + from.code + ')') + '.', failed ? 'err' : 'ok');
  }

  el('importCsvBtn').addEventListener('click', () => el('csvFileInput').click());
  el('csvFileInput').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => importCsvText(String(ev.target.result));
    reader.onerror = () => setStatus('Could not read that file.', 'err');
    reader.readAsText(file);
    e.target.value = ''; // allow re-importing the same file
  });

  // ----- CSV export -----
  function csvCell(v) {
    v = String(v == null ? '' : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function buildRows() {
    const to = byCode[toSel.value];
    if (coords.length) {
      return coords.map(c => {
        let t1 = c._t1, t2 = c._t2;
        if (t1 == null) { try { const r = fromWgs(to, c.lng, c.lat); if (to.type === 'grid') { t1 = r.grid; t2 = ''; } else { t1 = fmt(r.y, to.type, true); t2 = fmt(r.x, to.type, false); } } catch (e) { t1 = ''; t2 = ''; } }
        const fromName = (byCode[c.fromCode] || {}).name || c.fromCode;
        return [c.label, fromName, c.srcText, to.name, coordPair(t1, t2), c.lat.toFixed(8), c.lng.toFixed(8)];
      });
    }
    if (lastSingle) {
      return [[lastSingle.label, lastSingle.fromName, lastSingle.srcText, lastSingle.toName,
        coordPair(lastSingle.t1, lastSingle.t2), lastSingle.lat.toFixed(8), lastSingle.lng.toFixed(8)]];
    }
    return [];
  }
  exportCsvBtn.addEventListener('click', () => {
    const rows = buildRows();
    if (!rows.length) { setStatus('Nothing to export yet — convert or add a coordinate first.', 'err'); return; }
    const header = ['Label', 'Source_System', 'Source_Coordinates', 'Target_System', 'Target_Coordinates', 'Latitude', 'Longitude'];
    const csv = header.join(',') + '\r\n' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    const bom = String.fromCharCode(0xFEFF); // Excel UTF-8 mark
    const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'geoconvert_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    setStatus('Exported ' + rows.length + ' coordinate' + (rows.length === 1 ? '' : 's') + ' to CSV.', 'ok');
  });

  // -------------------------------------------------------------------------
  //  Init
  // -------------------------------------------------------------------------
  syncInputUI();
  syncOutputUI();
  fillLatLng(51.477928, -0.001545);
  convert({ silent: true });
  setStatus('Ready. Convert one coordinate, or add several / import a CSV for batch conversion.', '');
})();
