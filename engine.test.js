import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateNetwork, validateArgs } from './validate.js';
import { runNetwork } from './engine.js';
import { loadPeer, parsePeerUrl } from './peers.js';

const net = () => JSON.parse(fs.readFileSync(new URL('./studio.network.json', import.meta.url)));
const manifest = () => JSON.parse(fs.readFileSync(new URL('./agent-manifest.json', import.meta.url)));

// A scripted OpenAI-compatible router: each call returns the next queued reply.
function sse(replies) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    globalThis.__lastBody = body;
    const reply = replies.shift() || { content: 'done' };
    const chunks = [];
    if (reply.content) {
      for (const piece of String(reply.content).match(/.{1,12}/g) || []) {
        chunks.push('data: ' + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + '\n\n');
      }
    }
    (reply.toolCalls || []).forEach((c, i) => {
      chunks.push('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: i, id: c.id || 'c' + i, function: { name: c.name, arguments: JSON.stringify(c.args || {}) } }] } }] }) + '\n\n');
    });
    chunks.push('data: [DONE]\n\n');
    const stream = new ReadableStream({
      start(controller) {
        chunks.forEach((c) => controller.enqueue(new TextEncoder().encode(c)));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}

test('validation rejects malformed networks before any model call', () => {
  const bad = { metadata: { name: 'x' }, tools: [{ name: 'a', function: { description: 'd' }, tools: ['ghost'] }, { name: 'a', function: {} }] };
  const r = validateNetwork(bad);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('duplicate')));
  assert.ok(r.errors.some((e) => e.includes('unknown agent or action "ghost"')));
  assert.ok(r.errors.some((e) => e.includes('front_man')));
  assert.equal(validateNetwork(null).ok, false);
  assert.equal(validateNetwork(net()).ok, true);
});

test('argument schemas reject wrong shapes', () => {
  const schema = { type: 'object', properties: { project: { type: 'string' } }, required: ['project'], additionalProperties: false };
  assert.equal(validateArgs(schema, { project: 'x' }).ok, true);
  assert.equal(validateArgs(schema, {}).ok, false);
  assert.equal(validateArgs(schema, { project: 5 }).ok, false);
  assert.equal(validateArgs(schema, { project: 'x', extra: 1 }).ok, false);
});

test('runs the graph, calls a site action and answers', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = sse([
    { toolCalls: [{ name: 'rate_card', args: {} }] },
    { content: 'A logo starts at 250 USD.' }
  ]);
  const logs = [];
  const out = await runNetwork({
    network: net(), front: 'studio', message: 'How much is a logo?',
    router: { baseUrl: 'https://router.test/v1', apiKey: 'sk-test', model: 'm' },
    log: (e) => logs.push(e)
  });
  assert.match(out.answer, /250 USD/);
  assert.equal(out.invocations, 1);
  assert.ok(logs.some((l) => l.kind === 'action' && l.text.includes('rate_card')));
  assert.ok(globalThis.__lastBody.tools.some((t) => t.function.name === 'rate_card'));
  globalThis.fetch = realFetch;
});

test('delegates to an internal agent and returns its answer', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = sse([
    { toolCalls: [{ name: 'brief_writer', args: { project: 'identity for a mattress shop' } }] },
    { content: 'SCOPE: identity' },          // brief_writer answer
    { content: 'Here is the brief: SCOPE: identity' } // front agent wraps up
  ]);
  const out = await runNetwork({
    network: net(), front: 'studio', message: 'Make me a brief',
    router: { baseUrl: 'https://router.test/v1', apiKey: 'k', model: 'm' },
    log: () => {}
  });
  assert.match(out.answer, /SCOPE/);
  assert.equal(out.invocations, 2);
  globalThis.fetch = realFetch;
});

test('a declined write is not executed and is reported as denied', async () => {
  const realFetch = globalThis.fetch;
  let saved = null;
  globalThis.localStorage = { getItem: () => null, setItem: (k, v) => { saved = v; } };
  globalThis.fetch = sse([
    { toolCalls: [{ name: 'save_brief', args: { brief: 'PROJECT: x' } }] },
    { content: 'Not saved.' }
  ]);
  const seen = [];
  const out = await runNetwork({
    network: net(), front: 'studio', message: 'save it',
    router: { baseUrl: 'https://router.test/v1', apiKey: 'k', model: 'm' },
    confirm: async (req) => { seen.push(req); return false; },
    log: () => {}
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].effect, 'write');
  assert.equal(saved, null);
  assert.match(out.answer, /Not saved/);
  globalThis.fetch = realFetch;
});

test('a composition cycle stops at the depth limit instead of looping', async () => {
  const realFetch = globalThis.fetch;
  const loopNet = {
    metadata: { name: 'loop', front_man: 'a', limits: { max_depth: 2, max_invocations: 50, max_seconds: 30 } },
    tools: [
      { name: 'a', function: { description: 'a' }, instructions: 'delegate', tools: ['b'] },
      { name: 'b', function: { description: 'b' }, instructions: 'delegate', tools: ['a'] }
    ]
  };
  globalThis.fetch = async () => {
    const chunks = ['data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'x', function: { name: 'b', arguments: '{"message":"go"}' } }] } }] }) + '\n\n', 'data: [DONE]\n\n'];
    return new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  await assert.rejects(
    () => runNetwork({ network: loopNet, front: 'a', message: 'go', router: { baseUrl: 'https://router.test/v1', apiKey: 'k', model: 'm' }, log: () => {} }),
    /depth limit|turn limit/
  );
  globalThis.fetch = realFetch;
});

test('peer URLs resolve to a base and an exact network name', () => {
  const p = parsePeerUrl('https://peer.example/agents/transit');
  assert.equal(p.base, 'https://peer.example/agents/');
  assert.equal(p.name, 'transit');
  assert.equal(p.manifestUrl, 'https://peer.example/agents/agent-manifest.json');
  assert.throws(() => parsePeerUrl('http://peer.example/agents/transit'), /HTTPS/);
});

test('peer loading is exact-name only and sends no visitor credential', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, auth: opts.headers && (opts.headers.Authorization || opts.headers.authorization) });
    if (url.endsWith('agent-manifest.json')) {
      return new Response(JSON.stringify({ networks: [{ name: 'transit', hocon: 'transit.network.json' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ metadata: { name: 'transit', front_man: 't' }, tools: [{ name: 't', function: { description: 't' }, instructions: 'i', tools: [] }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const peer = await loadPeer('https://peer.example/agents/transit', { confirm: async () => true });
  assert.equal(peer.name, 'transit');
  assert.equal(peer.defUrl, 'https://peer.example/agents/transit.network.json');
  assert.ok(calls.every((c) => !c.auth), 'no credential may be sent to a peer site');

  await assert.rejects(
    () => loadPeer('https://peer.example/agents/unknown', { confirm: async () => true }),
    /No network named "unknown"/
  );
  await assert.rejects(
    () => loadPeer('https://peer.example/agents/transit', { confirm: async () => false }),
    /declined/
  );
  globalThis.fetch = realFetch;
});
