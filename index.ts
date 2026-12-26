import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { mainAllowed, policyStore } from './policy.mjs';
import { editProfiles } from './picker.mjs';

export default function modelRoles(pi: ExtensionAPI) {
  const store = policyStore(getAgentDir());
  // No tool or bus channel for writes. Each query gets detached current data.
  pi.events.on('pi-model-roles:query:v1', data => {
    const request = data as { version?: number; reply?: (snapshot: unknown) => void };
    if (request?.version === 1 && typeof request.reply === 'function') request.reply(store.snapshot());
  });

  function display(ctx: ExtensionContext) {
    const policy = store.snapshot();
    const allowed = mainAllowed(policy, ctx.model);
    if (ctx.mode === 'tui') ctx.ui.setStatus('model-roles', policy.state === 'unconfigured' ? undefined :
      policy.state === 'invalid' ? 'Roles: invalid file' : `Roles: ${policy.profile}${allowed ? '' : ' · Main blocked'}`);
    return allowed;
  }
  pi.on('session_start', (_e, ctx) => { display(ctx); });
  pi.on('model_select', (_e, ctx) => { display(ctx); });
  // model_select runs AFTER the switch. Never switch Pi or rewrite requests.
  pi.on('input', (event, ctx) => {
    if (display(ctx)) return;
    if (ctx.hasUI) ctx.ui.notify('Main blocked by model roles. Check /model-roles status or choose an allowed /model.', 'error');
    if (ctx.mode === 'tui' && event.source === 'interactive' && !ctx.ui.getEditorText()) ctx.ui.setEditorText(event.text);
    return { action: 'handled' };
  });
  pi.on('cache_warming_decision', (_e, ctx) => {
    if (!mainAllowed(store.snapshot(), ctx.model)) return { action: 'stop' };
  });
  pi.on('session_before_compact', (_e, ctx) => {
    if (!mainAllowed(store.snapshot(), ctx.model)) return { cancel: true };
  });

  pi.registerCommand('model-roles', {
    description: 'Edit your model role profiles or inspect /model-roles status',
    async handler(args, ctx) {
      if (args.trim() === 'status') {
        ctx.ui.notify(JSON.stringify(store.snapshot(), null, 2), 'info');
        return;
      }
      if (args.trim() || ctx.mode !== 'tui' || !ctx.hasUI) {
        ctx.ui.notify('Use /model-roles in the Pi TUI, or /model-roles status.', 'warning');
        return;
      }
      try {
        const saved = await editProfiles(ctx, store);
        if (!saved) return;
        pi.events.emit('pi-model-roles:changed:v1', { version: 1, revision: saved.revision });
        display(ctx);
        ctx.ui.notify(`Saved model roles · ${saved.active}`, 'info');
      } catch (error) {
        const reason = error instanceof SyntaxError ? 'Invalid JSON.' : error instanceof Error ? error.message : 'Check permissions.';
        ctx.ui.notify(`Cannot edit model-roles.json. ${reason}`, 'error');
      }
    },
  });
}
