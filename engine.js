// Browser execution engine: runs a validated, data-only agent network.
import { chat } from './llm.js';
import { validateArgs } from './validate.js';
import { actionByName } from './actions.js';

const DEFAULT_LIMITS = { max_depth: 3, max_invocations: 24, max_seconds: 120, max_turns_per_agent: 8 };

function messageSchema() {
  return { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] };
}

// Turn an agent's declared tools into model-visible function schemas plus a dispatch map.
export function toolSchemas(agent, agents) {
  const schemas = [];
  const byName = new Map();
  (agent.tools || []).forEach((entry) => {
    if (typeof entry === 'string') {
      const target = agents.get(entry);
      if (target) {
        schemas.push({
          type: 'function',
          function: {
            name: target.name,
            description: target.function.description,
            parameters: target.function.parameters || messageSchema()
          }
        });
        byName.set(target.name, { kind: 'agent', agent: target });
        return;
      }
      const action = actionByName(entry);
      if (action) {
        schemas.push({
          type: 'function',
          function: { name: action.name, description: action.purpose, parameters: action.schema }
        });
        byName.set(action.name, { kind: 'action', action });
        return;
      }
      // Declared but unavailable: fail closed, and tell the model.
      schemas.push({
        type: 'function',
        function: { name: entry, description: 'Declared capability that this runtime cannot provide.', parameters: { type: 'object', properties: {} } }
      });
      byName.set(entry, { kind: 'unavailable' });
      return;
    }
    if (entry && entry.url) {
      const label = 'mcp_' + (entry.url.replace(/^https:\/\//, '').replace(/[^a-z0-9]+/gi, '_').slice(0, 40));
      schemas.push({
        type: 'function',
        function: { name: label, description: 'External MCP service declared by the network: ' + entry.url, parameters: { type: 'object', properties: {} } }
      });
      byName.set(label, { kind: 'unavailable' });
    }
  });
  return { schemas, byName };
}

export async function runNetwork(options) {
  const { network, front, message, router, log = () => {}, onText = () => {}, confirm = async () => false, signal } = options;
  const declared = (network.metadata && network.metadata.limits) || {};
  const limits = Object.assign({}, DEFAULT_LIMITS, declared);
  const agents = new Map((network.tools || []).map((t) => [t.name, t]));
  const startedAt = Date.now();
  let invocations = 0;

  async function runAgent(name, userMessage, depth) {
    if (depth > limits.max_depth) {
      throw new Error('composition depth limit (' + limits.max_depth + ') exceeded before calling ' + name);
    }
    invocations += 1;
    if (invocations > limits.max_invocations) {
      throw new Error('agent invocation budget (' + limits.max_invocations + ') exceeded');
    }
    if (Date.now() - startedAt > limits.max_seconds * 1000) {
      throw new Error('execution time budget (' + limits.max_seconds + 's) exceeded');
    }
    const agent = agents.get(name);
    if (!agent) throw new Error('unknown agent ' + name);
    const { schemas, byName } = toolSchemas(agent, agents);
    log({ kind: 'agent', text: 'invoke ' + name + ' (depth ' + depth + ', tools: ' + (schemas.map((s) => s.function.name).join(', ') || 'none') + ')' });

    const messages = [];
    if (agent.instructions) messages.push({ role: 'system', content: agent.instructions });
    messages.push({ role: 'user', content: userMessage });

    for (let turn = 0; turn < limits.max_turns_per_agent; turn += 1) {
      const out = await chat({
        baseUrl: router.baseUrl,
        apiKey: router.apiKey,
        model: router.model,
        messages,
        tools: schemas,
        signal,
        onDelta: (d) => onText(d, name)
      });
      if (out.content) log({ kind: 'text', agent: name, text: out.content });
      const assistantMsg = { role: 'assistant', content: out.content || '' };
      if (out.toolCalls.length) {
        assistantMsg.tool_calls = out.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }));
      }
      messages.push(assistantMsg);
      if (!out.toolCalls.length) return out.content || '';

      for (const call of out.toolCalls) {
        let args = {};
        try { args = call.arguments ? JSON.parse(call.arguments) : {}; }
        catch (e) {
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'arguments were not valid JSON' }) });
          log({ kind: 'error', text: 'rejected ' + call.name + ': arguments were not valid JSON' });
          continue;
        }
        const entry = byName.get(call.name);
        let result;
        if (!entry) {
          result = { error: 'unknown capability ' + call.name };
          log({ kind: 'error', text: 'unknown capability ' + call.name });
        } else if (entry.kind === 'unavailable') {
          result = { error: 'capability ' + call.name + ' is declared but not available in this runtime', unavailable: true };
          log({ kind: 'error', text: 'unavailable capability ' + call.name });
        } else if (entry.kind === 'agent') {
          const delegated = typeof args.message === 'string' ? args.message : JSON.stringify(args);
          log({ kind: 'delegate', text: name + ' -> ' + call.name });
          try {
            const answer = await runAgent(call.name, delegated, depth + 1);
            result = { agent: call.name, answer };
          } catch (e) {
            result = { error: String(e && e.message ? e.message : e) };
            log({ kind: 'error', text: 'delegation to ' + call.name + ' failed: ' + result.error });
          }
        } else {
          const action = entry.action;
          const check = validateArgs(action.schema, args);
          if (!check.ok) {
            result = { error: 'arguments rejected: ' + check.errors.join('; ') };
            log({ kind: 'error', text: 'arguments rejected for ' + action.name + ': ' + check.errors.join('; ') });
          } else if (action.effect === 'write') {
            const approved = await confirm({ name: action.name, purpose: action.purpose, args, effect: action.effect });
            log({ kind: 'consent', text: (approved ? 'approved' : 'declined') + ' by visitor: ' + action.name });
            if (!approved) result = { denied: true, note: 'the visitor declined this action; do not retry it' };
            else {
              try { result = await action.handler(args); }
              catch (e) { result = { error: 'action failed: ' + String(e && e.message ? e.message : e) }; }
            }
          } else {
            try { result = await action.handler(args); }
            catch (e) { result = { error: 'action failed: ' + String(e && e.message ? e.message : e) }; }
          }
          log({ kind: 'action', text: action.name + ' (' + action.effect + ') -> ' + JSON.stringify(result).slice(0, 300) });
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('turn limit reached for agent ' + name);
  }

  const answer = await runAgent(front, message, 0);
  return { answer, invocations, elapsedMs: Date.now() - startedAt };
}
