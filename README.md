# Studio agent — an agent site for Abdelbast Bouargoub

A published agent network for a design studio, built to the **Minimum Viable Specification for a Worldwide Agentic Web** (MVP Profile 0.3, Cognizant AI Lab, 18 November 2026).

Live: https://abdlbastbb.github.io/agentic-studio/
Demo (76 s, recorded against a real model through the BYOK panel): https://abdlbastbb.github.io/agentic-studio/agentic-studio-demo.mp4
Portfolio: https://abdelbast-design.pages.dev/work/

## What this is

Two agents, published as plain data, run in the visitor's browser:

- **studio** — the front agent. Answers questions about the work, the services and the prices, and shapes a project brief.
- **brief_writer** — an internal agent the front agent delegates to when a visitor describes a project.

There is no server runtime, no database and no publisher API key. The page fetches its own published network definition, validates it, and runs the graph against an OpenAI-compatible router that the visitor names. The visitor's key stays in their browser and is sent only to that router.

## Published files

| File | Role |
| --- | --- |
| `agent-manifest.json` | The site manifest: the network entry (`name`, `front_agent`, `hocon`), the inference mode, the peer policy, the registered site actions and the private-context rule. |
| `studio.network.json` | The resolved, data-only network definition: two agents, their instructions, their JSON Schema inputs, their limits. No includes, no environment substitution, no publisher-only paths. |
| `links.json` | Publisher-owned peer bindings. Empty on purpose: this site resolves no symbolic peer names. |
| `validate.js` | Validation. Rejects a malformed network, a duplicate or missing agent reference, an unknown capability, or a missing front agent **before any model call**. Also validates site-action arguments against their JSON Schema. |
| `llm.js` | The OpenAI-compatible router client: streaming SSE, tool-call accumulation, and a clear setup error when no model or key is present. |
| `engine.js` | The browser execution engine: agent loop, tool dispatch, agent-to-agent delegation, bounded execution (depth, invocations, wall-clock, turns), fail-closed handling, and the user-owned confirmation for writes. |
| `actions.js` | This site's registered actions and their handlers. They execute in the page, never in the model. |
| `peers.js` | The peer protocol: a URL whose last path segment is the network name, the peer's `agent-manifest.json` at the site base, an exact-name match or a hard failure, the definition fetched from the manifest, and consent before the first contact. |
| `app.js` | The UI: chat, execution trace, router panel, peer loader, consent dialog. |
| `engine.test.js`, `mock-router.mjs` | Node tests for validation, dispatch, delegation, consent, budgets, and the peer protocol; plus a local mock router used for development and for the recorded demo. |

## How it maps to the profile

- **Portable network (Tenet one).** `studio.network.json` follows the Neuro SAN data model: `metadata` with a name and front agent, a `tools` array where each agent has a `function` description, `instructions`, and the agents or tools it may call, with JSON Schema inputs. It is fully resolved, so it can move to another conforming runtime unchanged.
- **Browser execution (Tenet two).** Everything runs in the page: parsing, validation, the agent loop, tool calls, delegation, and peer loading. The execution trace shows the router, the agents invoked, the actions called, consent decisions and errors.
- **Pluggable inference (Tenet three).** BYOK only. The manifest declares no publisher router; the panel takes a base URL, a model and a key, stores them in this origin's `localStorage`, and the key is attached only to requests to that router.
- **Grounded capability.** Two read actions (`portfolio_catalog`, `rate_card`) ground the agent's answers in published facts. The agent is instructed to state only what those actions return.
- **User-owned writes.** `save_brief` is classified `write`. The runtime — not the model — shows the destination and the exact arguments and waits for the visitor before executing. A declined action returns `denied` to the agent and is not retried.
- **Peer loading.** Paste a peer URL such as `https://peer.example/agents/transit`. The runtime asks for consent, names the origin and the exact request, fetches that site's `agent-manifest.json`, requires an exact network-name match, fetches the definition the manifest declares, validates it, and runs it **locally** with the caller's router. The peer site never receives the visitor's key, and no private-context field is forwarded.
- **Fail closed.** An invalid network, an unknown capability, a rejected argument shape, a declined consent, a depth or invocation or time budget overrun, or an unreachable peer all stop with a visible error instead of a plausible answer.

## Run it locally

```bash
python3 -m http.server 8123       # serve this directory
node mock-router.mjs              # optional: a local OpenAI-compatible router on :8124
node --test engine.test.js        # 8 tests, no network needed
```

Then open `http://127.0.0.1:8123/`, set the router to `http://localhost:8124/v1` with model `local-demo` to exercise the graph without a provider key, or set a real router and your own key.

## Limits, honestly

- **Tab-scoped.** Execution lives as long as the page does. There is no durable, scheduled or background work, which the profile excludes from the minimum.
- **BYOK only.** This deployment publishes no publisher-funded router, so a visitor without a key cannot run the graph. The runtime says so plainly instead of pretending to answer.
- **No MCP transport.** An MCP descriptor in a network is recognised and reported as an unavailable capability rather than being called; the minimum profile allows either MCP or registered site actions, and this site uses actions.
- **No coded-tool bundles.** The runtime does not download or execute publisher-supplied code.
- **Cross-site actions** are outside the minimum profile and are not implemented.
- **Peer discovery** is a direct URL only: there is no registry, no `.well-known` discovery, and no A2A card.

## Built for the Open Agentic Web Challenge

Written from scratch for the challenge (submission window closing 11 January 2027): the manifest, the network definition, the runtime, the site actions, the UI and the tests. It uses no code copied from the reference `nsDeploy` runtime; it implements the same published artifacts and observable behaviours. The design work it talks about is Abdelbast's own, and every piece in the catalogue is labelled as a self-initiated study rather than client work.

MIT licensed.
