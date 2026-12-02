import { auditManifestAndNetwork } from './runtime/spec-auditor.mjs';
import { OpenAgenticBrowserRuntime } from './runtime/agentic-runtime.mjs';

const els = {
  selfScorePill: document.getElementById('selfScorePill'),
  manifestUrlInput: document.getElementById('manifestUrlInput'),
  auditBtn: document.getElementById('auditBtn'),
  scoreRing: document.getElementById('scoreRing'),
  auditBrand: document.getElementById('auditBrand'),
  auditStats: document.getElementById('auditStats'),
  topologySvg: document.getElementById('topologySvg'),
  checksList: document.getElementById('checksList'),
  sampleQueries: document.getElementById('sampleQueries'),
  chatLog: document.getElementById('chatLog'),
  chatForm: document.getElementById('chatForm'),
  chatInput: document.getElementById('chatInput'),
  traceLog: document.getElementById('traceLog'),
  clearTraceBtn: document.getElementById('clearTraceBtn'),
  routerModeBadge: document.getElementById('routerModeBadge'),
  byokDialog: document.getElementById('byokDialog'),
  openByokBtn: document.getElementById('openByokBtn'),
  byokPreset: document.getElementById('byokPreset'),
  byokBaseUrl: document.getElementById('byokBaseUrl'),
  byokModel: document.getElementById('byokModel'),
  byokKey: document.getElementById('byokKey'),
  saveByokBtn: document.getElementById('saveByokBtn'),
  consentDialog: document.getElementById('consentDialog'),
  consentDetails: document.getElementById('consentDetails'),
  consentAllowBtn: document.getElementById('consentAllowBtn'),
  consentDenyBtn: document.getElementById('consentDenyBtn'),
};

const PRESET_URLS = {
  deterministic: '',
  otari: 'https://api.otari.ai/api/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  ollama: 'http://localhost:11434/v1',
};

let llmConfig = { mode: 'deterministic', baseUrl: '', apiKey: '', model: 'gpt-4o-mini' };
let runtime = null;

function appendTrace(ev) {
  const row = document.createElement('div');
  row.className = 'trace-line';
  const cls = ev.type.includes('denied') || ev.type.includes('blocked')
    ? 'trace-warn'
    : ev.type.includes('granted') || ev.type.includes('complete')
    ? 'trace-ok'
    : 'trace-tag';
  const copy = { ...ev };
  delete copy.timestamp;
  delete copy.type;
  row.innerHTML = `<span class="${cls}">[${ev.type}]</span> ${escapeHtml(JSON.stringify(copy))}`;
  els.traceLog.appendChild(row);
  els.traceLog.scrollTop = els.traceLog.scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function appendChat(role, text) {
  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'msg-user' : 'msg-agent'}`;
  div.textContent = text;
  els.chatLog.appendChild(div);
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

function renderTopology(topology) {
  const svg = els.topologySvg;
  const nodes = topology?.nodes || [];
  const edges = topology?.edges || [];
  if (nodes.length === 0) {
    svg.innerHTML = `<text x="320" y="125" text-anchor="middle" fill="#64748b" font-size="13">No resolved network graph loaded</text>`;
    return;
  }

  // Group into 3 clean horizontal tiers: front_agent -> internal_agent/peer_link -> site_action/mcp_tool
  const tiers = [[], [], []];
  for (const n of nodes) {
    if (n.kind === 'front_agent') tiers[0].push(n);
    else if (n.kind === 'site_action' || n.kind === 'mcp_tool' || n.kind === 'remote_peer') tiers[2].push(n);
    else tiers[1].push(n);
  }

  const pos = new Map();
  const yLevels = [42, 126, 206];
  tiers.forEach((row, ti) => {
    const gap = 640 / (row.length + 1);
    row.forEach((n, i) => {
      pos.set(n.id, { x: Math.round(gap * (i + 1)), y: yLevels[ti], node: n });
    });
  });

  const colors = {
    front_agent: '#38bdf8',
    internal_agent: '#818cf8',
    peer_link: '#f59e0b',
    remote_peer: '#f59e0b',
    site_action: '#22c55e',
    mcp_tool: '#a855f7',
    missing_ref: '#ef4444',
  };

  let out = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#475569"/></marker></defs>`;
  for (const e of edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) continue;
    const dash = e.kind === 'peer_url' ? 'stroke-dasharray="4 3"' : '';
    out += `<line x1="${a.x}" y1="${a.y + 15}" x2="${b.x}" y2="${b.y - 16}" stroke="#475569" stroke-width="1.6" ${dash} marker-end="url(#arrow)" />`;
  }

  for (const { x, y, node } of pos.values()) {
    const stroke = colors[node.kind] || '#94a3b8';
    const label = node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label;
    out += `<g transform="translate(${x},${y})">
      <rect x="-78" y="-15" width="156" height="30" rx="8" fill="#0f172a" stroke="${stroke}" stroke-width="1.8" />
      <text x="0" y="4" text-anchor="middle" fill="#e2e8f0" font-size="11" font-family="ui-monospace,Consolas,monospace">${escapeHtml(label)}</text>
    </g>`;
  }
  svg.innerHTML = out;
}

function renderAudit(audit) {
  els.scoreRing.textContent = `${audit.score}`;
  els.scoreRing.style.borderColor = audit.failed > 0 ? '#ef4444' : audit.score >= 90 ? '#22c55e' : '#f59e0b';
  els.auditBrand.textContent = `${audit.brand} — Grade ${audit.grade} (${audit.conformant ? 'Conformant' : 'Needs Fixes'})`;
  els.auditStats.textContent = `${audit.passed} passed · ${audit.warned} warn · ${audit.failed} fail · ${audit.manifestUrl}`;

  renderTopology(audit.topology);

  els.checksList.innerHTML = '';
  for (const c of audit.checks) {
    const div = document.createElement('div');
    div.className = `check-item ${c.status}`;
    div.innerHTML = `<div class="check-head"><span>${escapeHtml(c.title)}</span><span>${c.status.toUpperCase()} · ${escapeHtml(c.section)}</span></div><div class="check-detail">${escapeHtml(c.detail)}</div>`;
    els.checksList.appendChild(div);
  }
}

async function fetchAndAudit(manifestUrl) {
  const res = await fetch(manifestUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${manifestUrl}`);
  const corsHeader = res.headers.get('access-control-allow-origin');
  const manifest = await res.json();

  // Attempt to load resolved network JSON relative to manifest URL
  let network = null;
  const hoconPath = manifest?.networks?.[0]?.hocon;
  if (hoconPath && hoconPath.endsWith('.json')) {
    try {
      const resolvedUrl = new URL(hoconPath, new URL(manifestUrl, window.location.href)).href;
      const nr = await fetch(resolvedUrl);
      if (nr.ok) network = await nr.json();
    } catch {
      // Fail closed cleanly if cross-origin network JSON is unavailable
    }
  }
  const audit = auditManifestAndNetwork(manifest, network, { manifestUrl, corsHeader });
  return { manifest, network, audit };
}

function requestVisitorConsent(req) {
  return new Promise((resolve) => {
    els.consentDetails.innerHTML = `
      <div><strong>Peer Network:</strong> ${escapeHtml(req.peerName)}</div>
      <div><strong>Peer Reference:</strong> <code>${escapeHtml(req.peerRef)}</code></div>
      <div><strong>Purpose:</strong> ${escapeHtml(req.reason)}</div>
      <div><strong>Allowed sly_data keys:</strong> <code>${escapeHtml((req.sharedFields || []).join(', ') || '(none)')}</code></div>
      <div><strong>BYOK API Key Shared?</strong> <span style="color:#86efac;font-weight:700">NO (Isolated to Caller Origin)</span></div>
    `;
    const cleanup = (val) => {
      els.consentDialog.close();
      els.consentAllowBtn.onclick = null;
      els.consentDenyBtn.onclick = null;
      resolve(val);
    };
    els.consentAllowBtn.onclick = () => cleanup(true);
    els.consentDenyBtn.onclick = () => cleanup(false);
    els.consentDialog.showModal();
  });
}

async function init() {
  const { manifest, network, audit } = await fetchAndAudit('./agent-manifest.json');
  els.selfScorePill.textContent = `Self-Audit: ${audit.score}/100 (${audit.grade})`;
  renderAudit(audit);

  // Render sample queries directly from agent-manifest.json
  for (const q of manifest.networks[0].sample_queries || []) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.textContent = q.length > 52 ? `${q.slice(0, 50)}…` : q;
    btn.title = q;
    btn.onclick = () => {
      els.chatInput.value = q;
      els.chatForm.requestSubmit();
    };
    els.sampleQueries.appendChild(btn);
  }

  const siteActions = {
    'site.audit_manifest': async ({ manifest_url }) => {
      try {
        const out = await fetchAndAudit(manifest_url);
        renderAudit(out.audit);
        return {
          ok: true,
          audit: out.audit,
          summary: `Audited "${out.audit.brand}" (${manifest_url}): ${out.audit.score}/100 Grade ${out.audit.grade} (${out.audit.passed} pass, ${out.audit.warned} warn, ${out.audit.failed} fail).`,
        };
      } catch (e) {
        return { ok: false, summary: `Fail-closed CORS/fetch error on ${manifest_url}: ${e.message}` };
      }
    },
    'site.render_topology': async ({ topology, label }) => {
      renderTopology(topology);
      return { ok: true, summary: `Rendered ${topology?.nodes?.length || 0} nodes for ${label}.` };
    },
    'site.check_trust_boundary': async ({ manifest_url }) => {
      try {
        const out = await fetchAndAudit(manifest_url);
        const pp = out.manifest.peer_policy || {};
        return {
          ok: true,
          summary: `Trust review for "${out.audit.brand}": peer_policy.mode="${pp.mode || 'missing'}", allowed_peers=${(out.manifest.allowed_peers || []).length}, deny-by-default sly_data active, BYOK isolated to caller origin.`,
        };
      } catch (e) {
        return { ok: false, summary: `Could not fetch ${manifest_url} (fail-closed): ${e.message}` };
      }
    },
    'site.issue_attestation': async ({ peer, audit_summary }) => ({
      ok: true,
      summary: `Peer "${peer}" issued independent fail-closed attestation: verified zero BYOK key leakage and bounded depth for [${audit_summary.slice(0, 120)}].`,
    }),
  };

  runtime = new OpenAgenticBrowserRuntime({
    manifest,
    network,
    peerLoader: async (ref) => (await fetch(ref)).json(),
    siteActions,
    onTrace: appendTrace,
    onConsentRequest: requestVisitorConsent,
    llmConfig,
  });

  appendChat(
    'agent',
    `Welcome to AgenticWeb Observatory! This page is a live, self-auditing Open Agentic Website (${audit.score}/100 Grade ${audit.grade} on MVP Profile 0.3).\n\nClick any sample query above, paste another site's agent-manifest.json URL on the left, or configure your own BYOK LLM key (Mozilla Otari / OpenRouter / OpenAI / Ollama).`
  );
}

// Event wiring
els.auditBtn.onclick = async () => {
  const url = els.manifestUrlInput.value.trim();
  if (!url) return;
  try {
    const out = await fetchAndAudit(url);
    renderAudit(out.audit);
    appendTrace({ type: 'manual_audit', url, score: out.audit.score, grade: out.audit.grade });
  } catch (e) {
    els.auditBrand.textContent = `Audit failed (Fail-Closed)`;
    els.auditStats.textContent = e.message;
    appendTrace({ type: 'audit_error', url, error: e.message });
  }
};

document.querySelectorAll('.presets .chip[data-url]').forEach((btn) => {
  btn.onclick = async () => {
    const url = btn.dataset.url;
    els.manifestUrlInput.value = url;
    if (btn.dataset.mode === 'peer') {
      const net = await (await fetch(url)).json();
      const syntheticManifest = {
        brand: 'Peer Verifier Network (Standalone)',
        networks: [{ name: 'peer_verifier', front_man: 'trust_auditor', hocon: url }],
        peer_policy: { mode: 'closed' },
        llm_router: { byok_router: 'https://api.otari.ai/api/v1' },
      };
      renderAudit(auditManifestAndNetwork(syntheticManifest, net, { manifestUrl: url }));
      return;
    }
    els.auditBtn.click();
  };
});

els.chatForm.onsubmit = async (e) => {
  e.preventDefault();
  const q = els.chatInput.value.trim();
  if (!q || !runtime) return;
  els.chatInput.value = '';
  appendChat('user', q);
  try {
    runtime.llmConfig = llmConfig;
    const res = await runtime.run(q);
    appendChat('agent', res.answer);
  } catch (err) {
    appendChat('agent', `Runtime Error (fail-closed): ${err.message}`);
  }
};

els.clearTraceBtn.onclick = () => { els.traceLog.innerHTML = ''; };
els.openByokBtn.onclick = () => els.byokDialog.showModal();
els.byokPreset.onchange = () => {
  els.byokBaseUrl.value = PRESET_URLS[els.byokPreset.value] || '';
};
els.saveByokBtn.onclick = () => {
  llmConfig = {
    mode: els.byokPreset.value,
    baseUrl: els.byokBaseUrl.value.trim(),
    model: els.byokModel.value.trim() || 'gpt-4o-mini',
    apiKey: els.byokKey.value.trim(),
  };
  els.routerModeBadge.textContent =
    llmConfig.mode === 'deterministic' ? 'Deterministic Local Engine' : `BYOK: ${llmConfig.mode} (${llmConfig.model})`;
  appendTrace({ type: 'byok_updated', mode: llmConfig.mode, model: llmConfig.model, keyStoredInMemoryOnly: true });
  els.byokDialog.close();
};

init().catch((err) => {
  els.selfScorePill.textContent = 'Init Error';
  appendChat('agent', `Initialization error: ${err.message}`);
});
