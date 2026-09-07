import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CollectionBudget, collectBudgeted } from '../src/lib/collection-budget.js';
import { fingerprintProbeFactory } from '../src/probe/http/fingerprint-probe.js';
import { startStub, responsesOk } from './helpers/stub-server.js';

const config = { limit_micro: 2_000_000, prices: { m: { input: 10, cached_input: 1, output: 50 } },
  attempts: 3, input_token_bound: 2048, max_output_tokens: 16 };
const sample = (attempts = 1) => ({ attempts, usage: { input_tokens: 50, output_tokens: 5 } });
const temporary = () => mkdtempSync(path.join(tmpdir(), 'llmfp-budget-'));

test('an in-flight call reserves every retry; a crash cannot erase that cost', () => {
  const dir = temporary(); const file = path.join(dir, 'journal.jsonl');
  try {
    const ledger = new CollectionBudget(file, config);
    const id = ledger.reserve('job', 'm');
    const reserve = 3 * (2048 * 12.5 + 16 * 50);
    assert.equal(ledger.accountedMicro, reserve);
    const resumed = new CollectionBudget(file, config);
    assert.equal(resumed.accountedMicro, reserve);
    assert.equal(resumed.summary().unresolved_reservations, 1);
    resumed.complete(id, sample(2));
    assert.equal(resumed.accountedMicro, reserve / 3 + 750, 'earlier retry keeps its worst-case charge');
    assert.throws(() => resumed.reserve('job', 'm'), /Already completed/);
    appendFileSync(file, '{"partial":');
    assert.equal(new CollectionBudget(file, config).accountedMicro, reserve / 3 + 750);
    assert.throws(() => new CollectionBudget(file, { ...config, limit_micro: 3e6 }), /config differs/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unknown usage stays charged; cache writes and cached input are billed separately', () => {
  const dir = temporary();
  try {
    const ledger = new CollectionBudget(path.join(dir, 'j'), config);
    ledger.complete(ledger.reserve('unknown', 'm'), { attempts: 3, usage: null });
    assert.equal(ledger.accountedMicro, 79200);
    ledger.complete(ledger.reserve('cache', 'm'), { attempts: 1, usage: {
      input_tokens: 100, input_tokens_details: { cached_tokens: 20, cache_write_tokens: 40 }, output_tokens: 5,
    } });
    assert.equal(ledger.accountedMicro, 79200 + 400 + 20 + 500 + 250);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the real low client is budgeted at the network boundary, including retry and resume', async () => {
  const dir = temporary();
  const stub = await startStub([{ status: 500, json: {} }, { json: responsesOk('47', 'm') }]);
  try {
    const small = { ...config, limit_micro: 80000 };
    const ledger = new CollectionBudget(path.join(dir, 'j'), small);
    const probe = fingerprintProbeFactory('responses-low')({ baseUrl: stub.baseUrl, apiKey: 'stub',
      retry: { attempts: 3, baseDelayMs: 1 } });
    const jobs = [0, 1, 2].map((i) => ({ id: `j${i}`, model: 'm' }));
    const collect = () => probe({ model: 'm', system: 'SYS', user: 'USR' });
    const result = await collectBudgeted(jobs, { ledger, collect, concurrency: 6 });
    assert.equal(stub.count, 2, 'one retry, then the next logical call cannot reserve enough');
    assert.equal(result.stopped, 'budget');
    assert.ok(result.accounted_usd <= small.limit_micro / 1e6);
    assert.equal(stub.received[0].json.reasoning.effort, 'low');
    assert.equal(stub.received[0].json.store, false);
    const resumed = new CollectionBudget(path.join(dir, 'j'), small);
    await collectBudgeted(jobs, { ledger: resumed, collect });
    assert.equal(stub.count, 2, 'resume skips the completed sample and preserves retry charges');
  } finally { await stub.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('temporary reservations drain and release headroom, so later jobs still complete', async () => {
  const dir = temporary();
  try {
    const ledger = new CollectionBudget(path.join(dir, 'j'), { ...config, limit_micro: 82000 });
    const jobs = [0, 1, 2].map((i) => ({ id: `j${i}`, model: 'm' }));
    const result = await collectBudgeted(jobs, { ledger, collect: async () => sample(), concurrency: 6 });
    assert.equal(result.stopped, null);
    assert.equal(result.completed_requests, 3);
    assert.equal(result.measured_usd, 0.00225);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
