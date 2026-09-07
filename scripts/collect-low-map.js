#!/usr/bin/env node
// Finish the existing low/32 map within a NEW, fixed USD 5.60 campaign.
// Original Astra/Sol references, holdouts, and payment journals are immutable inputs.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, resolveEndpointArg, runMain } from '../src/lib/cli.js';
import { CollectionBudget, collectBudgeted } from '../src/lib/collection-budget.js';
import { fingerprintProbeFactory, FINGERPRINT_PROTOCOLS } from '../src/probe/http/fingerprint-probe.js';
import { fullCells, runBattery } from '../src/probe/runner.js';
import { loadVendorConfig } from '../src/normalize/index.js';
import { empiricalDist } from '../src/lib/rng.js';
import { loadAllReferences, referencePath } from '../src/lib/reference-store.js';
import { validAnswersByCell, REFERENCE_MIN_N } from '../src/stats/noise.js';
import { modelMatrix, identification } from '../src/layers/model-matrix.js';
import { collectionJobs, makeCollectedReference } from './collect-astra-map.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PROTOCOL = 'responses-low-32';
const PARAMS = FINGERPRINT_PROTOCOLS[PROTOCOL].params;
const PRIOR_MODELS = ['gpt-5.6-sol', 'gpt-6-astra'];
// Official standard short-context prices and snapshots checked 2026-09-07:
// https://developers.openai.com/api/docs/pricing and /api/docs/models/<model>
export const MODEL_SPECS = {
  'gpt-5.6-luna': { input: 0.2, cached_input: 0.02, output: 1.2, snapshot: 'gpt-5.6-luna' },
  'gpt-5.6-terra': { input: 2, cached_input: 0.2, output: 12, snapshot: 'gpt-5.6-terra' },
  'gpt-5.1': { input: 1.25, cached_input: 0.125, output: 10, snapshot: 'gpt-5.1-2025-11-13' },
  'gpt-5.2': { input: 1.75, cached_input: 0.175, output: 14, snapshot: 'gpt-5.2-2025-12-11' },
  'gpt-5.3-codex': { input: 1.75, cached_input: 0.175, output: 14, snapshot: 'gpt-5.3-codex' },
  'gpt-5.4': { input: 2.5, cached_input: 0.25, output: 15, snapshot: 'gpt-5.4-2026-03-05' },
  'gpt-5.4-mini': { input: 0.75, cached_input: 0.075, output: 4.5, snapshot: 'gpt-5.4-mini-2026-03-17' },
  'gpt-5.4-nano': { input: 0.2, cached_input: 0.02, output: 1.25, snapshot: 'gpt-5.4-nano-2026-03-17' },
  'gpt-5.5': { input: 5, cached_input: 0.5, output: 30, snapshot: 'gpt-5.5-2026-04-23' },
};
export const MODELS = Object.keys(MODEL_SPECS);
const EVIDENCE = 'reference/checks/evidence/2026-09-07-low-32-expansion';
const PRIOR_EVIDENCE = 'reference/checks/evidence/2026-09-07-astra-sol-low-32-validation.json';
const JOURNAL = 'var/collections/low-32-expansion.jsonl';
const LOCK = 'var/collections/astra-sol-low.jsonl.lock';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flush: true });
};

export function assertProvenance(samples) {
  for (const s of samples) {
    if (!s.error && (![s.model, MODEL_SPECS[s.model]?.snapshot].filter(Boolean).includes(s.model_reported) ||
        s.reasoning_echo?.effort !== 'low')) throw new Error(`Unexpected model/effort at ${s.sample_id}; saved, stopping.`);
    if (s.error?.code === 'insufficient_quota' || [401, 403].includes(s.http_status)) {
      throw new Error(`API access stopped at ${s.sample_id}; saved, stopping.`);
    }
  }
}

export function validationChecks(refs, samples, cells, reps = 15) {
  const expected = new Set(collectionJobs('validation', cells, refs.map((r) => r.model), reps).map((j) => j.id));
  for (const s of samples) {
    const id = `validation|${s.model}|${s.task_id}|${s.lang}|${s.rep}`;
    if (s.phase !== 'validation' || s.sample_id !== id || !expected.delete(id)) {
      throw new Error('Duplicate, unexpected, or reference sample in independent validation');
    }
  }
  if (expected.size) throw new Error('Incomplete independent validation');
  assertProvenance(samples);
  return refs.map((ref) => {
    const side = samples.filter((s) => s.model === ref.model);
    const pools = validAnswersByCell(side.map((s) => ({ ...s, cell: `${s.task_id}|${s.lang}` })));
    const measured = Object.fromEntries(Object.entries(pools).filter(([, pool]) => pool.length >= REFERENCE_MIN_N)
      .map(([cell, pool]) => [cell, empiricalDist(pool)]));
    const counts = Object.fromEntries(Object.entries(pools).map(([cell, pool]) => [cell, pool.length]));
    const validRate = side.filter((s) => s.state === 'valid').length / (cells.length * reps);
    return { model: ref.model, planned_samples: cells.length * reps, collected_samples: side.length,
      valid_rate: validRate, identification: identification(measured, refs, ref.model, { reps: counts, validRate }) };
  });
}

export function usageByModel(samples) {
  return MODELS.map((model) => {
    const side = samples.filter((s) => s.model === model);
    const price = MODEL_SPECS[model];
    const total = { model, requests: side.length, valid: side.filter((s) => s.state === 'valid').length,
      attempts: 0, errors: 0, input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, estimated_usd: 0 };
    for (const s of side) {
      total.attempts += s.attempts; total.errors += s.error ? 1 : 0;
      const u = s.usage;
      if (!u) continue;
      const cached = u.input_tokens_details?.cached_tokens ?? 0;
      const written = u.input_tokens_details?.cache_write_tokens ?? 0;
      total.input_tokens += u.input_tokens; total.output_tokens += u.output_tokens;
      total.reasoning_tokens += u.output_tokens_details?.reasoning_tokens ?? 0;
      total.estimated_usd += ((u.input_tokens - cached - written) * price.input +
        cached * price.cached_input + written * price.input * 1.25 + u.output_tokens * price.output) / 1e6;
    }
    total.estimated_usd = Number(total.estimated_usd.toFixed(9));
    return total;
  });
}

async function main() {
  const args = parseArgs();
  for (const key of Object.keys(args)) if (!['endpoint', 'preflight-only', 'dry-run', 'help', 'h'].includes(key)) {
    throw new Error(`Unknown option --${key}`);
  }
  const dry = Boolean(args['dry-run']);
  const { endpoint, apiKey } = resolveEndpointArg(args, { requireKey: !dry, usage:
    'node scripts/collect-low-map.js --endpoint official [--preflight-only] [--dry-run]\n' +
    'Nine new low/32 models; USD 5.60 NEW cap; 20 reference + 15 holdout/cell.\n' +
    'Never delete var/collections/low-32-expansion.jsonl to resume. Dry run has no network or key.' });
  if (!endpoint.genuine || endpoint.base_url !== 'https://api.openai.com/v1') throw new Error('Official API only.');
  const { prompts, colorLex } = loadVendorConfig();
  const cells = fullCells(prompts);
  for (const [task, lang] of cells) {
    const text = prompts.system_prompts[lang] + prompts.tasks.find((t) => t.id === task).prompts[lang];
    if (Buffer.byteLength(text, 'utf8') > 1024) throw new Error('Prompt exceeds the reserved short-input envelope.');
  }
  const priorText = readFileSync(path.join(ROOT, PRIOR_EVIDENCE), 'utf8');
  const prior = JSON.parse(priorText);
  if (prior.dry_run || !prior.validation_complete || prior.fingerprint_protocol !== PROTOCOL ||
      JSON.stringify(prior.fingerprint_params) !== JSON.stringify(PARAMS)) throw new Error('Invalid prior holdout provenance.');
  const priorRefs = PRIOR_MODELS.map((model) => {
    const file = referencePath(model, PROTOCOL);
    const text = readFileSync(file, 'utf8');
    if (hash(text) !== prior.reference_sha256[model]) throw new Error(`Original reference changed: ${model}`);
    return JSON.parse(text);
  });
  const priorJournals = {};
  if (!dry) for (const name of ['astra-sol-low.jsonl', 'astra-sol-low-32.jsonl']) {
    const file = path.join(ROOT, 'var/collections', name);
    const text = readFileSync(file, 'utf8');
    const journal = new CollectionBudget(file, JSON.parse(text.split('\n')[0]).config);
    if (journal.summary().unresolved_reservations) throw new Error('Original campaign still has unsettled reservations.');
    priorJournals[name] = hash(readFileSync(file));
  }
  const config = {
    limit_micro: 5_600_000, endpoint_id: endpoint.id, protocol: PROTOCOL, params: PARAMS,
    models: MODELS, reference_reps: 20, validation_reps: 15, preflight_reps: 3, valid_gate: 0.8, cells,
    prompts_sha256: hash(JSON.stringify(prompts)), normalizer_config_sha256: hash(JSON.stringify(colorLex)),
    prior_reference_sha256: prior.reference_sha256, prior_evidence_sha256: hash(priorText), prior_journals_sha256: priorJournals,
    attempts: 3, input_token_bound: 2048, max_output_tokens: 32, prices: MODEL_SPECS,
  };
  const root = dry ? mkdtempSync(path.join(tmpdir(), 'llmfp-low-map-dry-')) : ROOT;
  const lock = path.join(root, LOCK);
  mkdirSync(path.dirname(lock), { recursive: true });
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    try { process.kill(pid, 0); throw new Error('Another collection is running.'); }
    catch (e) { if (e.code !== 'ESRCH') throw e; }
    unlinkSync(lock);
  }
  const fd = openSync(lock, 'wx'); writeFileSync(fd, String(process.pid)); closeSync(fd);
  try {
    const ledger = new CollectionBudget(path.join(root, JOURNAL), config);
    if (!dry && loadAllReferences(PROTOCOL).some((r) => ![...PRIOR_MODELS, ...MODELS].includes(r.model) ||
        (MODELS.includes(r.model) && !ledger.completed.size))) throw new Error('Untracked low/32 references; refusing to overwrite.');
    assertProvenance([...ledger.completed.values()]);
    let cancelled = false;
    process.once('SIGINT', () => { cancelled = true; });
    process.once('SIGTERM', () => { cancelled = true; });
    const stubByPrompt = new Map();
    if (dry) for (const [task, lang] of cells) {
      const answer = Object.keys(priorRefs[1].fingerprint[`${task}|${lang}`])[0];
      stubByPrompt.set(prompts.tasks.find((t) => t.id === task).prompts[lang], answer);
    }
    const probe = dry ? async ({ model, user }) => ({ raw: stubByPrompt.get(user), error: null,
      http_status: 200, attempts: 1, model_reported: MODEL_SPECS[model].snapshot,
      reasoning_len: 0, reasoning_echo: { effort: 'low' }, usage: { input_tokens: 50, output_tokens: 6 } }) :
      fingerprintProbeFactory(PROTOCOL)({ baseUrl: endpoint.base_url, apiKey,
        retry: { attempts: config.attempts, baseDelayMs: 1500 }, timeoutMs: 30000, cancelled: () => cancelled });
    const collect = async (job) => {
      let response;
      const result = await runBattery({ probe: async (input) => (response = await probe(input)), model: job.model,
        cells: [[job.task_id, job.lang]], reps: 1, concurrency: 1, applyReasoningTrace: false });
      return { ...result.samples[0], rep: job.rep, key: `${job.model}|${job.task_id}|${job.lang}|1|${job.rep}`,
        phase: job.phase, sample_id: job.id, collected_utc: new Date().toISOString(), reasoning_echo: response.reasoning_echo };
    };
    let lastProgress = 0;
    // Interleaved across models: this is at most a few in-flight calls per model.
    // Scheduling concurrency does not change samples or the shared reservation cap.
    const run = (jobs) => collectBudgeted(jobs, { ledger, collect, concurrency: 18, cancelled: () => cancelled,
      onProgress: (budget, job, sample) => {
        assertProvenance([sample]);
        if (budget.completed_requests - lastProgress >= 200) {
          console.log(`${job.phase}: ${budget.completed_requests} requests; $${budget.measured_usd.toFixed(4)} measured; $${budget.accounted_usd.toFixed(4)} reserved/accounted`);
          lastProgress = budget.completed_requests;
        }
      } });
    const get = (jobs) => jobs.map((j) => ledger.completed.get(j.id)).filter(Boolean);
    const pfJobs = collectionJobs('reference', cells, MODELS, config.preflight_reps);
    await run(pfJobs);
    const pf = get(pfJobs);
    const coverage = MODELS.map((model) => {
      const side = pf.filter((s) => s.model === model);
      const valid = side.filter((s) => s.state === 'valid').length;
      const planned = cells.length * config.preflight_reps;
      return { model, valid, planned, collected: side.length,
        status: side.length < planned ? 'incomplete' : valid / planned < config.valid_gate ? 'preflight_failed' : 'preflight_passed' };
    });
    writeJson(path.join(root, `${EVIDENCE}-preflight.json`), { fingerprint_protocol: PROTOCOL, fingerprint_params: PARAMS,
      source_label: dry ? 'stub' : 'official', checked_utc: new Date().toISOString(), dry_run: dry,
      valid_gate: config.valid_gate, models: coverage, budget: ledger.summary(), samples: pf });
    console.log(`Preflight: ${JSON.stringify(coverage)}; ${JSON.stringify(ledger.summary())}`);
    if (pf.length !== pfJobs.length || cancelled || args['preflight-only']) return;
    const admitted = coverage.filter((c) => c.status === 'preflight_passed').map((c) => c.model);
    const refJobs = collectionJobs('reference', cells, admitted, config.reference_reps);
    await run(refJobs);
    if (get(refJobs).length !== refJobs.length || cancelled) { console.log('Reference incomplete; all paid samples saved in journal.'); return; }
    const newRefs = [];
    for (const model of admitted) {
      const samples = get(refJobs).filter((s) => s.model === model);
      const c = coverage.find((c) => c.model === model);
      c.reference_valid_rate = samples.filter((s) => s.state === 'valid').length / samples.length;
      c.status = c.reference_valid_rate < config.valid_gate ? 'reference_failed' : 'reference_complete';
      if (c.status === 'reference_complete') newRefs.push(makeCollectedReference(model, samples,
        { cells, reps: config.reference_reps, protocol: PROTOCOL, sourceLabel: dry ? 'stub' : 'official' }));
    }
    const holdoutJobs = collectionJobs('validation', cells, newRefs.map((r) => r.model), config.validation_reps);
    await run(holdoutJobs);
    if (get(holdoutJobs).length !== holdoutJobs.length || cancelled) { console.log('Holdout incomplete; all paid samples saved in journal.'); return; }
    const refs = [...priorRefs, ...newRefs].sort((a, b) => a.model.localeCompare(b.model));
    const samples = [...prior.samples, ...get(holdoutJobs)];
    const checks = validationChecks(refs, samples, cells, config.validation_reps);
    // No new candidate appears until all admitted references AND their holdouts finish.
    for (const ref of refs) {
      const file = referencePath(ref.model, PROTOCOL, { root: path.join(root, 'reference') });
      if (PRIOR_MODELS.includes(ref.model)) { if (dry) writeFileWithParents(file, readFileSync(referencePath(ref.model, PROTOCOL))); }
      else {
        if (existsSync(file) && readFileSync(file, 'utf8') !== `${JSON.stringify(ref, null, 2)}\n`) {
          throw new Error(`Existing candidate differs from its paid journal: ${ref.model}`);
        }
        writeJson(file, ref);
      }
    }
    for (const c of coverage) if (c.status === 'reference_complete') c.status = 'validated';
    const summary = { fingerprint_protocol: PROTOCOL, fingerprint_params: PARAMS, dry_run: dry,
      checked_utc: new Date().toISOString(), scope: `Only the ${refs.length} collected low/32 candidates; no claim against absent models or other collection dates.`,
      collection_complete: true, coverage_complete: newRefs.length === MODELS.length, validation_complete: true,
      budget: ledger.summary(), prior_evidence_sha256: hash(priorText), reused_holdout_samples: prior.samples.length,
      prior_experiment_accounted_usd: prior.total_accounted_usd,
      new_model_usage: usageByModel([...ledger.completed.values()]), coverage,
      reference_sha256: Object.fromEntries(refs.map((r) => [r.model,
        hash(readFileSync(referencePath(r.model, PROTOCOL, { root: path.join(root, 'reference') })))])),
      matrix: modelMatrix(refs), checks };
    writeJson(path.join(root, `${EVIDENCE}-validation.json`), { ...summary, samples });
    writeJson(path.join(root, 'reference', PROTOCOL, 'validation.json'), summary);
    console.log(JSON.stringify({ budget: summary.budget, coverage, usage: summary.new_model_usage,
      checks: checks.map((c) => ({ model: c.model, valid_rate: c.valid_rate, identified: c.identification.model,
        nearest: c.identification.nearest, withheld: c.identification.withheld })) }, null, 2));
  } finally {
    unlinkSync(lock);
    if (dry) rmSync(root, { recursive: true, force: true });
  }
}

function writeFileWithParents(file, value) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, value); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runMain(main);
