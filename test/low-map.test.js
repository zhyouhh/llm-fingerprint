// Audit the completed campaign from its immutable evidence, not its old verdicts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadAllReferences, loadReferenceValidation, loadReferenceChecks } from '../src/lib/reference-store.js';
import { fullCells } from '../src/probe/runner.js';
import { loadVendorConfig } from '../src/normalize/index.js';
import { collectionJobs } from '../scripts/collect-astra-map.js';
import { MODELS, validationChecks } from '../scripts/collect-low-map.js';

test('expanded low/32 evidence validates the whole library and retains failed models outside it', () => {
  const protocol = 'responses-low-32';
  const refs = loadAllReferences(protocol);
  const summary = loadReferenceValidation(protocol);
  const priorText = readFileSync(new URL('../reference/checks/evidence/2026-09-07-astra-sol-low-32-validation.json', import.meta.url), 'utf8');
  const prior = JSON.parse(priorText);
  const evidence = JSON.parse(readFileSync(new URL('../reference/checks/evidence/2026-09-07-low-32-expansion-validation.json', import.meta.url)));
  const preflight = JSON.parse(readFileSync(new URL('../reference/checks/evidence/2026-09-07-low-32-expansion-preflight.json', import.meta.url)));
  const { samples, ...saved } = evidence;
  assert.deepEqual(saved, summary);
  assert.equal(summary.collection_complete, true);
  assert.equal(summary.validation_complete, true);
  assert.equal(summary.dry_run, false);
  assert.ok(summary.budget.accounted_usd <= 5.6);
  assert.equal(summary.budget.unresolved_reservations, 0);
  assert.deepEqual(summary.coverage.map((c) => c.model), MODELS);
  const added = summary.coverage.filter((c) => c.status === 'validated').map((c) => c.model);
  const coverageChecks = loadReferenceChecks(protocol);
  assert.deepEqual(refs.map((r) => r.model), [...added, 'gpt-6-astra', 'gpt-5.6-sol'].sort());
  assert.equal(summary.coverage_complete, added.length === MODELS.length);
  const cells = fullCells(loadVendorConfig().prompts);
  assert.equal(preflight.samples.length, MODELS.length * cells.length * 3);
  for (const c of summary.coverage) {
    const pf = preflight.samples.filter((s) => s.model === c.model);
    assert.equal(c.valid, pf.filter((s) => s.state === 'valid').length);
    if (c.status === 'preflight_failed') {
      assert.ok(c.valid / c.planned < 0.8);
      const check = coverageChecks.find((check) => check.model === c.model);
      assert.equal(check.valid_samples, c.valid);
      assert.equal(check.planned_samples, c.planned);
      assert.equal(check.empty_samples, pf.filter((s) => !s.raw && !s.error).length);
      assert.equal(check.transport_errors, pf.filter((s) => s.error).length);
    }
    else if (c.status === 'reference_failed') assert.ok(c.reference_valid_rate < 0.8);
    else assert.equal(c.status, 'validated');
    if (c.status !== 'validated') assert.ok(!refs.some((r) => r.model === c.model));
  }
  const trainIDs = collectionJobs('reference', cells, refs.map((r) => r.model), 20).map((j) => j.id);
  const holdoutIDs = collectionJobs('validation', cells, refs.map((r) => r.model), 15).map((j) => j.id);
  assert.deepEqual(refs.flatMap((r) => r.samples.map((s) => s.sample_id)).sort(), trainIDs.sort());
  assert.deepEqual(samples.map((s) => s.sample_id).sort(), holdoutIDs.sort());
  const train = new Set(trainIDs);
  assert.ok(samples.every((s) => !train.has(s.sample_id)));
  assert.equal(summary.reused_holdout_samples, prior.samples.length);
  assert.equal(summary.prior_evidence_sha256, createHash('sha256').update(priorText).digest('hex'));
  assert.deepEqual(samples.slice(0, prior.samples.length), prior.samples);
  for (const r of refs) {
    assert.equal(r.source_label, 'official');
    assert.deepEqual(r.fingerprint_params, summary.fingerprint_params);
    assert.equal(r.valid_rate, r.samples.filter((s) => s.answer_class === 'valid').length / 800);
  }
  // Recompute old AND new holdouts against the same, complete set of candidates.
  assert.deepEqual(JSON.parse(JSON.stringify(validationChecks(refs, samples, cells))), summary.checks);
  const noneRefs = loadAllReferences('responses');
  assert.equal(noneRefs.length, 10);
  assert.ok(noneRefs.every((r) => r.fingerprint_params.reasoning.effort === 'none'));
});
