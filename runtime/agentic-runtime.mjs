/**
 * Zero-dependency In-Browser Runtime for Worldwide Agentic Web MVP Profile 0.3
 * Enforces:
 *   1. Pre-execution structural & safety validation (fail-closed)
 *   2. Visitor consent gate before cross-network peer execution
 *   3. Deny-by-default private context (`sly_data`) filtering
 *   4. Bounded delegation depth
 *   5. Pluggable BYOK OpenAI-compatible router OR zero-key deterministic local engine
 */

import { auditManifestAndNetwork } from './spec-auditor.mjs';

export function filterSlyData(slyData = {}, allowList = []) {
  if (!Array.isArray(allowList) || allowList.length === 0) return {};
  const out = {};
  for (const key of allowList) {
    if (key !== '*' && Object.prototype.hasOwnProperty.call(slyData, key)) {
      out[key] = slyData[key];
    }
  }
  return out;
}

export class OpenAgenticBrowserRuntime {
  constructor({
    manifest,
    network,
    peerLoader = null,
    siteActions = {},
    onTrace = () => {},
    onConsentRequest = async () => true,
    maxDepth = 4,
    llmConfig = { mode: 'deterministic', baseUrl: '', apiKey: '', model: 'gpt-4o-mini' },
  }) {
    this.manifest = manifest;
    this.network = network;
    this.peerLoader = peerLoader;
    this.siteActions = siteActions;
    this.onTrace = onTrace;
    this.onConsentRequest = onConsentRequest;
    this.maxDepth = maxDepth;
    this.llmConfig = llmConfig;

    // MVP Spec §3.1: Parse and validate BEFORE any model call
    this.audit = auditManifestAndNetwork(manifest, network);
    if (!this.audit.conformant) {
      const fails = this.audit.checks.filter((c) => c.status === 'fail').map((c) => `${c.id}: ${c.detail}`);
      throw new Error(`Network failed MVP 0.3 pre-execution validation:\n- ${fails.join('\n- ')}`);
    }

    this.frontMan = manifest.networks[0].front_man;
    this.toolMap = new Map(network.tools.map((t) => [t.name, t]));
  }

  emit(type, payload) {
    this.onTrace({ timestamp: new Date().toISOString(), type, ...payload });
  }

  async invokeSiteAction(actionName, args) {
    const handler = this.siteActions[actionName];
    if (!handler) {
      this.emit('action_denied', { action: actionName, reason: 'Unregistered site action (fail-closed)' });
      return { ok: false, error: `Site action "${actionName}" is not registered.` };
    }
    this.emit('site_action', { action: actionName, args });
    const result = await handler(args);
    this.emit('site_action_result', { action: actionName, summary: result.summary || 'Completed' });
    return result;
  }

  async callByokLlm(systemPrompt, userPrompt) {
    const { baseUrl, apiKey, model } = this.llmConfig;
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`BYOK LLM router HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '(empty LLM response)';
  }

  async run(inquiry, { slyData = {}, depth = 0 } = {}) {
    if (depth > this.maxDepth) {
      this.emit('depth_blocked', { depth, maxDepth: this.maxDepth });
      throw new Error(`Execution blocked: delegation depth ${depth} exceeds maxDepth=${this.maxDepth}.`);
    }

    const front = this.toolMap.get(this.frontMan);
    this.emit('agent_start', { agent: front.name, depth, inquiry });

    // Extract URL if visitor supplied one
    const urlMatch = inquiry.match(/https?:\/\/[^\s"']+/i);
    const targetUrl =
      urlMatch?.[0] ||
      (/tidewhistle|guesthouse/i.test(inquiry)
        ? 'https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/main/examples/guesthouse_agentified/agent-manifest.json'
        : slyData.target_manifest_url || './agent-manifest.json');

    const wantsAudit = /audit|spec|manifest|inspect|tidewhistle|guesthouse|check/i.test(inquiry) || Boolean(urlMatch);
    const wantsTrust = /trust|security|byok|key|cors|private|sly_data|peer|consent/i.test(inquiry);
    const wantsPeer = /peer|delegate|attest|second|verifier/i.test(inquiry);

    // Filter sly_data strictly using front agent's allowlist
    const downstreamSly = filterSlyData(
      { ...slyData, target_manifest_url: targetUrl, visitor_secret_key: 'NEVER_FORWARDED' },
      front.allow?.to_downstream?.sly_data || []
    );
    this.emit('sly_data_filtered', {
      agent: front.name,
      forwardedKeys: Object.keys(downstreamSly),
      strippedPrivateKeys: ['visitor_secret_key'],
    });

    const collected = [];

    // 1. Delegate to spec_conformance_auditor if relevant
    if (wantsAudit && this.toolMap.has('spec_conformance_auditor')) {
      this.emit('delegate', { from: front.name, to: 'spec_conformance_auditor', depth: depth + 1, targetUrl });
      const res = await this.invokeSiteAction('site.audit_manifest', { manifest_url: targetUrl });
      collected.push({ agent: 'spec_conformance_auditor', result: res });
      if (res.ok && this.siteActions['site.render_topology']) {
        await this.invokeSiteAction('site.render_topology', { topology: res.audit.topology, label: res.audit.brand });
      }
    }

    // 2. Delegate to trust_boundary_reviewer if relevant
    if ((wantsTrust || !wantsAudit) && this.toolMap.has('trust_boundary_reviewer')) {
      this.emit('delegate', { from: front.name, to: 'trust_boundary_reviewer', depth: depth + 1, targetUrl });
      const res = await this.invokeSiteAction('site.check_trust_boundary', { manifest_url: targetUrl });
      collected.push({ agent: 'trust_boundary_reviewer', result: res });
    }

    // 3. Cross-network peer delegation with mandatory Visitor Consent Gate
    if (wantsPeer && this.toolMap.has('peer_verifier')) {
      const peerNode = this.toolMap.get('peer_verifier');
      this.emit('consent_requested', {
        from: front.name,
        peer: peerNode.name,
        peerRef: peerNode.peer_ref,
        sharedKeys: Object.keys(downstreamSly),
      });
      const approved = await this.onConsentRequest({
        peerName: peerNode.name,
        peerRef: peerNode.peer_ref,
        reason: 'Cross-network second-opinion trust attestation (no API keys or private visitor data shared).',
        sharedFields: Object.keys(downstreamSly),
      });

      if (!approved) {
        this.emit('consent_denied', { peer: peerNode.name });
        collected.push({
          agent: peerNode.name,
          result: { ok: false, summary: 'Visitor declined cross-network peer consent; execution failed closed cleanly.' },
        });
      } else {
        this.emit('consent_granted', { peer: peerNode.name, depth: depth + 1 });
        let peerNetwork = null;
        if (this.peerLoader) peerNetwork = await this.peerLoader(peerNode.peer_ref);
        const attRes = await this.invokeSiteAction('site.issue_attestation', {
          peer: peerNetwork?.metadata?.name || 'peer_verifier',
          audit_summary: collected.map((c) => c.result?.summary || '').join(' | ') || `Checked ${targetUrl}`,
        });
        collected.push({ agent: 'peer_verifier -> trust_auditor', result: attRes });
      }
    }

    // Synthesize final answer (either via visitor BYOK LLM router or deterministic local synthesizer)
    let answer = '';
    if (this.llmConfig.mode !== 'deterministic' && this.llmConfig.baseUrl) {
      this.emit('llm_call', { provider: this.llmConfig.mode, model: this.llmConfig.model, byokIsolated: true });
      const groundedContext = JSON.stringify(collected, null, 2).slice(0, 6000);
      answer = await this.callByokLlm(
        `${front.instructions}\nUse ONLY the grounded browser runtime tool outputs below. Be concise and technical.`,
        `User inquiry: ${inquiry}\n\nGrounded runtime outputs:\n${groundedContext}`
      );
    } else {
      const lines = [`**AgenticWeb Observatory (\`${front.name}\`) — Grounded Browser Execution Report**`, ''];
      for (const item of collected) {
        lines.push(`- **${item.agent}**: ${item.result?.summary || JSON.stringify(item.result)}`);
      }
      if (collected.length === 0) {
        lines.push(
          `- Inspected local manifest \`${this.manifest.brand}\` (${this.audit.score}/100, grade **${this.audit.grade}**). Ask me to audit any public \`agent-manifest.json\` URL, inspect the Tidewhistle reference manifest, or run a consent-gated peer verification.`
        );
      }
      lines.push(
        '',
        `_Trust boundary: BYOK credentials remain isolated in caller browser memory; deny-by-default \`sly_data\` stripped unapproved private fields._`
      );
      answer = lines.join('\n');
    }

    this.emit('agent_complete', { agent: front.name, depth });
    return { answer, collected, audit: this.audit };
  }
}
