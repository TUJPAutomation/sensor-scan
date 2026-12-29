// Register page (/register): scan the SenseCAP label, choose the network, get the S-number.
// Uses the sign-in, api() and notice() helpers from app.js.
const NETWORK_TEXT = { TTN: 'TTN (The Things)', KPN: 'KPN' };
const REGISTER_ERRORS = {
  network_not_ready: () => 'This network is not connected to this page yet. Pick another one.',
  already_registered: r => 'This sensor is already in the TUJP Database as ' + r.id + '.',
  keys_needed: () => 'Fill in the device code from the label, or the AppEUI and AppKey below.',
  keys_not_found: () => 'Seeed does not know this Dev EUI and device code together. Check both, or fill in the keys by hand.',
  on_network_already: () => 'This sensor is already on TTN under another name. Remove it there first, then try again.',
  started_on_other_network: r => 'Registration of this sensor already started on ' + r.network + '. Finish it there, so it does not end up on two networks.',
  network_refused: r => 'The network refused the sensor (' + r.detail + '). You can safely try again.'
};
const REGISTER_FIELDS = { network: 'Pick a network.', model: 'Pick a sensor type.', device_code: 'The device code needs 16 characters: 0-9 and A-F.',
  app_eui: 'The AppEUI needs 16 characters: 0-9 and A-F.', app_key: 'The AppKey needs 32 characters: 0-9 and A-F.' };
function registerError(r) {
  if (r.error === 'invalid_field' && REGISTER_FIELDS[r.field]) return REGISTER_FIELDS[r.field];
  return REGISTER_ERRORS[r.error] ? REGISTER_ERRORS[r.error](r) : errorText(r);
}

// Label text -> Dev EUI and device code. SenseCAP Dev EUIs start with 2CF7F1.
function readLabel(text) {
  const t = String(text || '').toUpperCase();
  const lw = t.match(/^LW:D0:([0-9A-F]{16}):([0-9A-F]{16})/);        // LoRa Alliance label: join EUI, Dev EUI
  if (lw) return { eui: lw[2], code: '' };
  const parts = t.match(/(?<![0-9A-F])[0-9A-F]{16}(?![0-9A-F])/g) || [];
  const eui = parts.find(p => p.startsWith('2CF7F1')) || (parts.length === 1 ? parts[0] : '');
  return { eui, code: eui ? parts.find(p => p !== eui) || '' : '' };
}

const cam = { stream: null };
function stopCamera() {
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  cam.stream = null;
  if ($('camBox')) $('camBox').hidden = true;
}
async function startCamera() {
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
  } catch (e) { notice('The camera is not available. Allow it for this page, or type what is on the label.', 'error'); return; }
  const video = $('video'), mine = cam.stream, detector = new BarcodeDetector({ formats: ['qr_code', 'data_matrix'] });
  $('camBox').hidden = false;
  video.srcObject = mine;
  await video.play();
  (async function look() {
    if (cam.stream !== mine) return;
    let found = [];
    try { found = await detector.detect(video); } catch (e) { /* frame not ready yet */ }
    if (cam.stream !== mine) return;
    for (const c of found) if (useLabel(c.rawValue)) { stopCamera(); return; }
    setTimeout(look, 200);
  })();
}
function useLabel(text) {
  const l = readLabel(text);
  if (!l.eui) return false;
  $('regEui').value = l.eui;
  $('regCode').value = l.code;
  notice(l.code ? 'Label read.' : 'Dev EUI read. The device code was not in this code, so type it from the label.', l.code ? '' : 'warn');
  return true;
}

async function registerPage(text) {
  stopCamera();
  state.form = null; state.data = null;
  $('title').textContent = 'New sensor';
  document.title = 'New sensor | The Urban Jungle Project';
  notice(text);
  $('app').innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api('register_info'); }
  catch (e) {
    $('app').innerHTML = `<div class="card"><h2>No connection</h2><p>Could not reach the database. Check your signal and try again.</p>
      <button class="full" id="retry">Try again</button></div>`;
    $('retry').onclick = () => registerPage(); return;
  }
  if (state.token && d.ok && !d.staff) { store.set('tujp_token', null); state.token = null; }
  renderFooter(d.staff ? d.user : null);
  if (!d.ok) { $('app').innerHTML = `<div class="card"><h2>Not available</h2><p>${esc(errorText(d))}</p></div>`; return; }
  if (!d.staff) { $('app').innerHTML = '<div class="card"><h2>Sign in first</h2><p>Registering sensors is for TUJP staff. Sign in below.</p></div>'; return; }
  state.data = d; state.form = { register: true };
  const last = store.get('tujp_network');
  const scan = 'BarcodeDetector' in window && navigator.mediaDevices;
  $('app').innerHTML = `
    <div class="card"><div class="row"><h2>1. Label</h2><span class="pill">Next: ${esc(d.next)}</span></div>
      ${scan ? '<button class="full secondary" id="scan">Scan the SenseCAP label</button>'
        : '<p class="muted">Scan the label with your phone camera, copy the text and paste it here.</p><label for="paste">Label text</label><input id="paste" autocomplete="off">'}
      <div id="camBox" hidden><video id="video" muted playsinline style="width:100%;border-radius:16px;margin-top:12px"></video></div>
      <label for="regEui">Dev EUI</label><input id="regEui" autocomplete="off" autocapitalize="characters" spellcheck="false">
      <label for="regCode">Device code</label><input id="regCode" autocomplete="off" autocapitalize="characters" spellcheck="false">
      <details style="margin-top:14px"><summary>Fill in the keys by hand</summary>
        <label for="regApp">AppEUI</label><input id="regApp" autocomplete="off" spellcheck="false">
        <label for="regKey">AppKey</label><input id="regKey" type="password" autocomplete="off" spellcheck="false"></details></div>
    <div class="card"><h2>2. Network</h2><div class="choices">${d.networks.map(n =>
      `<label class="choice"${n.ready ? '' : ' style="opacity:.55"'}><input type="radio" name="network" value="${esc(n.id)}"${n.ready ? '' : ' disabled'}${n.ready && n.id === last ? ' checked' : ''}>
       <span>${esc(NETWORK_TEXT[n.id] || n.id)}${n.ready ? '' : '<small>Not connected yet</small>'}</span></label>`).join('')}</div>
      <label for="regModel">Sensor type</label><select id="regModel">${d.models.map(m => `<option>${esc(m)}</option>`).join('')}</select>
      <button class="full" id="register">Register sensor</button></div>`;
  if (scan) $('scan').onclick = () => cam.stream ? stopCamera() : startCamera();
  else $('paste').oninput = () => useLabel($('paste').value);
  $('register').onclick = register;
}

async function register() {
  if (state.saving) return;
  const val = id => $(id).value.replace(/[\s:\-]/g, ''), hex = (v, n) => new RegExp('^[0-9a-f]{' + n + '}$', 'i').test(v);
  const net = document.querySelector('input[name=network]:checked');
  const f = { dev_eui: val('regEui'), device_code: val('regCode'), app_eui: val('regApp'), app_key: val('regKey'), model: $('regModel').value, network: net ? net.value : '' };
  const fail = t => notice(t, 'error');
  if (!hex(f.dev_eui, 16)) return fail(FIELD_TEXT.dev_eui);
  if (f.device_code && !hex(f.device_code, 16)) return fail(REGISTER_FIELDS.device_code);
  if (f.app_eui || f.app_key) {
    if (!hex(f.app_eui, 16)) return fail(REGISTER_FIELDS.app_eui);
    if (!hex(f.app_key, 32)) return fail(REGISTER_FIELDS.app_key);
  }
  if (!f.network) return fail(REGISTER_FIELDS.network);
  if (!tokenValid(state.token)) { renderFooter(null); return fail('Your sign-in expired. Sign in at the bottom; what you filled in stays.'); }
  stopCamera();
  const btn = $('register');
  state.saving = true; btn.disabled = true; btn.textContent = 'Registering…';
  try {
    const r = await api('register', { fields: f });
    if (r.ok) { store.set('tujp_network', f.network); registeredPage(r); return; }
    if (r.error === 'not_signed_in') { state.token = null; renderFooter(null); fail('Your sign-in expired. Sign in at the bottom; what you filled in stays.'); }
    else fail(registerError(r));
  } catch (e) {
    fail('No answer from the database. Tap Register sensor again; the sensor cannot be registered twice.');
  } finally {
    state.saving = false;
    if ($('register')) { $('register').disabled = false; $('register').textContent = 'Register sensor'; }
  }
}

function registeredPage(r) {
  state.form = null; notice('');
  $('title').textContent = r.id;
  $('app').innerHTML = `<div class="card"><h2>Registered on ${esc(NETWORK_TEXT[r.network] || r.network)}</h2>
    <p class="big">${esc(r.id)}</p><p>Put sticker <b>${esc(r.id)}</b> on this sensor. It is in the TUJP Database as "In stock".</p>
    ${r.network === 'KPN' ? '<div class="msg warn" style="margin-top:14px"><b>One more step in KPN Things:</b> Flows → Payload formatter → Link device, and pick sensecap-s-' + Number(r.id.slice(2)) + '. Without this no data arrives.</div>' : ''}
    <button class="full" id="next">Register the next one</button></div>`;
  $('next').onclick = () => registerPage();
  window.scrollTo(0, 0);
}
