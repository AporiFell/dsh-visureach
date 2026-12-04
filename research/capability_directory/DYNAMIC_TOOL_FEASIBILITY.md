# DSH Dynamic Tool Feasibility Audit (`DYNAMIC_TOOL_FEASIBILITY.md`)

> Audited runtime: `@deepseek-ai/dsh@0.2.0-rc.2` (`@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-agent`, `@deepseek-ai/dsh-agent-loop`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-llm-deepseek`, `@deepseek-ai/dsh-llm-pi-ai`, `@deepseek-ai/dsh-mcp-client`, `@deepseek-ai/dsh-scope`) and repository runtime hosts (`video_observer_offline060/index.js`, `video_observer_offline060/mcp_stdio.js`, `research/stage18/index.mjs`, `research/capability_directory/index.mjs`).

---

## 1. Executive Conclusion

1. **DSH `ToolRuntime` genuinely supports per-agent/session dynamic tool registration and mid-conversation tool addition**, via Cordis context scoping (`exec.agent.ctx.tools.register(tool)` -> `ScopedLayers` + `tools/change` event -> `ReactLoopAgent` request assembly).
2. **However, dynamic loading is NOT universally transparent across every DSH LLM adapter or MCP host**:
   - `@deepseek-ai/dsh-llm-deepseek` supports mid-conversation tool changes (`mid-conversation-tool-changes-2026-07-01`, `toolUpdate: 'addition-only'` by default on `deepseek-flash`, plus `defer_loading: true` conversion).
   - `@deepseek-ai/dsh-llm-pi-ai` explicitly rejects `deferLoading` (`UNSUPPORTED_CONTENT`: `"Deferred tool loading is not supported yet"`).
   - Model routes without `toolUpdate` support trigger `startsSeries: true` prompt consolidation in `ReactLoopAgent`, breaking prefix cache on every tool-set change.
   - `video_observer_offline060/mcp_stdio.js` declares `capabilities: { tools: { listChanged: false } }`, and `@deepseek-ai/dsh-mcp-client` handles `listChanged.tools` at the global plugin level rather than per session.
3. **Engineering Decision**:
   - Keep **static tool registration with progressive tree disclosure (`disclosureMode: 'static'`) as the primary, dependency-free production/research baseline** (`video_observer_offline060/index.js`, `live_plugin.js`, `research/capability_directory/index.mjs`).
   - Provide **`disclosureMode: 'dynamic'` as an isolated, fallback-capable research candidate** in `research/capability_directory/index.mjs` that registers deferred tools into `exec.agent.ctx.tools` upon `observer_guide` expansion and falls back cleanly to `'static'` whenever `supportsDynamicRegistration === false` (or `exec.agent.ctx.tools` is unavailable).
   - Do **not** fork or rewrite `@deepseek-ai/dsh*`, and do **not** introduce an unverified universal proxy tool (`call_tool(name, args)`).

---

## 2. Mechanism-by-Mechanism Audit of DSH (`@deepseek-ai/dsh@0.2.0-rc.2`)

| Question | Actual SDK Support | Grounded Runtime Mechanism & Verified Limits |
| :--- | :--- | :--- |
| **Dynamic tool registration** | **Yes** | `ToolRuntime.register(def)` (in `@deepseek-ai/dsh-tools`) registers a tool on either the global layer or an agent-scoped layer via `ScopedLayers`, returning a disposer and emitting `tools/change`. |
| **Session-/agent-level tool-set variation** | **Yes** | `ReactLoopAgent` (`@deepseek-ai/dsh-agent-loop`) binds `this.scope = createScope(loopCtx, this); this.ctx = this.scope.ctx;` (`loopCtx` carries `inject: ['tools', ...]`). Calling `exec.agent.ctx.tools.register(tool)` registers into that agent/session's `ScopedLayers` bucket without leaking into other agents/sessions calling `tools.schemas(otherAgent)`. |
| **On-demand exposure / `deferLoading`** | **Partial (adapter-dependent)** | `ToolRuntime.schemaOf()` preserves `deferLoading: true` when explicitly set on a tool definition (`deferLoading?: true`). `@deepseek-ai/dsh-llm-deepseek` translates it to `defer_loading: true`, whereas `@deepseek-ai/dsh-llm-pi-ai` throws `UNSUPPORTED_CONTENT` (`"Deferred tool loading is not supported yet"`). Also, `@deepseek-ai/dsh-llm` `AgentLoop` baseline comparison docs note that deferred baseline tools remain deferred until a `tool-addition` delta block introduces them as a new tool name. |
| **Mid-conversation tool delta propagation** | **Model-route dependent** | `ReactLoopAgent.buildRequest` compares assembled `tools` against `session.requestHeader().tools` and emits `developer/message` blocks containing `tool-addition` / `tool-removal` via `projectToolUpdates` (`@deepseek-ai/dsh-llm`). If the route lacks `toolUpdate` support, the runtime forces `startsSeries: true` (full prompt consolidation), resetting KV prefix cache. `@deepseek-ai/dsh-llm-deepseek` enables `toolUpdate: 'addition-only'` by default on DeepSeek routes with beta header `mid-conversation-tool-changes-2026-07-01`. |
| **Direct invocation of newly discovered tools** | **Yes (only after real registration)** | `ToolRuntime.execute({ name, agent, ... })` resolves tools through `resolveTool(name, agent)` -> `layer(agent)`. Before registration in that agent's scope (or global scope), invoking a deferred tool fails deterministically with `ToolNotFoundError` (`code: 'UNKNOWN_TOOL'`). Returning tool names in `observer_guide` text alone does **not** grant invocation permission; `scopedTools.register(deferred)` is mandatory. |
| **PTC mode (`mode: 'ptc'`) interaction** | **Collapses schemas** | `ToolRuntime` collapses visible tools to `run_code` under `mode: 'ptc'`, altering how models invoke tools regardless of catalog structure. |
| **MCP stdio host (`video_observer_offline060/mcp_stdio.js`)** | **Static only** | `mcp_stdio.js` sets `capabilities: { tools: { listChanged: false } }`, exposes no `agent.ctx`, and collects a flat `tools` map at startup. `@deepseek-ai/dsh-mcp-client` listens to `notifications/tools/list_changed` only globally per MCP server connection, not per agent session. |

---

## 3. Architectural Tradeoffs & Selected Design

### Options Evaluated

1. **Option A — Static Tool Registration + Progressive Capability Directory (`disclosureMode: 'static'`, selected default)**
   - Registers all profile-permitted tools up front (keeping `video_open`, `observation_goal`, `delivery_request`, `source_resample`, etc. directly callable at turn 1), while stripping duplicated `GUIDE[tool][0]` prose from `tool.description` (`compactToolDescriptions: true`) and moving rich explanations, selection criteria, D1–D6 specs, limitations, and horizontal links into progressive `observer_guide`.
   - Zero dependency on host `toolUpdate` support, zero `UNSUPPORTED_CONTENT` risk on `dsh-llm-pi-ai`, zero MCP `listChanged` mismatch, and zero KV-cache resets from mid-conversation tool changes.
2. **Option B — Per-Session Dynamic Disclosure Candidate (`disclosureMode: 'dynamic'`, isolated research option)**
   - Registers only 8 core autonomous tools at startup (`video_open`, `observation_goal`, `observation_coverage`, `catalog_search`, `delivery_request`, `source_resample`, `evidence_list`, `observer_guide`) globally.
   - Holds remaining profile tools in a plugin-local `deferredTools` registry. When `observer_guide` is called with `{ capability }`, `{ tool }`, or `{ manifest: true }`, it registers matching deferred tools into `exec.agent.ctx.tools` for that session only.
   - Calls `resolveScopedTools(exec)` by directly checking `exec?.agent?.ctx?.tools` (relying on the parent `loopCtx` already injecting `'tools'` rather than calling `agentCtx.inject(...)`, avoiding leaked child Cordis fibers on repeated `observer_guide` calls).
   - If `supportsDynamicRegistration === false` or `navigationMode === 'A'`, automatically falls back to Option A (`_disclosureMode: 'static_fallback'`).
3. **Option C — Rejected: Universal Proxy Tool (`invoke_capability(name, args)`)**
   - Explicitly rejected per engineering constraints: hides typed JSON Schemas from DSH runtime validation (`ToolRuntime`), breaks `dsh-tools` observability/hooks, and couples unrelated measurements under a single untyped entry point.

---

## 4. Documented Limitations & Safety Boundaries

- **MCP stdio host cannot use dynamic session registration**: `mcp_stdio.js` must run in static mode (`disclosureMode: 'static'`); calling `disclosureMode: 'dynamic'` without `exec.agent.ctx.tools` annotates `disclosure_status: 'dynamic_registration_unavailable_in_host'` and keeps `deferred_tools` explicitly marked uncallable.
- **No model-layer execution without host support**: In `dsh-llm-pi-ai` or non-`toolUpdate` providers, dynamic registration either fails with `deferLoading` unsupported or triggers `startsSeries: true` prompt consolidation. Dynamic candidate is therefore gated behind `disclosureMode: 'dynamic'` and kept separate from Stage 18/Stage 19 reproduction defaults.
- **Deterministic verification status**: Both simulated `ScopedLayers` behavior and real `@deepseek-ai/dsh-tools` + `@deepseek-ai/dsh-scope` + `@deepseek-ai/cordis` `ToolRuntime` execution, `tools/change` event emission, `UNKNOWN_TOOL` pre-discovery denial, and Session-A / Session-B isolation were deterministically verified in `research/capability_directory/check.mjs` (no paid LLM calls executed).
