// Offline companion to the dated experiment; never reads keys or makes requests.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { identification } from '../../../src/layers/model-matrix.js';
import { loadAllReferences, loadReferenceValidation, referencePath } from '../../../src/lib/reference-store.js';
import { FINGERPRINT_PROTOCOLS } from '../../../src/probe/http/fingerprint-probe.js';
import { L2_MIN_N } from '../../../src/stats/guards.js';

const evidence = JSON.parse(readFileSync(new URL('./2026-09-08-relay-B-astra-aggregate.json', import.meta.url), 'utf8'));
const protocol = evidence.fingerprint_protocol;
assert.equal(evidence.schema, 'anonymous-fingerprint-aggregate-v1');
assert.equal(evidence.min_valid_per_cell, L2_MIN_N);
assert.deepEqual(evidence.fingerprint_params, FINGERPRINT_PROTOCOLS[protocol].params);
const refs = loadAllReferences(protocol);
loadReferenceValidation(protocol);
assert.deepEqual(refs.map(r => r.model), Object.keys(evidence.reference_sha256).sort());
for (const ref of refs) {
  const sha = createHash('sha256').update(readFileSync(referencePath(ref.model, protocol))).digest('hex');
  assert.equal(sha, evidence.reference_sha256[ref.model], `reference changed: ${ref.model}`);
}

const measured = {}, reps = {};
let planned = 0, valid = 0, invalid = 0, failed = 0;
for (const [cell, c] of Object.entries(evidence.cells)) {
  assert.equal(c.observed, c.planned);
  assert.equal(c.valid + c.invalid + c.transport_failures, c.observed);
  assert.equal(Object.values(c.counts).reduce((a, b) => a + b, 0), c.valid);
  planned += c.planned; valid += c.valid; invalid += c.invalid; failed += c.transport_failures;
  if (c.valid < L2_MIN_N) continue;
  measured[cell] = Object.fromEntries(Object.entries(c.counts).map(([answer, n]) => [answer, n / c.valid]));
  reps[cell] = c.valid;
}
assert.equal(planned, evidence.logical_plan);
assert.equal(planned, evidence.l2_totals.logical_samples);
assert.equal(valid, evidence.l2_totals.valid);
assert.equal(invalid, evidence.l2_totals.invalid);
assert.equal(failed, evidence.l2_totals.transport_failures);
const result = identification(measured, refs, evidence.sold, {
  reps, validRate: valid / planned, referenceAgeDays: evidence.reference_age_days_at_analysis,
});
assert.deepEqual(JSON.parse(JSON.stringify(result)), evidence.identification);
console.log(JSON.stringify({ verified: true, planned, valid, identification: result }, null, 2));
