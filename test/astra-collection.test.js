import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectionJobs, pilotSeeds, makeCollectedReference } from '../scripts/collect-astra-map.js';
import { fullCells } from '../src/probe/runner.js';
import { loadVendorConfig } from '../src/normalize/index.js';

const pilot = JSON.parse(readFileSync(new URL('../reference/checks/evidence/2026-09-07-astra-low-pilot.json', import.meta.url)));
const cells = fullCells(loadVendorConfig().prompts);

test('the pilot occupies exactly 120 reference slots and no independent holdout slots', () => {
  const seeds = pilotSeeds(pilot, cells);
  const models = ['gpt-6-astra', 'gpt-5.6-sol'];
  const reference = collectionJobs('reference', cells, models, 30);
  const holdout = collectionJobs('validation', cells, models, 15);
  assert.equal(reference.filter((j) => !seeds.has(j.id)).length, 2280);
  assert.equal(holdout.length, 1200);
  assert.ok(holdout.every((j) => !seeds.has(j.id)));
  assert.equal(new Set([...reference, ...holdout].map((j) => j.id)).size, 3600);
  assert.equal([...seeds.values()].filter((s) => s.state !== 'valid').length, 1, 'the original invalid answer is retained');
});

test('pilot reuse rejects duplicates, wrong repetitions, and changed collection parameters', () => {
  const changed = (mutate) => { const p = structuredClone(pilot); mutate(p); return p; };
  assert.throws(() => pilotSeeds(changed((p) => { p.samples[1] = p.samples[0]; }), cells), /duplicate/);
  assert.throws(() => pilotSeeds(changed((p) => { p.samples[0].rep = 3; }), cells), /unexpected/);
  assert.throws(() => pilotSeeds(changed((p) => { p.fingerprint_params.reasoning.effort = 'none'; }), cells), /parameters/);
});

test('reference assembly preserves the invalid denominator and cannot accept holdout samples', () => {
  const samples = [...pilotSeeds(pilot, cells).values()];
  const options = { cells, reps: 3 };
  const ref = makeCollectedReference(pilot.model, samples, options);
  assert.equal(ref.valid_rate, 119 / 120);
  assert.equal(ref.samples.length, 120);
  assert.equal(ref.fingerprint_protocol, 'responses-low');
  assert.equal(ref.fingerprint_params.reasoning.effort, 'low');
  assert.throws(() => makeCollectedReference(pilot.model, samples.slice(1), options), /Incomplete/);
  const duplicate = structuredClone(samples); duplicate[1] = duplicate[0];
  assert.throws(() => makeCollectedReference(pilot.model, duplicate, options), /duplicate/);
  const holdout = structuredClone(samples); holdout[0].phase = 'validation';
  assert.throws(() => makeCollectedReference(pilot.model, holdout, options), /validation leakage/);
});
