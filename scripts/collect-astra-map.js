#!/usr/bin/env node
// Fixed scope: Astra + Sol, at most USD 2 across the original low/16 attempt and
// its low/32 fallback. The fallback uses 20 reference + 15 independent holdout samples
// per cell and cannot reuse the old 16-token pilot. Same command resumes safely.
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
import { referencePath, DEFAULT_REFERENCE_ROOT, loadAllReferences } from '../src/lib/reference-store.js';
import { validAnswersByCell, REFERENCE_MIN_N } from '../src/stats/noise.js';
import { modelMatrix, identification, classifyPair } from '../src/layers/model-matrix.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROTOCOL = 'responses-low';
const MODELS = ['gpt-6-astra', 'gpt-5.6-sol'];
const PILOT = path.join(ROOT, 'reference/checks/evidence/2026-09-07-astra-low-pilot.json');
const JOURNAL = path.join(ROOT, 'var/collections/astra-sol-low.jsonl');
const PARAMS = FINGERPRINT_PROTOCOLS[PROTOCOL].params;
const hash = (s) => createHash('sha256').update(s).digest('hex');

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flush: true });
}

/** Stable jobs in rounds across all cells and both models. Budget exhaustion should
 * reduce repetitions, not systematically remove the languages at the end of the list. */
export function collectionJobs(phase, cells, models, reps) {
  const jobs = [];
  for (let rep = 0; rep < reps; rep += 1) {
    for (const [task_id, lang] of cells) {
      for (const model of models) jobs.push({
        id: `${phase}|${model}|${task_id}|${lang}|${rep}`, phase, model, task_id, lang, rep,
      });
    }
  }
  return jobs;
}

/** Pilot IDs occupy only reference repetitions 0–2. Holdout IDs are disjoint. */
export function pilotSeeds(pilot, cells) {
  if (JSON.stringify(pilot.fingerprint_params) !== JSON.stringify(PARAMS) ||
      pilot.source_label !== 'official' || pilot.model !== MODELS[0] || pilot.reps !== 3) {
    throw new Error('Pilot provenance or parameters differ; do not silently reuse it.');
  }
  const expected = new Set(collectionJobs('reference', cells, [MODELS[0]], 3).map((j) => j.id));
  const seeds = new Map();
  for (const s of pilot.samples) {
    const id = `reference|${s.model}|${s.task_id}|${s.lang}|${s.rep}`;
    if (!expected.has(id) || seeds.has(id) || s.model_reported !== MODELS[0]) {
      throw new Error('Pilot contains a duplicate, unexpected cell/repetition, or wrong model.');
    }
    seeds.set(id, { ...s, phase: 'reference', sample_id: id, collected_utc: pilot.checked_utc });
  }
  if (seeds.size !== expected.size) throw new Error('Pilot has missing samples.');
  return seeds;
}

function assertCollectedProvenance(samples) {
  for (const s of samples) {
    if (!s.error && (s.model_reported !== s.model || s.reasoning_echo?.effort !== 'low')) {
      throw new Error(`Unexpected model or effort echo for ${s.sample_id}; saved for inspection, refusing to continue.`);
    }
    if (s.error?.code === 'insufficient_quota' || [401, 403].includes(s.http_status)) {
      throw new Error(`API access stopped at ${s.sample_id}; saved for inspection.`);
    }
  }
}

export function makeCollectedReference(model, samples, { cells, reps, protocol = PROTOCOL, sourceLabel = 'official' }) {
  if (samples.length !== cells.length * reps) throw new Error(`Incomplete reference for ${model}`);
  const expected = new Set(collectionJobs('reference', cells, [model], reps).map((j) => j.id));
  for (const s of samples) {
    const id = `reference|${s.model}|${s.task_id}|${s.lang}|${s.rep}`;
    if (s.phase !== 'reference' || s.sample_id !== id || !expected.delete(id)) {
      throw new Error('Missing or duplicate reference repetition, wrong model, or validation leakage');
    }
  }
  const valid = samples.filter((s) => s.state === 'valid');
  if (valid.length / samples.length < 0.8) throw new Error(`Valid rate below 80% for ${model}`);
  const pools = validAnswersByCell(samples.map((s) => ({ ...s, cell: `${s.task_id}|${s.lang}` })));
  const fingerprint = Object.fromEntries(Object.entries(pools).map(([cell, pool]) => [cell, empiricalDist(pool)]));
  const dates = samples.map((s) => s.collected_utc).sort();
  return {
    model, source_label: sourceLabel, genuineness_basis: sourceLabel === 'official' ? 'OpenAI official API' : 'synthetic dry run',
    collected_utc: dates.at(-1), collection_started_utc: dates[0],
    cell_collected_utc: Object.fromEntries(cells.map(([task, lang]) => [`${task}|${lang}`,
      samples.filter((s) => s.task_id === task && s.lang === lang).map((s) => s.collected_utc).sort().at(-1)])),
    normalisation: { apply_reasoning_trace: false }, fingerprint_protocol: protocol,
    fingerprint_params: FINGERPRINT_PROTOCOLS[protocol].params,
    battery: 'full', reps, cells: Object.keys(fingerprint),
    valid_rate: valid.length / samples.length,
    reasoning_rate: samples.filter((s) => (s.reasoning_len ?? 0) > 0).length / samples.length,
    fingerprint,
    samples: samples.map((s) => ({
      cell: `${s.task_id}|${s.lang}`, rep: s.rep, normalized: s.normalized,
      answer_class: s.answer_class, prompt_tokens: s.usage?.input_tokens ?? null,
      reasoning_len: s.reasoning_len ?? null, collected_utc: s.collected_utc,
      sample_id: s.sample_id,
    })),
  };
}

async function main() {
  const args = parseArgs();
  const wider = args.profile === 'low32';
  if (args.profile != null && !wider) throw new Error('The only alternate profile is --profile low32.');
  for (const key of Object.keys(args)) if (!['profile', 'endpoint', 'preflight-only', 'dry-run', 'help', 'h'].includes(key)) {
    throw new Error(`Unknown option --${key}`);
  }
  const protocol = wider ? 'responses-low-32' : PROTOCOL;
  const params = FINGERPRINT_PROTOCOLS[protocol].params;
  const referenceReps = wider ? 20 : 30;
  const { endpoint, apiKey } = resolveEndpointArg(args, { requireKey: !args['dry-run'], usage:
    'node scripts/collect-astra-map.js --endpoint official [--profile low32] [--preflight-only] [--dry-run]\n' +
    'Fixed USD 2 combined cap. Never delete var/collections/astra-sol-low*.jsonl to retry.\n' +
    'low32 is a fallback after the low/16 preflight fails; it collects 20 reference + 15 holdout samples/cell.\n' +
    '--dry-run uses a synthetic probe, temporary output, and no API key or network.' });
  if (!endpoint.genuine || endpoint.base_url !== 'https://api.openai.com/v1') throw new Error('This price and token envelope is for the official API only.');
  if (wider && !args['dry-run'] && loadAllReferences(protocol).some((r) => !MODELS.includes(r.model))) {
    throw new Error('The low/32 library has expanded; use collect-low-map.js so the full candidate validation is preserved.');
  }

  const { prompts, colorLex } = loadVendorConfig();
  const cells = fullCells(prompts);
  const pilotText = readFileSync(PILOT, 'utf8');
  const pilot = JSON.parse(pilotText);
  const seeds = wider ? new Map() : pilotSeeds(pilot, cells);
  // The failed low/16 campaign is immutable once this fallback starts. Its full
  // accounted cost (including unknowns/reservations) is deducted, never reset to zero.
  let priorBudget = null;
  if (wider && !args['dry-run']) {
    if (!existsSync(JOURNAL)) throw new Error('low32 requires the saved low/16 preflight first.');
    const priorText = readFileSync(JOURNAL, 'utf8');
    const priorConfig = JSON.parse(priorText.split('\n')[0]).config;
    const prior = new CollectionBudget(JOURNAL, priorConfig);
    const pf = collectionJobs('reference', cells, [MODELS[1]], 3).map((j) => prior.completed.get(j.id));
    if (pf.some((s) => !s) || pf.filter((s) => s.state === 'valid').length / pf.length >= 0.8 ||
        prior.summary().unresolved_reservations > 0) throw new Error('The previous preflight has not safely stopped below its quality gate.');
    priorBudget = { journal_sha256: hash(priorText), ...prior.summary() };
  }
  // Only the fixed, short, tool-free vendor prompts are admitted. UTF-8 bytes bound
  // their text token count; 2048 reserved input tokens leaves substantial envelope overhead.
  for (const [task, lang] of cells) {
    const system = prompts.system_prompts[lang];
    const user = prompts.tasks.find((t) => t.id === task).prompts[lang];
    if (Buffer.byteLength(system + user, 'utf8') > 1024) throw new Error('Prompt outside the reserved short-input envelope.');
  }
  const config = {
    limit_micro: 2_000_000 - Math.round((priorBudget?.accounted_usd ?? 0) * 1e6),
    endpoint_id: endpoint.id, protocol, params,
    models: MODELS, reference_reps: referenceReps, validation_reps: 15, cells,
    prompts_sha256: hash(JSON.stringify(prompts)), normalizer_config_sha256: hash(JSON.stringify(colorLex)),
    pilot_sha256: wider ? null : hash(pilotText), attempts: 3, input_token_bound: 2048, max_output_tokens: params.max_output_tokens,
    prices: {
      'gpt-6-astra': { input: 10, cached_input: 1, output: 50 },
      'gpt-5.6-sol': { input: 4, cached_input: 0.4, output: 20 },
    },
    ...(wider ? { prior_budget: priorBudget } : {}),
  };
  const outputRoot = args['dry-run'] ? mkdtempSync(path.join(tmpdir(), 'llmfp-astra-dry-')) : ROOT;
  const journalFile = args['dry-run'] ? path.join(outputRoot, 'journal.jsonl') :
    (wider ? JOURNAL.replace('.jsonl', '-32.jsonl') : JOURNAL);
  const referenceRoot = args['dry-run'] ? path.join(outputRoot, 'reference') : DEFAULT_REFERENCE_ROOT;
  mkdirSync(path.dirname(journalFile), { recursive: true });
  const lock = args['dry-run'] ? `${journalFile}.lock` : `${JOURNAL}.lock`;
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    let alive = true;
    try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; else throw e; }
    if (alive) throw new Error('Another collection owns this budget journal.');
    unlinkSync(lock);
  }
  const fd = openSync(lock, 'wx');
  writeFileSync(fd, String(process.pid)); closeSync(fd);
  try {
    const ledger = new CollectionBudget(journalFile, config);
    // Recheck saved replies too: a restart must not bypass a previous provenance stop.
    assertCollectedProvenance([...ledger.completed.values()]);
    let cancelled = false;
    process.once('SIGINT', () => { cancelled = true; });
    process.once('SIGTERM', () => { cancelled = true; });
    const liveProbe = fingerprintProbeFactory(protocol)({ baseUrl: endpoint.base_url, apiKey,
      retry: { attempts: config.attempts, baseDelayMs: 1500 }, timeoutMs: 30000, cancelled: () => cancelled });
    const oldSol = args['dry-run'] ? JSON.parse(readFileSync(referencePath(MODELS[1], 'responses'), 'utf8')) : null;
    const stubAnswers = new Map();
    if (args['dry-run']) for (const [task, lang] of cells) {
      const user = prompts.tasks.find((t) => t.id === task).prompts[lang];
      const system = prompts.system_prompts[lang];
      const astra = pilot.samples.find((s) => s.task_id === task && s.lang === lang && s.state === 'valid').raw;
      const sol = Object.entries(oldSol.fingerprint[`${task}|${lang}`] ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? astra;
      stubAnswers.set(JSON.stringify([system, user]), { [MODELS[0]]: astra, [MODELS[1]]: sol });
    }
    const probe = args['dry-run'] ? async ({ model, system, user }) => ({
      raw: stubAnswers.get(JSON.stringify([system, user]))[model], error: null,
      http_status: 200, attempts: 1, model_reported: model, reasoning_len: 0, reasoning_echo: { effort: 'low' },
      usage: { input_tokens: 50, output_tokens: 6, output_tokens_details: { reasoning_tokens: 0 } },
    }) : liveProbe;
    const collect = async (job) => {
      let response;
      const result = await runBattery({
        probe: async (input) => (response = await probe(input)), model: job.model,
        cells: [[job.task_id, job.lang]], reps: 1, concurrency: 1, applyReasoningTrace: false,
      });
      const s = result.samples[0];
      return { ...s, rep: job.rep, key: `${job.model}|${job.task_id}|${job.lang}|1|${job.rep}`,
        phase: job.phase, sample_id: job.id, collected_utc: new Date().toISOString(),
        reasoning_echo: response.reasoning_echo };
    };
    let lastProgress = 0;
    const run = (jobs) => collectBudgeted(jobs.filter((j) => !seeds.has(j.id)), {
      ledger, collect, concurrency: 6, cancelled: () => cancelled,
      onProgress: (budget, job, s) => {
        assertCollectedProvenance([s]);
        if (budget.completed_requests - lastProgress >= 100) {
          console.log(`${job.phase}: ${budget.completed_requests} new samples; $${budget.measured_usd.toFixed(4)} measured, $${budget.accounted_usd.toFixed(4)} including reservations`);
          lastProgress = budget.completed_requests;
        }
      },
    });
    const getSamples = (jobs) => jobs.map((j) => seeds.get(j.id) ?? ledger.completed.get(j.id)).filter(Boolean);
    const preflight = collectionJobs('reference', cells, wider ? MODELS : [MODELS[1]], wider ? 1 : 3);
    await run(preflight);
    const pf = getSamples(preflight);
    const pfValid = pf.filter((s) => s.state === 'valid').length;
    const pfModels = [...new Set(preflight.map((j) => j.model))];
    const pfRates = pfModels.map((model) => ({ model,
      valid: pf.filter((s) => s.model === model && s.state === 'valid').length,
      planned: preflight.filter((j) => j.model === model).length }));
    writeJson(path.join(outputRoot, `reference/checks/evidence/2026-09-07-astra-sol-${wider ? 'low-32' : 'low-16'}-preflight.json`), {
      fingerprint_protocol: protocol, fingerprint_params: params, source_label: args['dry-run'] ? 'stub' : 'official',
      checked_utc: pf.map((s) => s.collected_utc).sort().at(-1), dry_run: Boolean(args['dry-run']),
      valid_gate: 0.8, models: pfRates, budget: ledger.summary(), prior_budget: priorBudget, samples: pf,
    });
    console.log(`${protocol} preflight: ${JSON.stringify(pfRates)}; ${pfValid}/${preflight.length} valid; ` +
      `${pf.filter((s) => s.reasoning_len > 0).length} with reasoning; ${JSON.stringify(ledger.summary())}`);
    if (pf.length !== preflight.length || pfRates.some((r) => r.valid / r.planned < 0.8) || cancelled || args['preflight-only']) return;

    const referenceJobs = collectionJobs('reference', cells, MODELS, referenceReps);
    await run(referenceJobs);
    const referenceSamples = getSamples(referenceJobs);
    if (referenceSamples.length !== referenceJobs.length || cancelled) {
      console.log(`Reference incomplete; saved ${referenceSamples.length}/${referenceJobs.length}. ${JSON.stringify(ledger.summary())}`);
      return;
    }
    const refs = MODELS.map((model) => makeCollectedReference(model,
      referenceSamples.filter((s) => s.model === model), { cells, reps: referenceReps, protocol,
        sourceLabel: args['dry-run'] ? 'stub' : 'official' }));
    // Publish the pair only after BOTH complete and meet the reference validity gate.
    for (const ref of refs) writeJson(referencePath(ref.model, protocol, { root: referenceRoot }), ref);
    console.log(`Saved both references: ${refs.map((r) => `${r.model} ${(100 * r.valid_rate).toFixed(2)}% valid`).join('; ')}`);

    const validationJobs = collectionJobs('validation', cells, MODELS, 15);
    await run(validationJobs);
    const validationSamples = getSamples(validationJobs);
    const complete = validationSamples.length === validationJobs.length;
    const matrix = modelMatrix(refs);
    const checks = MODELS.map((model) => {
      const samples = validationSamples.filter((s) => s.model === model);
      const pools = validAnswersByCell(samples.map((s) => ({ ...s, cell: `${s.task_id}|${s.lang}` })));
      const measured = Object.fromEntries(Object.entries(pools).filter(([, pool]) => pool.length >= REFERENCE_MIN_N)
        .map(([cell, pool]) => [cell, empiricalDist(pool)]));
      const reps = Object.fromEntries(Object.entries(pools).map(([cell, pool]) => [cell, pool.length]));
      const validRate = samples.filter((s) => s.state === 'valid').length / (cells.length * 15);
      return { model, planned_samples: cells.length * 15, collected_samples: samples.length, valid_rate: validRate,
        identification: identification(measured, refs, model, { reps, validRate }) };
    });
    const summary = {
      fingerprint_protocol: protocol, fingerprint_params: params, checked_utc: new Date().toISOString(),
      dry_run: Boolean(args['dry-run']),
      scope: 'Astra versus Sol only; this does not establish identity against models absent from this low-effort library.',
      validation_complete: complete, budget: ledger.summary(), reused_pilot_samples: seeds.size,
      prior_budget: priorBudget,
      total_accounted_usd: (ledger.accountedMicro + Math.round((priorBudget?.accounted_usd ?? 0) * 1e6)) / 1e6,
      reference_sha256: Object.fromEntries(refs.map((ref) => [ref.model,
        hash(readFileSync(referencePath(ref.model, protocol, { root: referenceRoot })))])),
      matrix, pair_class: classifyPair(matrix.matrix[0][1], matrix.pairFloors[0][1]), checks,
    };
    const dir = path.join(referenceRoot, protocol);
    writeJson(path.join(dir, 'validation.json'), summary);
    writeJson(path.join(outputRoot, `reference/checks/evidence/2026-09-07-astra-sol-${wider ? 'low-32' : 'low'}-validation.json`), {
      ...summary, samples: validationSamples,
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    unlinkSync(lock);
    if (args['dry-run']) rmSync(outputRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runMain(main);
