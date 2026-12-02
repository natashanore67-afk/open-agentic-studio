# AgenticWeb Observatory (`open-agentic-studio`)

> **Live Open Agentic Website (GitHub Pages, HTTPS + CORS `*`)**: https://natashanore67-afk.github.io/open-agentic-studio/
> **Live Manifest (`100/100 Grade A+` MVP Profile 0.3)**: https://natashanore67-afk.github.io/open-agentic-studio/agent-manifest.json
> **Live Link Discovery**: https://natashanore67-afk.github.io/open-agentic-studio/.well-known/nsdeploy.json

Built for the **Cognizant Open Agentic Web Challenge** (Devpost — \$10,000 Cash Prize Pool, Deadline: Jan 11, 2027).

## What It Is

**AgenticWeb Observatory** is a self-hosting, zero-dependency **Open Agentic Website** conforming 100% to **Worldwide Agentic Web MVP Profile 0.3** (`cognizant-ai-labs/agentic-web`).

It combines three high-impact capabilities in a single static site (deployable on GitHub Pages / Cloudflare Pages with zero backend servers):

1. **MVP Profile 0.3 Conformance Auditor (`runtime/spec-auditor.mjs`)**: Paste any public CORS-enabled `agent-manifest.json` URL (including Cognizant's own `guesthouse_agentified` reference) to run 12 concrete conformance checks — schema structure, `front_man` resolution, cycle detection, declarative data-only enforcement, CORS verification, `peer_policy`, and deny-by-default `sly_data` checks — plus live SVG multi-agent topology visualization.
2. **Reusable Zero-Dependency Browser Runtime (`runtime/agentic-runtime.mjs`)**: Pre-validates networks before any model call, enforces explicit visitor consent modals prior to cross-network `peer_ref` execution, strips unapproved private context keys (`filterSlyData`), bounds delegation depth, and supports pluggable **BYOK** OpenAI-compatible routers (Mozilla Otari, OpenRouter, OpenAI, Local Ollama) alongside a **Built-in Deterministic Local Engine** so judges can verify every workflow instantly without an API key.
3. **Self-Verifying Dual-Network Reference**: Publishes `agent-manifest.json`, `.well-known/nsdeploy.json`, `links.json`, `agent-mcp.json`, and two resolved declarative JSON networks (`observatory_studio` + `peer_verifier`) demonstrating live consent-gated peer delegation in the browser.

## Local Quickstart & Automated Verification

```powershell
# 1. Run built-in Node 24 conformance & trust-boundary test suite (zero dependencies!)
node --test tests/conformance.test.mjs

# 2. Serve locally on http://127.0.0.1:8080 (with CORS enabled)
npx --yes http-server . -p 8080 --cors
```

## Static Deployment (Zero Cost)
Push this folder to GitHub Pages, Cloudflare Pages, or Netlify — no server-side agent runtime or publisher LLM key required.
