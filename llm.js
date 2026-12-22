// OpenAI-compatible router client. Streaming with tool-call accumulation.
// The visitor's key is used here and nowhere else.

export class RouterError extends Error {
  constructor(message, status) { super(message); this.name = 'RouterError'; this.status = status; }
}

function endpoint(baseUrl) {
  const base = (baseUrl || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base) && !/^http:\/\/localhost/.test(base)) {
    throw new RouterError('Router base URL must be https (or http://localhost for development).', 0);
  }
  return base + '/chat/completions';
}

export async function chat({ baseUrl, apiKey, model, messages, tools, onDelta, signal }) {
  if (!model) throw new RouterError('No model selected. Open the router panel and set a model name.', 0);
  const url = endpoint(baseUrl);
  const body = { model, messages, stream: true };
  if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;

  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (e) {
    throw new RouterError('Could not reach the router at ' + baseUrl + '. ' + (e && e.message ? e.message : ''), 0);
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 400); } catch (e) { detail = ''; }
    const hint = res.status === 401 || res.status === 403
      ? ' The router rejected the key. Check the key and that it is allowed to use this model.'
      : '';
    throw new RouterError('Router returned HTTP ' + res.status + '.' + hint + (detail ? ' ' + detail : ''), res.status);
  }

  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('text/event-stream') || !res.body) {
    const json = await res.json();
    const msg = json.choices && json.choices[0] && json.choices[0].message;
    if (!msg) throw new RouterError('Router returned no message.', 0);
    return {
      content: msg.content || '',
      toolCalls: (msg.tool_calls || []).map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments || '{}' }))
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const calls = new Map();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      let chunk;
      try { chunk = JSON.parse(payload); } catch (e) { continue; }
      const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (!delta) continue;
      if (delta.content) { content += delta.content; if (onDelta) onDelta(delta.content); }
      (delta.tool_calls || []).forEach((tc) => {
        const idx = tc.index === undefined ? 0 : tc.index;
        const slot = calls.get(idx) || { id: '', name: '', arguments: '' };
        if (tc.id) slot.id = tc.id;
        if (tc.function && tc.function.name) slot.name = tc.function.name;
        if (tc.function && tc.function.arguments) slot.arguments += tc.function.arguments;
        calls.set(idx, slot);
      });
    }
  }

  return {
    content,
    toolCalls: [...calls.values()].filter((c) => c.name).map((c) => ({ id: c.id || ('call_' + Math.random().toString(36).slice(2)), name: c.name, arguments: c.arguments || '{}' }))
  };
}
