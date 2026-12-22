// Peer protocol: a peer network is a URL whose final path segment is its published name.
// The manifest lives at the site base, and the peer's agents run in THIS browser.
export function parsePeerUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { throw new Error('That is not a URL: ' + raw); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')) {
    throw new Error('Peer networks must be published over HTTPS.');
  }
  const parts = u.pathname.split('/').filter(Boolean);
  const name = decodeURIComponent(parts.pop() || '');
  if (!name) throw new Error('The peer URL must end in the network name.');
  const base = u.origin + '/' + (parts.length ? parts.join('/') + '/' : '');
  return { base, name, origin: u.origin, manifestUrl: base + 'agent-manifest.json' };
}

export async function loadPeer(rawUrl, { confirm, log = () => {} }) {
  const { base, name, origin, manifestUrl } = parsePeerUrl(rawUrl);
  const approved = await confirm({
    name: 'peer_manifest',
    purpose: 'read ' + manifestUrl + ' to find the network "' + name + '"',
    origin,
    effect: 'read'
  });
  if (!approved) throw new Error('Contact with ' + origin + ' was declined.');
  log({ kind: 'peer', text: 'GET ' + manifestUrl });

  const mres = await fetch(manifestUrl, { headers: { Accept: 'application/json' } });
  if (!mres.ok) throw new Error('Peer manifest fetch failed: HTTP ' + mres.status + ' from ' + manifestUrl);
  const manifest = await mres.json();
  const list = Array.isArray(manifest.networks) ? manifest.networks : [];
  const entry = list.find((n) => n && n.name === name);
  if (!entry) {
    throw new Error('No network named "' + name + '" is published at ' + base + ' (published: ' + (list.map((n) => n.name).join(', ') || 'none') + ').');
  }
  const defUrl = new URL(entry.hocon, manifestUrl).href;
  log({ kind: 'peer', text: 'GET ' + defUrl });
  const dres = await fetch(defUrl, { headers: { Accept: 'application/json' } });
  if (!dres.ok) throw new Error('Peer definition fetch failed: HTTP ' + dres.status + ' from ' + defUrl);
  const network = await dres.json();
  return { network, manifest, base, name, origin, defUrl };
}
