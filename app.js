import { validateNetwork } from './validate.js';
import { ACTIONS } from './actions.js';
import { runNetwork } from './engine.js';
import { loadPeer } from './peers.js';

const $ = (id) => document.getElementById(id);
const ROUTER_KEY = 'agentic-studio:router';

const state = {
  networks: new Map(),
  active: null,
  router: { baseUrl: 'https://openrouter.ai/api/v1', model: '', apiKey: '' },
  busy: false
};

// ---------- trace ----------
const traceEl = $('trace');
function log(entry) {
  const li = document.createElement('li');
  const cls = entry.kind === 'error' ? 'err' : (entry.kind === 'consent' ? 'ok' : '');
  if (cls) li.className = cls;
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = entry.kind + (entry.agent ? ' · ' + entry.agent : '');
  const body = document.createElement('span');
  body.className = 'body';
  body.textContent = entry.text;
  li.append(kind, body);
  traceEl.append(li);
  traceEl.scrollTop = traceEl.scrollHeight;
}

// ---------- consent ----------
let consentResolver = null;
function askConsent(req) {
  $('consent-purpose').textContent = req.purpose || req.name;
  $('consent-origin').textContent = req.origin || location.origin + ' (this site)';
  $('consent-args').textContent = JSON.stringify(req.args || {}, null, 2);
  $('consent-title').textContent = req.effect === 'write' ? 'Approve this write?' : 'Approve this contact?';
  $('consent').hidden = false;
  return new Promise((resolve) => { consentResolver = resolve; });
}
function settleConsent(value) {
  $('consent').hidden = true;
  const r = consentResolver;
  consentResolver = null;
  if (r) r(value);
}
$('consent-allow').addEventListener('click', () => settleConsent(true));
$('consent-deny').addEventListener('click', () => settleConsent(false));

// ---------- messages ----------
const messagesEl = $('messages');
function bubble(kind, who, text) {
  const el = document.createElement('div');
  el.className = 'msg ' + kind;
  if (who) {
    const w = document.createElement('span');
    w.className = 'who';
    w.textContent = who;
    el.append(w);
  }
  const body = document.createElement('span');
  body.textContent = text || '';
  el.append(body);
  messagesEl.append(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return body;
}

// ---------- router panel ----------
function loadRouter() {
  try {
    const saved = JSON.parse(localStorage.getItem(ROUTER_KEY) || 'null');
    if (saved) state.router = Object.assign(state.router, saved);
  } catch (e) { /* ignore a broken profile */ }
  $('base-url').value = state.router.baseUrl;
  $('model').value = state.router.model;
  $('api-key').value = state.router.apiKey;
  renderRouterState();
}
function renderRouterState() {
  const { baseUrl, model, apiKey } = state.router;
  $('router-state').textContent = model
    ? 'Ready: ' + model + ' at ' + baseUrl + (apiKey ? ' (key in this browser)' : ' (no key set)')
    : 'No model set yet. The site ships no key, so the graph cannot run until you set one.';
  $('router-hint').textContent = model ? '' : 'Set a router and model in the Inference panel to run the network.';
}
$('save-router').addEventListener('click', () => {
  state.router = {
    baseUrl: $('base-url').value.trim() || 'https://openrouter.ai/api/v1',
    model: $('model').value.trim(),
    apiKey: $('api-key').value
  };
  localStorage.setItem(ROUTER_KEY, JSON.stringify(state.router));
  renderRouterState();
  log({ kind: 'router', text: 'router set: ' + state.router.model + ' at ' + state.router.baseUrl });
});
$('clear-router').addEventListener('click', () => {
  localStorage.removeItem(ROUTER_KEY);
  state.router = { baseUrl: 'https://openrouter.ai/api/v1', model: '', apiKey: '' };
  $('model').value = '';
  $('api-key').value = '';
  renderRouterState();
  log({ kind: 'router', text: 'stored router profile deleted' });
});

// ---------- networks ----------
function renderChips() {
  const box = $('net-chips');
  box.textContent = '';
  state.networks.forEach((entry, key) => {
    const chip = document.createElement('span');
    chip.className = 'chip' + (state.active === key ? ' active' : '');
    const b = document.createElement('button');
    b.textContent = entry.label;
    b.addEventListener('click', () => { state.active = key; renderChips(); });
    chip.append(b);
    box.append(chip);
  });
}

async function boot() {
  ACTIONS.forEach((a) => {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = a.name;
    const eff = document.createElement('span');
    eff.className = 'effect ' + a.effect;
    eff.textContent = a.effect;
    const note = document.createElement('span');
    note.textContent = a.purpose;
    li.append(code, eff, note);
    $('actions-list').append(li);
  });

  try {
    const manifest = await (await fetch('agent-manifest.json')).json();
    const entry = (manifest.networks || []).find((n) => n.name === 'studio');
    const network = await (await fetch(entry ? entry.hocon : 'studio.network.json')).json();
    const check = validateNetwork(network);
    if (!check.ok) {
      bubble('err', 'validation', 'This site published an invalid network, so the runtime refuses to run it:\n- ' + check.errors.join('\n- '));
      log({ kind: 'error', text: 'own network rejected: ' + check.errors.join('; ') });
      return;
    }
    state.networks.set('studio', { label: 'studio (this site)', network, front: check.front });
    state.active = 'studio';
    renderChips();
    log({ kind: 'boot', text: 'validated ' + network.metadata.name + ' — front agent "' + check.front + '", ' + network.tools.length + ' agents' });
    bubble('agent', 'studio', 'Ask about the work, the services, the prices, or describe a project and I will shape a brief.');
  } catch (e) {
    bubble('err', 'boot', 'Could not load this site\'s network: ' + (e && e.message ? e.message : e));
    log({ kind: 'error', text: 'boot failed: ' + (e && e.message ? e.message : e) });
  }
}

// ---------- peer loading ----------
$('load-peer').addEventListener('click', async () => {
  const url = $('peer-url').value.trim();
  if (!url) return;
  $('peer-state').textContent = 'Loading…';
  try {
    const peer = await loadPeer(url, { confirm: askConsent, log });
    const check = validateNetwork(peer.network);
    if (!check.ok) throw new Error('peer network is invalid: ' + check.errors.join('; '));
    const key = peer.origin + '#' + peer.name;
    state.networks.set(key, { label: peer.name + ' (' + new URL(peer.origin).host + ')', network: peer.network, front: check.front });
    state.active = key;
    renderChips();
    $('peer-state').textContent = 'Loaded ' + peer.name + ' from ' + peer.origin + '. It runs here, with your router.';
    log({ kind: 'peer', text: 'peer ' + peer.name + ' instantiated locally from ' + peer.defUrl });
    bubble('agent', 'runtime', 'Loaded the peer network "' + peer.name + '" from ' + peer.origin + '. Its agents run in this browser and share your router. Your key is not sent to that site.');
  } catch (e) {
    $('peer-state').textContent = '';
    log({ kind: 'error', text: 'peer load failed: ' + (e && e.message ? e.message : e) });
    bubble('err', 'peer', 'Peer load stopped: ' + (e && e.message ? e.message : e));
  }
});

// ---------- chat ----------
$('chat-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (state.busy) return;
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  const active = state.networks.get(state.active);
  if (!active) { bubble('err', 'runtime', 'No network is loaded.'); return; }
  if (!state.router.model) {
    bubble('err', 'setup', 'No model selected. Open the Inference panel, set a router, a model and a key, then send again.');
    return;
  }

  bubble('user', 'you', text);
  const out = bubble('agent', active.front, '');
  state.busy = true;
  $('send').disabled = true;
  const started = performance.now();

  try {
    const result = await runNetwork({
      network: active.network,
      front: active.front,
      message: text,
      router: state.router,
      log,
      onText: (delta, agentName) => {
        if (agentName && agentName !== out.dataset.agent) {
          if (out.dataset.agent) out.textContent += '\n\n';
          out.dataset.agent = agentName;
        }
        out.textContent += delta;
        messagesEl.scrollTop = messagesEl.scrollHeight;
      },
      confirm: askConsent
    });
    if (!out.textContent) out.textContent = result.answer;
    $('trace-stats').textContent = result.invocations + ' agent call' + (result.invocations === 1 ? '' : 's') + ' · ' + Math.round(performance.now() - started) + ' ms';
  } catch (e) {
    out.closest('.msg').remove();
    bubble('err', 'error', String(e && e.message ? e.message : e));
    log({ kind: 'error', text: String(e && e.message ? e.message : e) });
  } finally {
    state.busy = false;
    $('send').disabled = false;
  }
});

$('clear-trace').addEventListener('click', () => { traceEl.textContent = ''; $('trace-stats').textContent = ''; });

loadRouter();
boot();
