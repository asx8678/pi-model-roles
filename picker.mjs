import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/compat';
import { Key, matchesKey, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { activations, emptyPolicy, modelKey, newRow, profileName, reviewDefaults, reviewModes, roles, selected, tiers, validKey, validate } from './policy.mjs';

const labels = ['Main', 'Implement', 'Worker', 'Opinion', 'Council'];
function column(text, width) {
  const clipped = truncateToWidth(text, width);
  return clipped + ' '.repeat(Math.max(0, width - visibleWidth(clipped)));
}

function catalog(ctx) {
  const entries = ctx.scopedModels.length ? ctx.scopedModels : ctx.modelRegistry.getAvailable().map(model => ({ model }));
  const choices = new Map();
  for (const { model, thinkingLevel } of entries) {
    const id = modelKey(model);
    if (!validKey(id) || model.provider.includes('/') || choices.has(id)) continue;
    const levels = getSupportedThinkingLevels(model).filter(e => !thinkingLevel || e === thinkingLevel);
    choices.set(id, ['auto', ...levels]);
  }
  return choices;
}

export function matrix(tui, theme, keys, done, state, rows, visible) {
  const { draft, choices } = state;
  let pageSize = 1;
  return {
    capturesViewportInput: true,
    invalidate() {},
    render(width) {
      const wide = width >= 78;
      const cell = 10, modelWidth = width - cell * roles.length - 3;
      const current = visible[state.index], row = rows.get(current);
      const { saved, proposed } = reviewModes(state.original, draft);
      const reviews = saved === proposed ? `${saved} (saved)` : `${proposed} on save · saved: ${saved}`;
      const mode = `${width < 46 ? 'A' : 'A reviews'}: ${reviews}`;
      const keys = '/ filter  Tab profiles  S save  Esc discard';
      const footer = visibleWidth(mode + '  ' + keys) <= width ? [mode + '  ' + keys]
        : [mode, width < 44 ? '/ find  Tab profiles  S save  Esc cancel' : keys];
      const lines = [theme.fg('accent', theme.bold(`Model roles · ${draft.active}`)) +
        theme.fg('dim', `   ${visible.length} models${state.search ? ' · /' + state.search : ''}`)];
      if (wide) lines.push('   ' + column('Provider / model', modelWidth) + labels.map((s, i) =>
        theme.fg(i === state.role ? 'accent' : 'dim', column(s, cell))).join(''));
      pageSize = Math.max(1, Math.min(14, (tui.terminal.rows || 24) - (wide ? 7 : 8) - footer.length));
      const start = Math.max(0, Math.min(visible.length - pageSize, state.index - Math.floor(pageSize / 2)));
      for (const [i, id] of visible.slice(start, start + pageSize).entries()) {
        const focus = start + i === state.index;
        const name = choices.has(id) ? id : '× ' + id;
        const title = wide ? column(name, modelWidth) : name;
        const prefix = focus ? theme.fg('accent', ' › ' + title) : '   ' + title;
        const cells = roles.map((r, j) => {
          const on = rows.get(id).roles.includes(r), active = focus && j === state.role;
          return theme.fg(active ? 'accent' : on ? 'success' : 'dim', column(active ? (on ? '[✓]' : '[ ]') : (on ? ' ✓' : ' ·'), cell));
        });
        lines.push(prefix + (wide ? cells.join('') : ''));
      }
      if (row) {
        if (!wide) lines.push(theme.fg('accent', `${labels[state.role]}: ${row.roles.includes(roles[state.role]) ? 'on' : 'off'}  ← →`) + '  ' +
          (row.roles.map(r => labels[roles.indexOf(r)]).join(', ') || 'No roles'));
        lines.push(theme.fg('dim', `${state.index + 1}/${visible.length} · ${choices.has(current) ? current : 'Out of scope: ' + current}`));
        lines.push(`${row.activation} · ${row.tier} · ${row.thinking} · ${row.maxTokens} tokens · ${row.maxRequests ?? '∞'} ${row.maxRequests === 1 ? 'call' : 'calls'}`);
      } else lines.push('No matching models. Press / to search again.');
      lines.push(theme.fg('dim', '↑↓ model  ←→ role  Space toggle  Enter settings'),
        ...footer.map(line => theme.fg('dim', line)));
      return lines.map(s => truncateToWidth(s, width));
    },
    handleInput(data) {
      const id = visible[state.index];
      if (keys.matches(data, 'tui.select.cancel')) return done('cancel');
      if (matchesKey(data, 's') || matchesKey(data, Key.ctrl('s'))) return done('save');
      if (matchesKey(data, 'a')) return done('authorization');
      if (matchesKey(data, Key.tab)) return done('profiles');
      if (data === '/') return done('search');
      if (!id) return;
      if (keys.matches(data, 'tui.select.confirm')) return done('settings');
      if (matchesKey(data, Key.space)) {
        const row = rows.get(id), role = roles[state.role];
        if (row.roles.includes(role)) row.roles = row.roles.filter(r => r !== role);
        else if (choices.has(id)) row.roles.push(role);
      } else if (matchesKey(data, Key.left)) state.role = (state.role + roles.length - 1) % roles.length;
      else if (matchesKey(data, Key.right)) state.role = (state.role + 1) % roles.length;
      else if (keys.matches(data, 'tui.select.up')) state.index--;
      else if (keys.matches(data, 'tui.select.down')) state.index++;
      else if (matchesKey(data, Key.pageUp)) state.index -= pageSize;
      else if (matchesKey(data, Key.pageDown)) state.index += pageSize;
      else return;
      state.index = Math.max(0, Math.min(visible.length - 1, state.index));
      tui.requestRender();
    },
  };
}

async function configure(ui, row, levels) {
  const options = { activation: activations, tier: tiers, thinking: levels };
  for (;;) {
    const fields = ['activation', 'tier', 'thinking', 'maxTokens', 'maxRequests'];
    const items = fields.map(key => `${key}: ${row[key] ?? 'unlimited'}`);
    const choice = await ui.select(row.model, [...items, 'Back']);
    const field = fields[items.indexOf(choice)];
    if (!field) return;
    if (options[field]) {
      const result = await ui.select(field, options[field]);
      if (result) row[field] = result;
      if (row.tier === 'premium' && row.maxRequests === null) row.maxRequests = 1;
    } else {
      const tokens = field === 'maxTokens';
      const text = await ui.input(tokens ? 'Generation tokens (16–4096)' : 'Calls per grant (0 = unlimited except premium)', String(row[field] ?? 0));
      if (text === undefined) continue;
      const value = Number(text);
      if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(value) ||
          (tokens ? value < 16 || value > 4096 : !value && row.tier === 'premium')) {
        ui.notify('Invalid limit.', 'warning'); continue;
      }
      row[field] = value || null;
    }
  }
}

async function profiles(ui, draft) {
  const names = draft.profiles.map(p => p.name);
  const action = await ui.select('Active profile: ' + draft.active, [...names, '+ Duplicate current', '− Remove current']);
  if (action === '+ Duplicate current') {
    const name = await ui.input('New profile name', 'Economy');
    if (name === undefined) return;
    if (!profileName.test(name) || names.includes(name)) return ui.notify('Choose a unique name (letters, numbers, dash, dot, underscore).', 'warning');
    draft.profiles.push({ ...structuredClone(selected(draft)), name });
    draft.active = name;
  } else if (action === '− Remove current') {
    if (names.length === 1) return ui.notify('Keep at least one profile.', 'warning');
    if (await ui.confirm('Remove profile?', draft.active)) {
      draft.profiles = draft.profiles.filter(p => p.name !== draft.active);
      draft.active = draft.profiles[0].name;
    }
  } else if (names.includes(action)) draft.active = action;
}

export async function editProfiles(ctx, store) {
  const original = store.load();
  const draft = structuredClone(original ?? emptyPolicy());
  const choices = catalog(ctx);
  const state = { original, draft, choices, index: 0, role: 0, search: '' };
  // Preserve settings edited before the first role is assigned, without saving empty rows.
  const edits = new WeakMap();
  for (;;) {
    const profile = selected(draft);
    const rows = edits.get(profile) ?? new Map(profile.models.map(row => [row.model, row]));
    edits.set(profile, rows);
    for (const id of choices.keys()) if (!rows.has(id)) rows.set(id, newRow(id));
    const visible = [...rows.keys()].filter(id => id.toLowerCase().includes(state.search.toLowerCase())).sort();
    state.index = Math.min(state.index, Math.max(0, visible.length - 1));
    const action = await ctx.ui.custom((tui, theme, keys, done) => matrix(tui, theme, keys, done, state, rows, visible),
      { blocked: { kind: 'question', message: 'Choose model roles' } });
    if (!action || action === 'cancel') return;
    const id = visible[state.index];
    if (action === 'settings') await configure(ctx.ui, rows.get(id), choices.get(id) ?? ['auto']);
    profile.models = [...rows.values()].filter(row => row.roles.length);
    if (action === 'authorization') {
      profile.reviewAuthorization = profile.reviewAuthorization === null ? { ...reviewDefaults } : null;
    } else if (action === 'profiles') {
      await profiles(ctx.ui, draft); state.index = 0; state.search = '';
    } else if (action === 'search') {
      const text = await ctx.ui.input('Filter by provider or model (blank clears)', state.search);
      if (text !== undefined) { state.search = text.replace(/\p{C}/gu, '').trim(); state.index = 0; }
    } else if (action === 'save') {
      try { validate({ ...draft, revision: draft.revision ?? '0'.repeat(36) }); }
      catch (error) { ctx.ui.notify(error.message, 'warning'); continue; }
      const mains = profile.models.filter(r => r.roles.includes('main') && r.activation !== 'disabled');
      const limits = profile.reviewAuthorization === undefined ? { ...reviewDefaults } : profile.reviewAuthorization;
      const reviews = limits ? `Authorize automatic tool-free reviews in trusted Pi sessions, now and on future starts. Only assigned, scoped models and efforts. ${limits.maxParallel} in parallel, ${limits.maxRequestsPerTask} requests and ${limits.maxCouncilRounds} council rounds per task. Press A in the editor for manual approval.`
        : 'Automatic reviews off. Reviewers require separate approval.';
      const confirmed = await ctx.ui.confirm('Save global model roles?', `Profile: ${draft.active}. Main: ${mains.map(r => r.model).join(', ')}.\nNormal prompts on other models will be blocked.\n${reviews}\nProvider charges may apply. No additional spending or disclosure permission.`);
      if (confirmed === true) {
        profile.reviewAuthorization = limits;
        return store.save(draft, original);
      }
    }
  }
}
