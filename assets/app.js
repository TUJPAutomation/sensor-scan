// Sensor scan page: /S-0230 shows one sensor and lets TUJP staff place it.
const CONFIG = window.SENSOR_CONFIG;
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { id: null, token: null, data: null, pos: null, gisReady: false, form: null, saving: false };
const REGISTER_PAGE = /^\/register\/?$/.test(location.pathname);
const NOT_LISTED = 'none';
const NEAR_COUNT = 5;

function sensorId(raw) {
  const m = String(raw || '').trim().toUpperCase().match(/^S-?(\d{1,4})$/);
  return m ? 'S-' + m[1].padStart(4, '0') : null;
}

// ---------- Google sign-in (checked by the backend) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }
};
function tokenValid(t) {
  try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 > Date.now() + 60000; }
  catch (e) { return false; }
}
function initGis() {
  if (!window.google || !google.accounts) return;
  if (!state.gisReady) {
    google.accounts.id.initialize({
      client_id: CONFIG.CLIENT_ID, auto_select: true, cancel_on_tap_outside: false,
      callback: r => {
        store.set('tujp_signed_out', null); store.set('tujp_token', r.credential);
        state.token = r.credential;
        // A half-filled form stays as it is; signing in again only renews the token.
        if (state.form) { notice('Signed in again. You can save now.'); renderFooter(state.data.user); } else load();
      }
    });
    state.gisReady = true;
    if (!state.token && store.get('tujp_staff') && !store.get('tujp_signed_out')) google.accounts.id.prompt();
  }
  if ($('gsi')) google.accounts.id.renderButton($('gsi'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill' });
}
function signOut() {
  store.set('tujp_token', null); store.set('tujp_signed_out', '1'); state.token = null;
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  load();
}
function renderFooter(email) {
  if (email) store.set('tujp_staff', '1');
  $('foot').innerHTML = email
    ? `<span class="muted">Signed in as ${esc(email)}</span> · <a href="#" id="signOut">Sign out</a>`
    : `<p class="muted">TUJP staff</p><div id="gsi" style="display:inline-block"></div>`;
  if (email) $('signOut').onclick = e => { e.preventDefault(); signOut(); };
  initGis();
}

// ---------- Backend ----------
async function api(action, body) {
  const res = await fetch(CONFIG.API_URL, { method: 'POST',
    body: JSON.stringify(Object.assign({ action, id: state.id, token: state.token }, body || {})) });
  if (!res.ok) throw new Error('Network error ' + res.status);
  return res.json();
}
const FIELD_TEXT = { project: 'Pick a project.', product: 'Pick the product again.', product_type: 'Pick a product type.', plant_layer: 'Pick a plant layer.',
  location_note: 'The product is not in the list, so describe where the sensor is.',
  depth: 'Enter the depth in cm.', dev_eui: 'The Dev EUI needs 16 characters: 0-9 and A-F.' };
function errorText(r) {
  if (r.error === 'invalid_field') return FIELD_TEXT[r.field] || 'Check the form.';
  const where = r.where ? ' at ' + r.where : '';
  return { already_placed: 'This sensor is already placed' + where + '. Nothing was saved.',
    assigned_elsewhere: 'This sensor is already assigned to ' + (r.where || 'another project') + '. Nothing was saved.',
    not_found: 'This number is not in the TUJP Database. Add the sensor there first.',
    dev_eui_in_use: 'This Dev EUI already belongs to another sensor. Check the sticker.'
  }[r.error] || 'Something went wrong: ' + (r.detail || r.error);
}
function notice(text, kind) {
  $('notice').innerHTML = text ? `<div class="msg ${kind || ''}">${esc(text)}</div>` : '';
  if (text) window.scrollTo(0, 0);
}

// ---------- Page ----------
async function load(text) {
  if (REGISTER_PAGE) { registerPage(text); return; }
  state.form = null; state.data = null;
  notice(text);
  $('title').textContent = state.id || 'Sensor';
  document.title = (state.id || 'Sensor') + ' | The Urban Jungle Project';
  if (!state.id) { startPage(); return; }
  $('app').innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api('get'); }
  catch (e) {
    $('app').innerHTML = `<div class="card"><h2>No connection</h2><p>Could not reach the database. Check your signal and try again.</p>
      <button class="full" id="retry">Try again</button></div>`;
    $('retry').onclick = () => load(); return;
  }
  if (state.token && !d.staff && d.ok) { store.set('tujp_token', null); state.token = null; notice('Sign in again with your TUJP Google account.', 'warn'); }
  state.data = d;
  renderFooter(d.staff ? d.user : null);
  if (!d.ok) { $('app').innerHTML = `<div class="card"><h2>Not available</h2><p>${esc(errorText(d))}</p></div>`; return; }
  if (!d.staff) { publicPage(); return; }
  if (d.placeable) placePage(); else detailsPage();
}

function startPage() {
  renderFooter(null);
  $('app').innerHTML = `<div class="card"><h2>Scan the sticker</h2>
    <p>Point your phone camera at the QR code on the sensor. Can't scan it? Type the number.</p>
    <form id="go"><label for="num">Sensor number</label>
    <input id="num" placeholder="S-0230" autocomplete="off" autocapitalize="characters" required>
    <button class="full">Open sensor</button></form></div>
    <div class="card"><h2>New sensor?</h2><p>Sign it up to TTN or KPN and give it a number.</p><a class="btn" href="/register">Register a sensor</a></div>`;
  $('go').onsubmit = e => {
    e.preventDefault();
    const id = sensorId($('num').value) || sensorId('S-' + $('num').value.trim());
    if (id) location.href = '/' + id; else notice('Type the number like S-0230.', 'error');
  };
}

function publicPage() {
  $('app').innerHTML = `<div class="card"><h2>Please leave this sensor in place</h2>
    <p>This sensor belongs to The Urban Jungle Project. It measures the soil, so the plants get the right amount of water.</p></div>`;
}

function rows(list) {
  return '<dl>' + list.filter(r => r[1]).map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('') + '</dl>';
}

function detailsPage() {
  const s = state.data.sensor;
  const known = s.project_name || s.project_id, old = /old|broken|lost/i.test(s.status);
  $('app').innerHTML = `${locationCard(!known ? 'No location known' : old ? 'Last known place' : 'Already assigned')}
    <div class="card"><h2>Moving or replacing it?</h2>
    <p>You can't place this sensor again here. Change it in the TUJP Database for now.</p></div>`;
}

// Where the database says the sensor is, for every sensor that belongs somewhere.
function locationCard(title) {
  const s = state.data.sensor, known = s.project_name || s.project_id;
  const gps = typeof s.lat === 'number' && typeof s.lon === 'number';
  return `<div class="card"><div class="row"><h2>${esc(title)}</h2><span class="pill">${esc(s.status || 'No status')}</span></div>
    ${known ? '' : '<p>The database has no project for this sensor. Find out where it is before you use it.</p>'}
    ${rows([['Project', known], ['Product', s.product_label], ['Exact spot', s.location_note], ['Depth', s.depth],
      ['Plant layer', s.plant_layer], ['Since', s.valid_from], ['BlockBax name', s.blockbax_name], ['Dev EUI', s.dev_eui.toUpperCase()]])}
    ${gps ? `<p><a href="https://www.google.com/maps?q=${s.lat},${s.lon}" target="_blank" rel="noopener">Open on the map</a></p>` : ''}</div>`;
}

// ---------- Placing ----------
function km(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const kmText = d => d < 1 ? Math.max(10, Math.round(d * 100) * 10) + ' m away' : (d < 10 ? d.toFixed(1) : Math.round(d)) + ' km away';
function distance(p) { return state.pos && p.lat !== null && p.lon !== null ? km(state.pos, p) : null; }

function choice(group, value, title, sub, checked) {
  return `<label class="choice"><input type="radio" name="${group}" value="${esc(value)}"${checked ? ' checked' : ''}>
    <span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
}

function placePage() {
  const d = state.data, s = d.sensor;
  const planned = d.assigned && d.projects.some(p => p.id === d.assigned);
  state.form = { project: planned ? s.project_id : null, product: planned ? s.product_id || null : null, photo: null };
  $('app').innerHTML = `
  ${locationCard(planned ? 'Already assigned' : 'Not assigned yet')}
  <div class="card"><div class="row"><h2>${planned ? 'Installing it there now?' : 'Place this sensor'}</h2></div>
    ${planned ? '<p>You can only place it at the project it is assigned to. Going somewhere else? Change the project in the TUJP Database first.</p>' : ''}
    ${s.dev_eui ? `<p>Check the label on the sensor. Its Dev EUI should be<br><code>${esc(s.dev_eui.toUpperCase())}</code></p>`
      : `<p>The database has no Dev EUI for this sensor. Copy it from the label, otherwise its readings can't be linked.</p>
         <label for="eui">Dev EUI (16 characters)</label><input id="eui" autocomplete="off" autocapitalize="characters" spellcheck="false">`}
  </div>
  <form id="place" novalidate>
  <div class="card"><h2>Project</h2><p class="muted" id="gpsText">Finding your location…</p>
    <div${planned ? ' hidden' : ''}><label for="search">Search all projects</label><input id="search" type="search" autocomplete="off" placeholder="City or project name"></div>
    <div class="choices" id="projects"></div></div>
  <div class="card" id="productCard" hidden><h2>Product</h2><div class="choices" id="products"></div>
    <div id="typeBox" hidden><label for="type">Product type</label><select id="type"><option value="">Choose…</option>
      ${(d.product_types || []).map(t => `<option value="${esc(t)}">${esc(t === 'Other / check' ? 'Other / not sure' : t)}</option>`).join('')}</select></div></div>
  <div class="card"><h2>Position</h2>
    <div class="cols"><div><label for="depth">Depth (cm)</label>
      <input id="depth" type="number" inputmode="numeric" min="1" max="200" value="${CONFIG.DEFAULT_DEPTH_CM}"></div>
    <div><label for="layer">Plant layer</label><select id="layer"><option value="">Choose…</option>
      ${d.plant_layers.map(l => `<option>${esc(l)}</option>`).join('')}</select></div></div>
    <label for="spot">Exact spot</label><input id="spot" maxlength="500" placeholder="e.g. behind the plaque, north corner">
    <label for="photo">Photo</label><input id="photo" type="file" accept="image/*" capture="environment"><img id="preview" alt="" hidden>
    <label class="check"><input id="useGps" type="checkbox" disabled><span id="useGpsText">Save my location as the sensor's location</span></label>
  </div>
  <button class="full" type="submit" id="save">Place sensor</button>
  </form>`;
  $('search').oninput = drawProjects;
  $('projects').onchange = e => { state.form.project = e.target.value; state.form.product = null; drawProducts(); drawGps(true); };
  $('products').onchange = e => { state.form.product = e.target.value; drawType(); };
  $('photo').onchange = () => {
    const file = $('photo').files[0]; $('preview').hidden = !file;
    if (file) $('preview').src = URL.createObjectURL(file);
  };
  $('place').onsubmit = e => { e.preventDefault(); save(); };
  drawProjects(); drawProducts(); locate();
}

function drawProjects() {
  const q = $('search').value.trim().toLowerCase(), all = state.data.projects;
  const withD = all.map(p => ({ p, d: distance(p) }));
  let list;
  if (q) list = withD.filter(x => (x.p.name + ' ' + x.p.id).toLowerCase().includes(q)).slice(0, 12);
  else list = withD.filter(x => x.d !== null).sort((a, b) => a.d - b.d).slice(0, NEAR_COUNT);
  const chosen = withD.find(x => x.p.id === state.form.project);
  if (chosen && !list.includes(chosen)) list.unshift(chosen);
  $('projects').innerHTML = list.map(x => choice('project', x.p.id, x.p.name || x.p.id,
    x.p.id + (x.d !== null ? ' · ' + kmText(x.d) : ''), x.p.id === state.form.project)).join('') ||
    (q ? '<p class="muted">No project found.</p>' : '');
}

function drawProducts() {
  const pid = state.form.project;
  $('productCard').hidden = !pid;
  if (!pid) return;
  const list = state.data.products.filter(p => p.project_id === pid);
  if (!list.length) state.form.product = NOT_LISTED;
  $('products').innerHTML = list.map(p => choice('product', p.id, p.label || p.id,
    [p.type, p.n_sensors ? p.n_sensors + (p.n_sensors === 1 ? ' sensor linked' : ' sensors linked') : 'no sensor yet'].filter(Boolean).join(' · '),
    p.id === state.form.product)).join('') +
    choice('product', NOT_LISTED, list.length ? 'Not in this list' : 'No products in the database yet',
      'Pick the type and describe the exact spot below', state.form.product === NOT_LISTED);
  drawType();
}

// Only asked when the product is not in the database.
function drawType() { $('typeBox').hidden = state.form.product !== NOT_LISTED || !(state.data.product_types || []).length; }

function locate() {
  const done = p => {
    if (!state.form) return;
    state.pos = p; drawProjects(); drawGps(true);
    if (state.data.assigned) $('gpsText').textContent = p ? `Your location is accurate to about ${Math.round(p.acc)} m.` : 'No location available.';
    else $('gpsText').textContent = p ? `Nearest first. Your location is accurate to about ${Math.round(p.acc)} m.`
      : 'No location available. Search for the project instead.';
  };
  if (!navigator.geolocation) return done(null);
  navigator.geolocation.getCurrentPosition(
    p => done({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
    () => done(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
}

// Location is ticked by default, except far from the project (entering it later from the office).
function drawGps(reset) {
  const box = $('useGps'), p = state.data.projects.find(x => x.id === state.form.project);
  box.disabled = !state.pos;
  const d = p ? distance(p) : null, far = d !== null && d > CONFIG.FAR_FROM_PROJECT_KM;
  if (reset) box.checked = !!state.pos && !far;
  $('useGpsText').textContent = !state.pos ? 'No location to save'
    : far ? `You seem to be ${kmText(d)} from this project. Tick only if you are standing at the sensor.`
    : "Save my location as the sensor's location";
}

function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, CONFIG.PHOTO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', CONFIG.PHOTO_QUALITY).split(',')[1]);
    };
    img.onerror = () => reject(new Error('Could not read the photo. Take it again.'));
    img.src = URL.createObjectURL(file);
  });
}

async function save() {
  if (state.saving) return;
  const f = state.form, spot = $('spot').value.trim(), depth = Number($('depth').value);
  const fail = t => notice(t, 'error');
  if (!f.project) return fail('Pick a project.');
  if (!f.product) return fail('Pick a product, or "Not in this list".');
  if (!$('typeBox').hidden && !$('type').value) return fail(FIELD_TEXT.product_type);
  if (!(depth > 0 && depth <= 200)) return fail(FIELD_TEXT.depth);
  if (!$('layer').value) return fail(FIELD_TEXT.plant_layer);
  if (f.product === NOT_LISTED && !spot) return fail(FIELD_TEXT.location_note);
  if (!tokenValid(state.token)) {
    renderFooter(null);
    $('foot').scrollIntoView();
    $('notice').innerHTML = '<div class="msg warn">Your sign-in expired. Sign in at the bottom; what you filled in stays.</div>';
    return;
  }
  const fields = { project_id: f.project, product_id: f.product === NOT_LISTED ? '' : f.product, depth_cm: depth,
    plant_layer: $('layer').value, location_note: spot };
  if (f.product === NOT_LISTED) fields.product_type = $('type').value;
  if ($('eui') && $('eui').value.trim()) fields.dev_eui = $('eui').value.trim();
  if ($('useGps').checked && state.pos) Object.assign(fields,
    { latitude: +state.pos.lat.toFixed(6), longitude: +state.pos.lon.toFixed(6), accuracy: state.pos.acc });
  const btn = $('save');
  state.saving = true; btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const file = $('photo').files[0];
    const r = await api('place', { fields, photo: file ? await resizePhoto(file) : '' });
    if (r.ok) { await load('Saved. ' + state.id + ' is now in the TUJP Database.'); return; }
    if (r.error === 'not_signed_in') { state.token = null; renderFooter(null); fail('Your sign-in expired. Sign in at the bottom; what you filled in stays.'); }
    else fail(errorText(r));
  } catch (e) {
    fail(e instanceof TypeError || /^Network/.test(e.message)
      ? 'No answer from the database. Check your signal and tap Place sensor again. Saving twice is not possible.' : e.message);
  } finally {
    state.saving = false;
    if ($('save')) { $('save').disabled = false; $('save').textContent = 'Place sensor'; }
  }
}

state.id = sensorId(decodeURIComponent(location.pathname.slice(1)).replace(/\/$/, ''));
{ const t = store.get('tujp_token'); state.token = t && tokenValid(t) ? t : null; }
load();
