/**
 * Worldwide Agentic Web MVP Profile 0.3 Conformance Auditor
 * Zero-dependency ES module usable in both browsers and Node.js.
 */

export function buildTopology(network, frontMan) {
  const tools = Array.isArray(network?.tools) ? network.tools : [];
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const nodes = [];
  const edges = [];
  const seenNodes = new Set();

  for (const t of tools) {
    if (!t?.name) continue;
    const kind = t.name === frontMan ? 'front_agent' : t.peer_ref ? 'peer_link' : 'internal_agent';
    nodes.push({
      id: t.name,
      label: t.name,
      kind,
      description: t.function?.description || '',
      requireConsent: Boolean(t.require_consent || t.peer_ref),
    });
    seenNodes.add(t.name);
  }

  for (const t of tools) {
    if (!t?.name || !Array.isArray(t.tools)) continue;
    for (const ref of t.tools) {
      if (typeof ref === 'string') {
        const isUrl = /^https?:\/\//i.test(ref);
        if (!seenNodes.has(ref)) {
          nodes.push({
            id: ref,
            label: isUrl ? new URL(ref).hostname : ref,
            kind: isUrl ? 'remote_peer' : toolMap.has(ref) ? 'internal_agent' : 'missing_ref',
            description: isUrl ? ref : 'Unresolved reference',
            requireConsent: isUrl,
          });
          seenNodes.add(ref);
        }
        edges.push({ from: t.name, to: ref, kind: isUrl ? 'peer_url' : 'delegate' });
      } else if (ref && typeof ref === 'object') {
        const id = ref.site_action || ref.url || 'external_tool';
        const kind = ref.site_action ? 'site_action' : 'mcp_tool';
        if (!seenNodes.has(id)) {
          nodes.push({
            id,
            label: ref.site_action || `MCP: ${ref.url}`,
            kind,
            description: ref.tools ? `Allowed MCP tools: ${ref.tools.join(', ')}` : 'Registered browser-local WebMCP action',
            requireConsent: false,
          });
          seenNodes.add(id);
        }
        edges.push({ from: t.name, to: id, kind });
      }
    }
  }

  return { nodes, edges };
}

function detectCycle(tools) {
  const adj = new Map();
  for (const t of tools) {
    if (!t?.name) continue;
    const refs = (Array.isArray(t.tools) ? t.tools : []).filter((r) => typeof r === 'string' && !/^https?:\/\//i.test(r));
    adj.set(t.name, refs);
  }

  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const cyclePath = [];

  function dfs(node, stack) {
    state.set(node, 1);
    for (const next of adj.get(node) || []) {
      if (!adj.has(next)) continue;
      if (state.get(next) === 1) {
        const idx = stack.indexOf(next);
        cyclePath.push(...stack.slice(idx), next);
        return true;
      }
      if (!state.get(next) && dfs(next, [...stack, next])) return true;
    }
    state.set(node, 2);
    return false;
  }

  for (const name of adj.keys()) {
    if (!state.get(name) && dfs(name, [name])) {
      return cyclePath;
    }
  }
  return null;
}

export function auditManifestAndNetwork(manifest, network = null, context = {}) {
  const checks = [];
  const add = (id, section, status, title, detail) => checks.push({ id, section, status, title, detail });

  // 1. Manifest root structure
  const hasNetworks = Array.isArray(manifest?.networks) && manifest.networks.length > 0;
  add(
    'manifest.networks',
    '§1 Web Publication',
    hasNetworks ? 'pass' : 'fail',
    'Public agent-manifest.json declares at least one network',
    hasNetworks
      ? `Found ${manifest.networks.length} published network(s): ${manifest.networks.map((n) => n.name).join(', ')}.`
      : 'Manifest is missing a non-empty `networks` array.'
  );

  const primaryNet = hasNetworks ? manifest.networks[0] : null;
  const hasFrontDecl = Boolean(primaryNet?.name && primaryNet?.front_man && primaryNet?.hocon);
  add(
    'manifest.front_man',
    '§1 Web Publication',
    hasFrontDecl ? 'pass' : 'fail',
    'Primary network declares name, front_man, and resolved artifact path',
    hasFrontDecl
      ? `Network "${primaryNet.name}" -> front_man="${primaryNet.front_man}", artifact="${primaryNet.hocon}".`
      : 'Primary network entry must include `name`, `front_man`, and `hocon`.'
  );

  // 2. Pluggable Inference / BYOK
  const hasByok = Boolean(manifest?.llm_router?.byok_router || manifest?.llm_router?.base_url);
  add(
    'inference.byok',
    '§1 Pluggable Inference',
    hasByok ? 'pass' : 'warn',
    'Manifest advertises pluggable LLM router / BYOK endpoint',
    hasByok
      ? `Router configured: base_url="${manifest.llm_router.base_url || ''}", byok_router="${manifest.llm_router.byok_router || ''}".`
      : 'No `llm_router` metadata declared; visitors may not know default or BYOK router endpoints.'
  );

  // 3. Peer policy & trust boundary
  const hasPeerPolicy = Boolean(manifest?.peer_policy && typeof manifest.peer_policy === 'object');
  const closedOrConsent =
    manifest?.peer_policy?.mode === 'closed' ||
    manifest?.peer_policy?.mode === 'allowlist_with_consent' ||
    manifest?.peer_policy?.require_visitor_consent === true;
  add(
    'trust.peer_policy',
    '§1 Trust Boundary',
    hasPeerPolicy && closedOrConsent ? 'pass' : hasPeerPolicy ? 'warn' : 'fail',
    'Explicit peer_policy governs cross-origin agent loading',
    hasPeerPolicy
      ? `mode="${manifest.peer_policy.mode || 'unspecified'}", allowed_peers=${(manifest.allowed_peers || []).length}.`
      : 'Missing `peer_policy` object; fail-closed cross-origin peer rules should be explicitly declared.'
  );

  // 4. Linking metadata (nsdeploy-link/v1)
  const hasLinking = manifest?.linking?.protocol === 'nsdeploy-link/v1' && Array.isArray(manifest?.linking?.exports);
  add(
    'publication.linking',
    '§1 Web Publication',
    hasLinking ? 'pass' : 'warn',
    'Discovery linking metadata follows nsdeploy-link/v1',
    hasLinking
      ? `Exports ${manifest.linking.exports.length} network alias(es); link_updates="${manifest.linking.link_updates?.mode || 'unspecified'}".`
      : 'Optional `linking` block (`nsdeploy-link/v1`) not found; peer discovery may rely on direct URLs only.'
  );

  // 5. CORS readiness
  if (context.corsHeader !== undefined) {
    const corsOk = Boolean(context.corsHeader);
    add(
      'publication.cors',
      '§1 Web Publication',
      corsOk ? 'pass' : 'warn',
      'Cross-origin CORS header permits browser-to-browser loading',
      corsOk
        ? `Access-Control-Allow-Origin: ${context.corsHeader}`
        : 'Response did not expose Access-Control-Allow-Origin header (same-origin local fetches may omit it).'
    );
  }

  // 6-11. Resolved network graph checks (when provided)
  let topology = { nodes: [], edges: [] };
  if (network && Array.isArray(network.tools)) {
    const tools = network.tools;
    const names = tools.map((t) => t?.name).filter(Boolean);
    const uniqueNames = new Set(names);

    add(
      'network.unique_names',
      '§3.1 Parse & Validate',
      uniqueNames.size === names.length && names.length > 0 ? 'pass' : 'fail',
      'All agent/tool definitions have unique non-empty names',
      uniqueNames.size === names.length
        ? `${names.length} unique tool/agent node(s) validated.`
        : 'Duplicate or missing agent names detected in resolved network `tools[]`.'
    );

    const frontExists = primaryNet?.front_man ? uniqueNames.has(primaryNet.front_man) : false;
    add(
      'network.front_exists',
      '§3.1 Parse & Validate',
      frontExists ? 'pass' : 'fail',
      'Declared front_man exists in resolved network tools[]',
      frontExists
        ? `Front agent "${primaryNet.front_man}" resolved cleanly.`
        : `Front agent "${primaryNet?.front_man || '(none)'}" not found in network tools[].`
    );

    // Dangling references
    const dangling = [];
    for (const t of tools) {
      for (const ref of Array.isArray(t.tools) ? t.tools : []) {
        if (typeof ref === 'string' && !/^https?:\/\//i.test(ref) && !uniqueNames.has(ref)) {
          dangling.push(`${t.name} -> ${ref}`);
        }
      }
    }
    add(
      'network.ref_integrity',
      '§3.1 Parse & Validate',
      dangling.length === 0 ? 'pass' : 'fail',
      'No dangling internal agent references',
      dangling.length === 0 ? 'All internal delegation references resolve cleanly.' : `Dangling references: ${dangling.join(', ')}`
    );

    // Cycle check
    const cycle = detectCycle(tools);
    add(
      'network.acyclic',
      '§3.1 Trust & Safety',
      !cycle ? 'pass' : 'fail',
      'Internal delegation graph is acyclic (bounded execution)',
      !cycle ? 'DFS verified zero delegation cycles.' : `Cycle detected: ${cycle.join(' -> ')}`
    );

    // Data-only portability check
    const hasInlineCode = tools.some((t) => typeof t.code === 'string' || typeof t.eval === 'string' || typeof t.script === 'string');
    add(
      'network.data_only',
      '§2.2 Portable Data Profile',
      !hasInlineCode ? 'pass' : 'fail',
      'Resolved network is declarative data-only (no inline executable scripts)',
      !hasInlineCode
        ? 'All nodes use declarative instructions, JSON schemas, peer refs, or typed site/MCP actions.'
        : 'Executable code fields found inside network JSON; violates MVP §2.2 portable data profile.'
    );

    // Invocation schemas
    const missingDesc = tools.filter((t) => !t?.function?.description).map((t) => t.name);
    add(
      'network.schemas',
      '§2.1 Invocation Schemas',
      missingDesc.length === 0 ? 'pass' : 'warn',
      'Callable agents expose descriptive function schemas',
      missingDesc.length === 0
        ? 'Every agent node includes a callable `function.description` schema.'
        : `Missing function.description on: ${missingDesc.join(', ')}`
    );

    // Private context deny-by-default check
    const wildcardLeak = tools.some(
      (t) =>
        t?.allow?.to_downstream?.sly_data === '*' ||
        (Array.isArray(t?.allow?.to_downstream?.sly_data) && t.allow.to_downstream.sly_data.includes('*'))
    );
    add(
      'trust.private_context',
      '§2.1 Private Context Rules',
      !wildcardLeak ? 'pass' : 'fail',
      'Private context (sly_data) avoids wildcard forwarding across boundaries',
      !wildcardLeak
        ? 'No wildcard sly_data forwarding detected; deny-by-default boundary respected.'
        : 'Wildcard `*` found in allow.to_downstream.sly_data; violates deny-by-default private context rule.'
    );

    topology = buildTopology(network, primaryNet?.front_man);
  } else {
    add(
      'network.loaded',
      '§2.2 Portable Data Profile',
      'warn',
      'Resolved network JSON loaded for deep graph audit',
      'Manifest audited standalone; load the referenced `hocon`/`.network.json` file to verify full graph integrity.'
    );
  }

  const passed = checks.filter((c) => c.status === 'pass').length;
  const warned = checks.filter((c) => c.status === 'warn').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  const score = Math.round(((passed + warned * 0.5) / Math.max(1, checks.length)) * 100);
  const grade = failed > 0 ? (score >= 70 ? 'B-' : 'C') : score >= 95 ? 'A+' : score >= 85 ? 'A' : 'B+';

  return {
    specProfile: 'worldwide-agentic-web-mvp/0.3',
    manifestUrl: context.manifestUrl || '(inline)',
    brand: manifest?.brand || '(unnamed site)',
    score,
    grade,
    passed,
    warned,
    failed,
    conformant: failed === 0,
    checks,
    topology,
  };
}
