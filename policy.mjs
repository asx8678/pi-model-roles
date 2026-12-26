import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const roles = ['main', 'implementer', 'worker', 'secondOpinion', 'council'];
export const efforts = ['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const activations = ['auto', 'escalation', 'explicit', 'disabled'];
export const tiers = ['local', 'included', 'economy', 'standard', 'premium'];
export const profileName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
export const modelKey = m => `${m.provider}/${m.id}`;
export const validKey = k => typeof k === 'string' && k.length <= 256 && /^[^/\s\p{C}]+\/[^\s\p{C}]+$/u.test(k);
// The picker proposes automatic reviews. Only a confirmed save records authority;
// never infer it when reading a profile written by a preferences-only version.
export const reviewDefaults = Object.freeze({ maxParallel: 4, maxRequestsPerTask: 15, maxCouncilRounds: 2 });
export const emptyPolicy = () => ({ version: 1, active: 'Default',
  profiles: [{ name: 'Default', models: [], reviewAuthorization: { ...reviewDefaults } }] });
export const selected = doc => doc.profiles.find(p => p.name === doc.active);
// A legacy profile proposes automatic reviews, but has no saved authorization yet.
export function reviewModes(original, draft) {
  const saved = original?.profiles.find(p => p.name === draft.active);
  return {
    saved: !saved ? 'none' : saved.reviewAuthorization ? 'automatic' : 'manual',
    proposed: selected(draft).reviewAuthorization === null ? 'manual' : 'automatic',
  };
}
export function newRow(model) {
  const premium = model.startsWith('openrouter/');
  return { model, roles: [], thinking: 'auto', tier: premium ? 'premium' : 'standard',
    activation: premium ? 'escalation' : 'auto', maxRequests: premium ? 1 : null, maxTokens: 4096 };
}

const exact = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const unique = xs => new Set(xs).size === xs.length;
function check(ok, message) { if (!ok) throw new Error(message); }
export function validate(doc) {
  check(exact(doc, ['version','active','profiles','revision']) && doc.version === 1 &&
    typeof doc.revision === 'string' && /^[a-f0-9-]{36}$/.test(doc.revision) &&
    Array.isArray(doc.profiles) && doc.profiles.length && doc.profiles.every(p =>
      (exact(p, ['name','models']) || exact(p, ['name','models','reviewAuthorization'])) &&
      typeof p.name === 'string' && profileName.test(p.name) && Array.isArray(p.models)) &&
    unique(doc.profiles.map(p => p.name)) && selected(doc), 'Invalid model roles document or active profile.');
  for (const profile of doc.profiles) {
    const limits = profile.reviewAuthorization;
    if (Object.hasOwn(profile, 'reviewAuthorization') && limits !== null) {
      check(exact(limits, Object.keys(reviewDefaults)) && Object.entries(reviewDefaults).every(([key, max]) =>
        Number.isSafeInteger(limits[key]) && limits[key] > 0 && limits[key] <= max),
        `Invalid automatic review limits in ${profile.name}.`);
    }
    for (const m of profile.models) {
      check(exact(m, Object.keys(newRow(''))) && validKey(m.model) && Array.isArray(m.roles) && m.roles.length &&
        unique(m.roles) && m.roles.every(r => roles.includes(r)) && efforts.includes(m.thinking) &&
        activations.includes(m.activation) && tiers.includes(m.tier) &&
        ((m.maxRequests === null && m.tier !== 'premium') || (Number.isSafeInteger(m.maxRequests) && m.maxRequests > 0)) &&
        Number.isSafeInteger(m.maxTokens) && m.maxTokens >= 16 && m.maxTokens <= 4096,
        `Invalid model policy in ${profile.name}.`);
    }
    check(unique(profile.models.map(m => m.model)), 'Duplicate provider/model in profile.');
    check(profile.models.some(m => m.roles.includes('main') && m.activation !== 'disabled'),
      `Choose at least one enabled Main in ${profile.name}.`);
  }
  return doc;
}

// No workspace overlay, credentials, or conversation data. Reads are synchronous by
// design: consumers can check the policy again immediately before dispatch.
export function policyStore(agentDir) {
  const file = join(agentDir, 'model-roles.json');
  function load() {
    let fd;
    try { fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); }
    catch (err) { if (err.code === 'ENOENT') return undefined; throw err; }
    try {
      const stat = fstatSync(fd);
      check(stat.isFile() && stat.size <= 2_000_000, 'Invalid model roles file.');
      return validate(JSON.parse(readFileSync(fd, 'utf8')));
    } finally { closeSync(fd); }
  }
  function snapshot() {
    try {
      const doc = load();
      if (!doc) return { version: 1, state: 'unconfigured' };
      const { models, reviewAuthorization = null } = selected(doc);
      return { version: 1, state: 'ready', revision: doc.revision, profile: doc.active, models, reviewAuthorization };
    } catch { return { version: 1, state: 'invalid' }; }
  }
  function save(draft, original) {
    const next = validate({ ...draft, revision: randomUUID() });
    const text = JSON.stringify(next, null, 2) + '\n';
    check(Buffer.byteLength(text) <= 2_000_000, 'Model roles file too large.');
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    const lock = file + '.lock';
    // Serialize editors and compare the whole original, including hand-edited data.
    const fd = openSync(lock, 'wx', 0o600);
    let installed = false;
    try {
      check(JSON.stringify(load()) === JSON.stringify(original), 'Model roles changed elsewhere. Reopen the editor.');
      writeFileSync(fd, text);
      renameSync(lock, file);
      installed = true;
    } finally {
      closeSync(fd);
      if (!installed) unlinkSync(lock);
    }
    return next;
  }
  return { load, snapshot, save };
}

export function mainAllowed(snapshot, model) {
  if (snapshot.state === 'unconfigured') return true;
  if (snapshot.state !== 'ready' || typeof model?.provider !== 'string' || model.provider.includes('/') ||
      typeof model.id !== 'string' || !validKey(modelKey(model))) return false;
  return snapshot.models.some(row => row.model === modelKey(model) && row.activation !== 'disabled' && row.roles.includes('main'));
}
