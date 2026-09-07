#!/usr/bin/env node
// Pairwise distance heat map over every genuine reference on one wire. ZERO requests.
//
//   node scripts/model-matrix.js [--fp-protocol responses] [--json]
//
// This is the identification layer's map: it shows which models this project can actually
// tell apart, and by how much. A relay's measured distribution can then be placed on it —
// whichever model it lands on top of is what the relay is serving.
import path from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, runMain } from '../src/lib/cli.js';
import { modelMatrix, classifyPair } from '../src/layers/model-matrix.js';
import { loadAllReferences, loadReferenceChecks, loadReferenceValidation, DEFAULT_REFERENCE_ROOT, PROTOCOL_IDS } from '../src/lib/reference-store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs();

const USAGE = `node scripts/model-matrix.js [--fp-protocol P] [--json <file>]

  --fp-protocol P  chat | responses | responses-low（默认 responses）
  --json <file>    同时写出 JSON，供 UI 用

0 请求。对角线是各模型自己的噪声地板；两两判定用该对共有格子的地板。`;

const protocol = args['fp-protocol'] === true ? 'responses' : (args['fp-protocol'] ?? 'responses');
if (!PROTOCOL_IDS.includes(protocol)) {
  console.error(`--fp-protocol takes ${PROTOCOL_IDS.join(' | ')}, got ${protocol}`);
  process.exit(2);
}

await runMain(async () => {
  const dir = path.join(DEFAULT_REFERENCE_ROOT, protocol);
  if (!existsSync(dir)) {
    console.error(`no references collected on the ${protocol} wire yet (${path.relative(ROOT, dir)} does not exist)`);
    process.exit(2);
  }
  // `genuine-<model>.json` only — the dated files beside them are backups of earlier
  // collections of the SAME model, and including them would put a model next to its own
  // past self and read as two models.
  const refs = loadAllReferences(protocol);
  const models = refs.map((r) => r.model);
  if (models.length < 2) {
    console.error(`only ${models.length} reference on this wire — a matrix needs at least two.`);
    process.exit(2);
  }

  const m = modelMatrix(refs);
  const validation = loadReferenceValidation(protocol);
  const coverageChecks = loadReferenceChecks(protocol).filter((check) => !models.includes(check.model));
  const { matrix, floors, pairFloors, cells } = m;

  const w = Math.max(...models.map((m) => m.length)) + 1;
  console.log(`\n${protocol} 线，${models.length} 个模型，${Math.min(...cells.flat().filter(Boolean))}–${Math.max(...cells.flat())} 个共同格\n`);
  console.log(' '.repeat(w) + models.map((m, i) => String(i).padStart(6)).join(''));
  matrix.forEach((row, i) => {
    console.log(models[i].padEnd(w) + row.map((v, j) => {
      const s = Number.isFinite(v) ? v.toFixed(3) : '  —';
      return (i === j ? `[${s}]` : ` ${s}`).padStart(6);
    }).join('') + `   ${i}`);
  });

  console.log('\n对角线 = 该模型自己的噪声地板（同一模型采两次的距离），供参考。');
  // 🔴 Not "compare against the two diagonals". Each diagonal is a mean over that model's
  // whole battery; the cell is a mean over the pair's intersection. When two references
  // cover different cells those are different measurements, and following the old
  // instruction by hand reproduces the misclassification the code no longer makes.
  console.log('判定用的是每一对自己的地板（只在它们共有的格子上量），见下面的清单——');
  console.log('≤ 该对地板 → 分不出来；≤ 两倍 → 接近；更大 → 不同模型。\n');

  // The pairs a substitution would actually hide behind: closest first.
  const pairs = [];
  for (let i = 0; i < models.length; i += 1) {
    for (let j = i + 1; j < models.length; j += 1) {
      pairs.push({ a: models[i], b: models[j], d: matrix[i][j], bar: pairFloors[i][j], verdict: classifyPair(matrix[i][j], pairFloors[i][j]) });
    }
  }
  pairs.sort((x, y) => x.d - y.d);
  console.log('最容易混淆的 8 对（掺假最可能藏在这里）:');
  for (const p of pairs.slice(0, 8)) {
    console.log(`  ${p.d.toFixed(4)}  ${p.a} ↔ ${p.b}   ${p.verdict}`);
  }

  const blind = pairs.filter((p) => p.verdict === 'indistinguishable');
  if (blind.length) {
    console.log(`\n🔴 ${blind.length} 对在本方法下分不出来 —— 这些替换检不出:`);
    for (const p of blind) console.log(`     ${p.a} ↔ ${p.b}`);
  } else {
    console.log('\n✅ 没有任何一对落在噪声地板以内 —— 这些模型两两可分。');
  }

  if (coverageChecks.length) {
    console.log('\n已检查、在此口径下无可比指纹的型号（不计入距离矩阵）:');
    for (const check of coverageChecks) {
      console.log(`  ${check.model} (${check.checked_utc.slice(0, 10)}): ${check.summary}`);
      console.log(`    ${check.detail}`);
    }
  }

  if (validation) {
    console.log(`\n独立复测（仅限本口径的 ${models.length} 个候选）: ${validation.validation_complete ? '采集完成' : '采集未完成'}`);
    for (const check of validation.checks) console.log(`  ${check.model}: ${check.collected_samples}/${check.planned_samples}，` +
      `有效 ${(check.valid_rate * 100).toFixed(2)}%，指认 ${check.identification.model ?? '证据不足'}`);
  }

  if (args.json) {
    const out = typeof args.json === 'string' ? args.json : 'var/model-matrix.json';
    writeFileSync(path.resolve(ROOT, out), `${JSON.stringify({
      fingerprint_protocol: protocol,
      // 🔴 Spread, not a field list. Listing them by name is how `live` was left out the
      // moment it was added — and a consumer feeding this export to `pickControl` then sees
      // zero discriminating cells for every candidate and refuses the whole library. Same
      // lesson as `makeL2Result` dropping `reason`: a builder that enumerates what it keeps
      // silently discards whatever it has not been told about yet.
      ...m,
      coverage_checks: coverageChecks,
      validation,
      collected: refs.map((r) => r.collected_utc), pairs,
    }, null, 2)}\n`);
    console.log(`\n  saved ${out}`);
  }
});
