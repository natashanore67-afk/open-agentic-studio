import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditManifestAndNetwork } from '../runtime/spec-auditor.mjs';
import { OpenAgenticBrowserRuntime, filterSlyData } from '../runtime/agentic-runtime.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function loadJson(rel) {
  return JSON.parse(await fs.readFile(path.join(ROOT, rel), 'utf8'));
}

test('Self agent-manifest.json and observatory_studio network score 100/100 (A+) on MVP Profile 0.3', async () => {
  const manifest = await loadJson('agent-manifest.json');
  const network = await loadJson('networks/observatory_studio.network.json');
  const audit = auditManifestAndNetwork(manifest, network, {
    manifestUrl: './agent-manifest.json',
    corsHeader: '*',
  });
  assert.equal(audit.conformant, true);
  assert.equal(audit.failed, 0);
  assert.equal(audit.score, 100);
  assert.equal(audit.grade, 'A+');
  assert.ok(audit.topology.nodes.length >= 6);
});

test('Spec auditor rejects cyclic graphs, missing front_man, and wildcard sly_data leaks', () => {
  const badManifest = {
    brand: 'Broken Site',
    networks: [{ name: 'bad', front_man: 'missing_agent', hocon: './bad.json' }],
  };
  const badNetwork = {
    tools: [
      { name: 'a', tools: ['b'], allow: { to_downstream: { sly_data: ['*'] } } },
      { name: 'b', tools: ['a'], code: 'alert(1)' },
    ],
  };
  const audit = auditManifestAndNetwork(badManifest, badNetwork);
  assert.equal(audit.conformant, false);
  const failIds = new Set(audit.checks.filter((c) => c.status === 'fail').map((c) => c.id));
  assert.ok(failIds.has('network.front_exists'));
  assert.ok(failIds.has('network.acyclic'));
  assert.ok(failIds.has('network.data_only'));
  assert.ok(failIds.has('trust.private_context'));
});

test('filterSlyData enforces deny-by-default and blocks wildcard keys', () => {
  const raw = { target_manifest_url: 'https://example.org', visitor_secret_key: 'sk-secret', audit_scope: 'full' };
  const filtered = filterSlyData(raw, ['target_manifest_url', '*']);
  assert.deepEqual(filtered, { target_manifest_url: 'https://example.org' });
  assert.equal(filtered.visitor_secret_key, undefined);
});

test('Browser runtime enforces visitor consent gate (allow & fail-closed deny) and executes multi-agent delegation', async () => {
  const manifest = await loadJson('agent-manifest.json');
  const network = await loadJson('networks/observatory_studio.network.json');
  const peerNet = await loadJson('networks/peer_verifier.network.json');
  const traces = [];

  const rtDeny = new OpenAgenticBrowserRuntime({
    manifest,
    network,
    peerLoader: async () => peerNet,
    onTrace: (e) => traces.push(e),
    onConsentRequest: async () => false,
    siteActions: {
      'site.audit_manifest': async () => ({ ok: true, audit: { topology: { nodes: [], edges: [] }, brand: 'Self' }, summary: 'OK 100/100' }),
      'site.check_trust_boundary': async () => ({ ok: true, summary: 'Trust OK' }),
      'site.issue_attestation': async () => ({ ok: true, summary: 'Attested' }),
    },
  });

  const deniedRes = await rtDeny.run('Audit this site and delegate to peer_verifier for trust attestation.');
  assert.ok(traces.some((t) => t.type === 'consent_denied'));
  assert.ok(deniedRes.answer.includes('declined'));

  const allowTraces = [];
  const rtAllow = new OpenAgenticBrowserRuntime({
    manifest,
    network,
    peerLoader: async () => peerNet,
    onTrace: (e) => allowTraces.push(e),
    onConsentRequest: async () => true,
    siteActions: {
      'site.audit_manifest': async () => ({ ok: true, audit: { topology: { nodes: [], edges: [] }, brand: 'Self' }, summary: 'OK 100/100' }),
      'site.check_trust_boundary': async () => ({ ok: true, summary: 'Trust OK' }),
      'site.issue_attestation': async () => ({ ok: true, summary: 'Attested clean' }),
    },
  });

  const allowRes = await rtAllow.run('Audit this site and delegate to peer_verifier for trust attestation.');
  assert.ok(allowTraces.some((t) => t.type === 'consent_granted'));
  assert.ok(allowRes.answer.includes('Attested clean'));
});
