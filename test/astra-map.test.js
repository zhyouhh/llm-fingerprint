// The published experiment must remain independent and reproducible after data/UI edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadReference, referencePath } from '../src/lib/reference-store.js';
import { collectionJobs } from '../scripts/collect-astra-map.js';
import { fullCells } from '../src/probe/runner.js';
import { loadVendorConfig } from '../src/normalize/index.js';
import { validAnswersByCell, REFERENCE_MIN_N } from '../src/stats/noise.js';
import { empiricalDist } from '../src/lib/rng.js';
import { identification } from '../src/layers/model-matrix.js';

test('the official Astra/Sol experiment has full, disjoint reference and holdout samples within USD 2', () => {
  const protocol = 'responses-low-32';
  const refs = ['gpt-5.6-sol', 'gpt-6-astra'].map((model) => loadReference(model, protocol));
  const evidence = JSON.parse(readFileSync(new URL('../reference/checks/evidence/2026-09-07-astra-sol-low-32-validation.json', import.meta.url)));
  // This immutable two-candidate experiment remains reproducible after the live library expands.
  const { samples, ...validation } = evidence;
  assert.deepEqual(refs.map((r) => r.model), ['gpt-5.6-sol', 'gpt-6-astra']);
  assert.equal(validation.validation_complete, true);
  assert.equal(validation.reused_pilot_samples, 0);
  assert.ok(validation.total_accounted_usd <= 2);
  assert.equal(validation.budget.unresolved_reservations, 0);
  for (const ref of refs) assert.equal(createHash('sha256').update(readFileSync(referencePath(ref.model, protocol))).digest('hex'),
    validation.reference_sha256[ref.model]);
  const cells = fullCells(loadVendorConfig().prompts);
  const modelNames = refs.map((r) => r.model);
  const trainIDs = collectionJobs('reference', cells, modelNames, 20).map((j) => j.id);
  const testIDs = collectionJobs('validation', cells, modelNames, 15).map((j) => j.id);
  assert.deepEqual(refs.flatMap((r) => r.samples.map((s) => s.sample_id)).sort(), trainIDs.sort());
  assert.deepEqual(samples.map((s) => s.sample_id).sort(), testIDs.sort());
  const train = new Set(trainIDs);
  assert.ok(samples.every((s) => !train.has(s.sample_id) && s.phase === 'validation'));
  for (const r of refs) {
    assert.equal(r.source_label, 'official');
    assert.equal(r.reps, 20);
    assert.equal(r.valid_rate, r.samples.filter((s) => s.answer_class === 'valid').length / 800);
  }
  for (const check of validation.checks) {
    const side = samples.filter((s) => s.model === check.model);
    assert.equal(side.length, 600);
    assert.ok(side.every((s) => s.model_reported === check.model && s.reasoning_echo.effort === 'low'));
    const validRate = side.filter((s) => s.state === 'valid').length / 600;
    assert.equal(check.valid_rate, validRate);
    const pools = validAnswersByCell(side.map((s) => ({ ...s, cell: `${s.task_id}|${s.lang}` })));
    const measured = Object.fromEntries(Object.entries(pools).filter(([, pool]) => pool.length >= REFERENCE_MIN_N)
      .map(([cell, pool]) => [cell, empiricalDist(pool)]));
    const reps = Object.fromEntries(Object.entries(pools).map(([cell, pool]) => [cell, pool.length]));
    const ordered = validation.matrix.models.map((model) => refs.find((r) => r.model === model));
    const reproduced = identification(measured, ordered, check.model, { reps, validRate });
    assert.deepEqual(JSON.parse(JSON.stringify(reproduced)), check.identification);
  }
});
