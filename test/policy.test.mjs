import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyPolicy, mainAllowed, newRow, policyStore, validate } from '../policy.mjs';

const main = { provider: 'direct', id: 'vendor/a' };
const example = () => {
  const p = emptyPolicy();
  p.profiles[0].models.push({ ...newRow('direct/vendor/a'), roles: ['main', 'worker'] },
    { ...newRow('openrouter/vendor/a'), roles: ['council'] });
  return p;
};
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-model-roles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { store: policyStore(dir), file: join(dir, 'model-roles.json') };
}

test('inactive before setup; exact provider and model permissions survive reload', { tags: ['model-roles'] }, t => {
  const { store, file } = setup(t);
  assert(mainAllowed(store.snapshot(), main));
  store.save(example());
  const policy = store.snapshot();
  assert(mainAllowed(policy, main));
  assert(!mainAllowed(policy, { ...main, provider: 'openrouter' }));
  assert(!mainAllowed(policy, { provider: 'direct/vendor', id: 'a' }));
  assert(!mainAllowed(policy, { ...main, id: 'unknown' }));
  assert.equal(policy.models[1].maxRequests, 1);
  policy.models[1].roles.push('main');
  assert.deepEqual(store.snapshot().models[1].roles, ['council']);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('switch profile, reject stale edits and retain the other writer’s settings', t => {
  const { store, file } = setup(t);
  const old = store.save(example());
  const next = structuredClone(old);
  next.profiles.push({ name: 'Cheap', models: [next.profiles[0].models[0]] });
  next.active = 'Cheap';
  store.save(next, old);
  assert.equal(store.snapshot().models.length, 1);
  assert.throws(() => store.save(old, old), /elsewhere/);
  assert.equal(store.load().active, 'Cheap');
  writeFileSync(file, 'broken');
  assert.equal(store.snapshot().state, 'invalid');
  assert(!mainAllowed(store.snapshot(), main));
  assert.throws(() => store.save(example()));
  assert.equal(readFileSync(file, 'utf8'), 'broken');
});

test('reject ambiguous permissions, control characters, unknown fields and invalid bounds', t => {
  const { store } = setup(t);
  const saved = store.save(example());
  for (const patch of [{ roles: ['council','council'] }, { roles: ['root'] }, { maxRequests: 0 }, { maxRequests: null },
    { model: 'direct/vendor/a' }, { model: 'a/\u001b[1m' }, { thinking: 'maximal' }, { maxTokens: 5000 }, { free: true }]) {
    const bad = structuredClone(saved);
    Object.assign(bad.profiles[0].models[1], patch);
    assert.throws(() => validate(bad));
  }
  saved.profiles[0].models[0].activation = 'disabled';
  assert.throws(() => validate(saved), /Main/);
});
