// Network validation: reject malformed graphs before any model call.
import { ACTIONS } from './actions.js';

const ACTION_NAMES = new Set(ACTIONS.map((a) => a.name));
export function validateNetwork(doc) {
  const errors = [];
  const warnings = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['network definition is not a JSON object'], warnings };
  }
  const meta = doc.metadata;
  if (!meta || typeof meta !== 'object') errors.push('metadata is missing');
  else if (typeof meta.name !== 'string' || !meta.name.trim()) errors.push('metadata.name is missing');

  if (!Array.isArray(doc.tools) || doc.tools.length === 0) {
    errors.push('tools must be a non-empty array of agent definitions');
    return { ok: false, errors, warnings };
  }

  const names = new Map();
  doc.tools.forEach((tool, i) => {
    const at = `tools[${i}]`;
    if (!tool || typeof tool !== 'object') { errors.push(`${at} is not an object`); return; }
    if (typeof tool.name !== 'string' || !tool.name.trim()) { errors.push(`${at}.name is missing`); return; }
    if (names.has(tool.name)) errors.push(`duplicate agent name "${tool.name}"`);
    names.set(tool.name, tool);
    if (!tool.function || typeof tool.function !== 'object') errors.push(`${at} (${tool.name}) has no function block`);
    else if (typeof tool.function.description !== 'string' || !tool.function.description.trim()) {
      errors.push(`${at} (${tool.name}) has no function.description`);
    }
    if (tool.tools !== undefined && !Array.isArray(tool.tools)) errors.push(`${at} (${tool.name}).tools must be an array`);
    if (tool.instructions === undefined) warnings.push(`${tool.name} has no instructions`);
  });

  // Reference check: every string tool entry must name a declared agent.
  doc.tools.forEach((tool) => {
    if (!Array.isArray(tool.tools)) return;
    tool.tools.forEach((entry) => {
      if (typeof entry === 'string') {
        if (!names.has(entry) && !ACTION_NAMES.has(entry)) errors.push(`${tool.name} calls unknown agent or action "${entry}"`);
      } else if (entry && typeof entry === 'object') {
        if (typeof entry.url !== 'string' || !/^https:\/\//.test(entry.url)) {
          errors.push(`${tool.name} has an external capability without an https url`);
        }
      } else {
        errors.push(`${tool.name} has an invalid tools entry`);
      }
    });
  });

  const front = (meta && (meta.front_man || meta.front_agent)) || null;
  if (!front) errors.push('metadata.front_man is missing');
  else if (!names.has(front)) errors.push(`front agent "${front}" is not declared`);

  return { ok: errors.length === 0, errors, warnings, front, agents: names };
}

// Minimal JSON Schema check for site-action arguments.
export function validateArgs(schema, args) {
  const errors = [];
  const s = schema || { type: 'object' };
  const a = args === undefined || args === null ? {} : args;
  if (s.type === 'object') {
    if (typeof a !== 'object' || Array.isArray(a)) return { ok: false, errors: ['arguments must be an object'] };
    const props = s.properties || {};
    (s.required || []).forEach((k) => {
      if (a[k] === undefined || a[k] === null || a[k] === '') errors.push(`missing required "${k}"`);
    });
    Object.keys(a).forEach((k) => {
      if (!props[k]) {
        if (s.additionalProperties === false) errors.push(`unexpected argument "${k}"`);
        return;
      }
      const t = props[k].type;
      if (t === 'string' && typeof a[k] !== 'string') errors.push(`"${k}" must be a string`);
      if (t === 'array' && !Array.isArray(a[k])) errors.push(`"${k}" must be an array`);
      if (t === 'array' && props[k].items && props[k].items.type === 'string') {
        (a[k] || []).forEach((v) => { if (typeof v !== 'string') errors.push(`"${k}" must contain strings`); });
      }
    });
  }
  return { ok: errors.length === 0, errors };
}
