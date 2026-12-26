# pi-model-roles

Choose which models can be your **Main**, **Implementer**, **Worker**, **Second opinion** or **Council**. Keep an expensive model available for review without putting it in your routine work pool. A standalone Pi extension; no other plugin, provider account or model call is needed to edit a profile.

```sh
pi install git:github.com/asx8678/pi-model-roles
# Or try a checkout for one session:
pi -e ./pi-model-roles
```

## Set up once

1. Use Pi's `/scoped-models` to choose your shortlist. With no scope the editor lists available chat models. Existing assignments outside the list are marked ×; you can remove them.
2. Open `/model-roles`. Turn on **Main** for at least one model you use to chat. Select any additional roles independently. A row with no roles is not saved.
3. For a premium reviewer, check only **Council**. OpenRouter rows start at premium, escalation, one request per grant. Use **Enter** to change those defaults. They do not grant access or authorize any charge.
4. Press **s** to review and confirm the global change. The default **automatic** setting authorizes scoped, tool-free reviews in cooperating extensions now and on future trusted Pi starts. The picker distinguishes the saved mode from a proposed change marked **on save**. Press **A** before saving to choose **manual** approval instead. `/model-roles status` displays the active policy. Use **Tab** to duplicate, switch or delete a profile, then save.

Already have a profile? Save it once to adopt the new default. Earlier preferences alone are not authorization. To skip `/intent-workers enable`, you also need a Fabric Intent worker extension that supports `reviewAuthorization`. Updating this picker alone does not enable older consumers. The default limits are 4 parallel assignments, 15 provider attempts and 2 council rounds per task. Provider charges may apply. Saving does not send anything, authorize additional spending, or grant access to private data.

| Keys | Action |
| --- | --- |
| ↑ ↓ / PgUp PgDn | Select a model |
| ← → / Space | Choose a role / toggle it |
| Enter | Edit activation, cost tier, thinking, output and request limits |
| / | Filter by provider or model; blank clears |
| A | Toggle automatic / manual review authorization for this profile |
| Tab | Manage profiles |
| s or Ctrl+S / Esc | Confirm save / discard all edits |

The model key is the exact `provider/id`, including nested IDs such as `openrouter/vendor/model`. New models get no roles. A profile applies across projects in the current Pi agent directory. Edits are saved by atomic rename to `model-roles.json` there (normally `~/.pi/agent/`), not in the workspace. Concurrent or invalid edits are rejected. If a crash leaves `model-roles.json.lock`, check for other saving Pi instances before removing that lock. Back up and move the JSON file out of the agent directory to return to unconfigured behavior.

## Enforcement boundaries

Before the first save the extension does not restrict Pi. Afterward it guards **new prompts that pass through Pi's input hook**, compaction requests and cache warming for models without Main or with disabled activation. It does not change Pi's active model, hide `/model` choices or intercept every provider call. It cannot retract in-flight work, govern other extensions' direct calls, or guarantee a billing cap. Use provider-side limits or separate credentials for hard spending boundaries.

Other roles are permissions for cooperating consumers, not new tool access. Consumers must enforce roles, current scope, activation and limits at dispatch. A confirmed `reviewAuthorization` covers only tool-free reviews on assigned scoped routes in trusted interactive Pi sessions. It never grants permission to edit, use tools or switch Main. A consumer without implementation support should ignore Implementer, not reinterpret it as Worker. A one-shot second opinion is separate from a council seat. The picker never executes these assignments itself.

## Consumer protocol (v1)

Read the active policy synchronously through Pi's event bus. No package imports or shared module instances are required.

```ts
const answers: unknown[] = [];
pi.events.emit('pi-model-roles:query:v1', {
  version: 1, reply: (policy: unknown) => answers.push(policy),
});
```

Each query returns fresh detached data. Require exactly one matching response for configured use. `state` is `unconfigured`, `invalid` (do not dispatch), or `ready`:

```json
{
  "version": 1, "state": "ready", "revision": "<save UUID>", "profile": "Default",
  "reviewAuthorization": { "maxParallel": 4, "maxRequestsPerTask": 15, "maxCouncilRounds": 2 },
  "models": [
    { "model": "direct/example", "roles": ["main", "worker"], "thinking": "auto", "activation": "auto", "tier": "standard", "maxRequests": null, "maxTokens": 4096 },
    { "model": "openrouter/vendor/model", "roles": ["council"], "thinking": "high", "activation": "escalation", "tier": "premium", "maxRequests": 1, "maxTokens": 1024 }
  ]
}
```

- `reviewAuthorization`: absent or `null` means manual approval. An object conveys the saved limits. Consumers must enforce all three positive integer ceilings (at most 4, 15 and 2 respectively) or remain manual. Never infer authority from the existence of a file, a selected model or an event alone.
- Roles: `main`, `implementer`, `worker`, `secondOpinion`, `council`. No inheritance. Missing or disabled rows are denied.
- Delegation: `auto` within authority, `escalation` for justified independent escalation, `explicit` only when the person requests that route, `disabled` for no use. Thinking is `auto` (respect provider and scope) or an exact supported level. These settings do not change Main's thinking.
- `tier`: `local`, `included`, `economy`, `standard`, `premium`. These are user cost preferences, not live prices. `maxRequests` is a per-model limit per authorization grant, counting attempts including failures and summaries (`null` = no extra limit; premium must have a limit). `maxTokens` is a 16–4096 generation-token ceiling per request including reasoning.
- On `pi-model-roles:changed:v1`, invalidate prior decisions. Re-query at the point of use too: another process may save without a local event. A change is never approval for a broader role.

Run `node --test` for the dependency-free policy and storage tests. The extension itself uses Pi's host-supplied SDK and TUI.
