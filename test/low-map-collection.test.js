import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertProvenance, validationChecks, usageByModel, MODELS } from '../scripts/collect-low-map.js';
import { collectionJobs } from '../scripts/collect-astra-map.js';
import { loadReference } from '../src/lib/reference-store.js';
import { fullCells } from '../src/probe/runner.js';
import { loadVendorConfig } from '../src/normalize/index.js';

const cells = fullCells(loadVendorConfig().prompts);
const refs = ['gpt-5.6-sol', 'gpt-6-astra'].map((m) => loadReference(m, 'responses-low-32'));
const evidence = JSON.parse(readFileSync(new URL('../reference/checks/evidence/2026-09-07-astra-sol-low-32-validation.json', import.meta.url)));

test('expansion requests exclude the paid Astra/Sol jobs and separate all reference/holdout IDs', () => {
  assert.equal(MODELS.length, 9);
  assert.ok(MODELS.every((m) => !refs.some((r) => r.model === m)));
  const jobs = [...collectionJobs('reference', cells, MODELS, 20), ...collectionJobs('validation', cells, MODELS, 15)];
  assert.equal(jobs.length, 12600);
  assert.equal(new Set(jobs.map((j) => j.id)).size, 12600);
  const newIDs = new Set(jobs.map((j) => j.id));
  assert.ok(evidence.samples.every((s) => !newIDs.has(s.sample_id)));
});

test('provenance accepts the documented snapshot but rejects unrelated models and other efforts', () => {
  const sample = { model: 'gpt-5.1', model_reported: 'gpt-5.1-2025-11-13', reasoning_echo: { effort: 'low' } };
  assert.doesNotThrow(() => assertProvenance([sample]));
  assert.throws(() => assertProvenance([{ ...sample, model_reported: 'gpt-5.1-unverified-snapshot' }]), /Unexpected/);
  assert.throws(() => assertProvenance([{ ...sample, reasoning_echo: { effort: 'none' } }]), /Unexpected/);
  assert.throws(() => assertProvenance([{ ...sample, http_status: 429, error: { code: 'insufficient_quota' } }]), /API access/);
});

test('expanded validation cannot silently omit a candidate or reuse training/duplicate holdout samples', () => {
  assert.throws(() => validationChecks(refs, evidence.samples.slice(1), cells), /Incomplete/);
  const duplicate = [...evidence.samples]; duplicate[1] = duplicate[0];
  assert.throws(() => validationChecks(refs, duplicate, cells), /Duplicate/);
  const training = [...evidence.samples]; training[0] = { ...training[0], phase: 'reference' };
  assert.throws(() => validationChecks(refs, training, cells), /reference sample/);
  const larger = [...refs, { ...refs[0], model: 'gpt-5.6-terra' }];
  assert.throws(() => validationChecks(larger, evidence.samples, cells), /Incomplete/);
});

test('cost estimates include reasoning in output once, cache writes, and missing-usage errors', () => {
  const model = 'gpt-5.6-terra';
  const rows = usageByModel([
    { model, state: 'valid', attempts: 1, usage: { input_tokens: 50, output_tokens: 20,
      input_tokens_details: { cached_tokens: 10, cache_write_tokens: 4 }, output_tokens_details: { reasoning_tokens: 12 } } },
    { model, state: 'transport_failure', attempts: 3, error: { code: 'rate_limit' } },
  ]);
  const r = rows.find((r) => r.model === model);
  assert.equal(r.estimated_usd, (36 * 2 + 10 * 0.2 + 4 * 2.5 + 20 * 12) / 1e6);
  assert.equal(r.reasoning_tokens, 12);
  assert.equal(r.output_tokens, 20);
  assert.equal(r.attempts, 4);
  assert.equal(r.requests, 2);
  assert.equal(r.errors, 1);
});
