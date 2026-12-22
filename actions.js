// Site actions: capabilities owned by this origin, registered with the runtime.
// Each one declares a name, purpose, effect and JSON Schema, and is executed here,
// in the page, never by the model.

const PIECES = [
  { slug: 'aida', name: 'aida', kind: 'identity study', style: 'restrained wordmark', deliverables: ['wordmark', 'stationery', 'print-ready files'], note: 'self-initiated study, no client' },
  { slug: 'outrounds', name: 'Outrounds', kind: 'identity study', style: 'mark and full system', deliverables: ['mark', 'palette with hex values', 'two typefaces', 'brand book', 'stationery', 'first web page'], note: 'self-initiated study, no client' },
  { slug: 'zavio', name: 'ZAVIO', kind: 'identity study', style: 'badge and gold treatment', deliverables: ['badge', 'monogram', 'lockups', 'print-ready files'], note: 'self-initiated study, no client' },
  { slug: 'nexus-one', name: 'NEXUS ONE', kind: 'identity study', style: 'geometric mark and line', deliverables: ['mark', 'wordmark', 'tagline lockup'], note: 'self-initiated study, no client' },
  { slug: 'seek-one', name: 'SEEK ONE', kind: 'identity study', style: 'mark and type system', deliverables: ['mark', 'lockups'], note: 'self-initiated study, no client' }
];

const RATES = [
  { item: 'Menu page, single page', price: '150 USD' },
  { item: 'Menu, full set with print-ready files', price: '400 USD' },
  { item: 'Label design', price: '150 USD per variant' },
  { item: 'Logo', price: '250-350 USD' },
  { item: 'Full visual identity', price: '450-600 USD' },
  { item: 'Artworking from a supplied sample page', price: 'quoted per page' }
];

export const ACTIONS = [
  {
    name: 'portfolio_catalog',
    purpose: 'Read the published case studies with their styles and deliverables.',
    effect: 'read',
    schema: { type: 'object', properties: { style: { type: 'string', description: 'Optional style word to filter by.' } }, additionalProperties: false },
    handler: ({ style } = {}) => {
      const q = (style || '').toLowerCase().trim();
      const rows = q ? PIECES.filter((p) => (p.style + ' ' + p.kind).toLowerCase().includes(q)) : PIECES;
      return { count: rows.length, pieces: rows, portfolio: 'https://abdelbast-design.pages.dev/work/' };
    }
  },
  {
    name: 'rate_card',
    purpose: 'Read the studio published prices.',
    effect: 'read',
    schema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => ({ currency: 'USD', rates: RATES, note: 'Prices are the studio published starting points, not a quote.' })
  },
  {
    name: 'compose_brief',
    purpose: 'Compose a structured project brief the visitor can copy.',
    effect: 'read',
    schema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        deliverables: { type: 'array', items: { type: 'string' } },
        deadline: { type: 'string' },
        budget: { type: 'string' }
      },
      required: ['project'],
      additionalProperties: false
    },
    handler: ({ project, deliverables = [], deadline = '', budget = '' }) => {
      const lines = [
        'PROJECT: ' + project,
        'DELIVERABLES: ' + (deliverables.length ? deliverables.join('; ') : 'to confirm'),
        'DEADLINE: ' + (deadline || 'to confirm'),
        'BUDGET BAND: ' + (budget || 'to confirm'),
        'SENT TO: Abdelbast Bouargoub, Taroudant, Morocco'
      ];
      return { brief: lines.join('\n') };
    }
  },
  {
    name: 'save_brief',
    purpose: 'Save the composed brief in this browser so the visitor keeps it.',
    effect: 'write',
    schema: {
      type: 'object',
      properties: { brief: { type: 'string' } },
      required: ['brief'],
      additionalProperties: false
    },
    handler: ({ brief }) => {
      const key = 'agentic-studio:briefs';
      let kept = [];
      try { kept = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { kept = []; }
      kept.push({ at: new Date().toISOString(), brief });
      localStorage.setItem(key, JSON.stringify(kept.slice(-20)));
      return { saved: true, count: Math.min(kept.length, 20), where: 'this browser only' };
    }
  }
];

export function actionByName(name) {
  return ACTIONS.find((a) => a.name === name) || null;
}
