// Local OpenAI-compatible router used only for development tests and the recorded demo.
import http from 'node:http';

const PORT = Number(process.env.PORT || 8124);

function replyFor(body) {
  const msgs = body.messages || [];
  const toolMsgs = msgs.filter((m) => m.role === 'tool');
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  const text = (lastUser && lastUser.content) || '';
  const system = msgs.find((m) => m.role === 'system');
  const isBriefWriter = system && /project briefs/.test(system.content);

  if (isBriefWriter) {
    return { content: 'SCOPE: Visual identity for a mattress shop.\nDELIVERABLES: mark, palette, two typefaces, stationery, print-ready files.\nTIMELINE: to confirm.\nBUDGET BAND: the studio rate card decides it; full identity starts at 450 USD.\nOPEN QUESTIONS: 1) single shop or a chain? 2) does the name already exist? 3) printed materials needed at launch?' };
  }
  if (!toolMsgs.length) {
    if (/price|cost|how much|rate|سعر|كم/i.test(text)) {
      return { toolCalls: [{ name: 'rate_card', args: {} }] };
    }
    if (/brief|مشروع|identity|هوية/i.test(text)) {
      return { toolCalls: [{ name: 'brief_writer', args: { project: text, details: 'visitor message' } }] };
    }
    return { toolCalls: [{ name: 'portfolio_catalog', args: {} }] };
  }
  const last = toolMsgs[toolMsgs.length - 1].content;
  if (last.includes('rates')) {
    return { content: 'The published rate card: a single menu page is 150 USD, a full menu set with print-ready files is 400 USD, a label is 150 USD per variant, a logo 250-350 USD, and a full visual identity 450-600 USD. These are starting points, not a quote.' };
  }
  if (last.includes('pieces')) {
    return { content: 'The portfolio holds five identity studies: aida, Outrounds, ZAVIO, NEXUS ONE and SEEK ONE. All five are self-initiated studies, not client work. Outrounds is the fullest system: mark, palette with hex values, two typefaces, a brand book and stationery.' };
  }
  return { content: 'Here is what I can tell you from the published catalogue.' };
}

http.createServer((req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  if (!req.url.startsWith('/v1/chat/completions')) { res.writeHead(404, cors); res.end('not found'); return; }
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch (e) { body = {}; }
    const reply = replyFor(body);
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }, cors));
    const send = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
    if (reply.content) {
      const words = String(reply.content).split(/(\s+)/);
      let i = 0;
      const timer = setInterval(() => {
        if (i >= words.length) {
          clearInterval(timer);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        send({ choices: [{ delta: { content: words[i] } }] });
        i += 1;
      }, 18);
      return;
    }
    (reply.toolCalls || []).forEach((c, idx) => {
      send({ choices: [{ delta: { tool_calls: [{ index: idx, id: 'call_' + idx, function: { name: c.name, arguments: JSON.stringify(c.args || {}) } }] } }] });
    });
    res.write('data: [DONE]\n\n');
    res.end();
  });
}).listen(PORT, () => console.log('mock router on ' + PORT));
