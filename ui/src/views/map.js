import { h, fmt } from '../ui/dom.js';
import { loadMatrix, referencesFor } from '../core/references.js';
import { heatmap, short } from '../components/heatmap.js';
import { fingerprintGrid, displayCells } from '../components/fingerprint-grid.js';
import { classifyPair } from '../../../src/layers/model-matrix.js';

const PROTOCOL = 'responses';

/**
 * The model map answers the question that has to be settled before any verdict means
 * anything: can this method tell these models apart at all?
 *
 * It costs zero requests — everything here was measured once against the official API and
 * shipped with the page — so it doubles as the thing a visitor can look at before deciding
 * whether to hand the site a key.
 */
export async function view() {
  const matrices = await loadMatrix();
  const m = matrices[PROTOCOL];
  const low = matrices['responses-low-32'];
  const refs = await referencesFor(PROTOCOL);

  const pairs = mapPairs(m);
  const closest = pairs[0];
  const unresolvable = pairs.filter((p) => p.klass === 'indistinguishable');

  return h('div.page',
    h('div.eyebrow', '型号地图 · 0 请求'),
    h('h1', { style: { fontSize: 'var(--step-3)', fontWeight: '300', margin: 'var(--gap-2) 0 var(--gap-2)' } },
      '这个方法分得开哪些型号'),
    h('p.muted.prose',
      '官方 API 的指纹按采样口径分别展示。关闭推理的地图覆盖 ', h('strong', String(m.models.length)), ' 个型号。',
      '判定一个中转「不是 sol」之前，得先知道 sol 和它的邻居本来隔多远——这张表就是那个尺度。'),

    low ? lowMap(low) : null,

    ...(m.coverage_checks ?? []).filter((check) => !low?.models.includes(check.model)).map((check) => h('div.note', { style: { marginTop: 'var(--gap-3)' } },
      h('div.note-title', check.model, ' · 尚无可比指纹'),
      h('p', check.summary),
      h('p', check.detail),
      h('p.faint', `官方 API 实测 ${check.checked_utc.slice(0, 10)} · `,
        h('a', { href: check.documentation_url, target: '_blank', rel: 'noopener' }, '官方模型规格')))),

    h('div.section-head', { style: { marginTop: 'var(--gap-5)' } },
      h('div.eyebrow', '关闭推理 · Responses / none'),
      h('h2.section-title', `${m.models.length} 型号地图`),
      h('p.muted', '每次最多 16 个输出 token；这张表只比较同为 none 档的指纹。')),

    h('div.grid-3', { style: { marginTop: 'var(--gap-4)' } },
      h('div.card', h('div.stat',
        h('div.stat-label', '最难分的一对'),
        h('div.stat-value', `${fmt(closest.d / closest.bar, 1)}×`),
        h('div.stat-note', `${short(closest.a)} ↔ ${short(closest.b)}`),
        h('div.stat-note.faint', `JSD ${fmt(closest.d)}，地板 ${fmt(closest.bar)}`))),
      h('div.card', h('div.stat',
        h('div.stat-label', '落进噪声地板的对'),
        h('div.stat-value', String(unresolvable.length)),
        h('div.stat-note', unresolvable.length
          ? unresolvable.map((p) => `${short(p.a)}↔${short(p.b)}`).join('、')
          : `${pairs.length} 对全部可分`))),
      h('div.card', h('div.stat',
        h('div.stat-label', '地板跨度'),
        h('div.stat-value', `${fmt(Math.min(...m.floors), 3)}–${fmt(Math.max(...m.floors), 3)}`),
        h('div.stat-note', '各模型自己的噪声差 3 倍'),
        h('div.stat-note.faint', '所以不能共用一个绝对阈值')))),

    h('section.section', heatmap(m)),

    h('div.note', { style: { marginTop: 'var(--gap-4)' } },
      h('div.note-title', '为什么对角线不是 0'),
      h('p', '同一个模型采两次，结果也不会完全一样——有限次采样本身就有散布。',
        '这个散布就是噪声地板，放在对角线上，读者不需要知道本项目的任何阈值也能读这张表。'),
      // 🔴 The old wording taught "compare a cell against the two diagonals on its row and
      // column", which is what the code used to do and what this round removed: each
      // diagonal is a mean over that model's WHOLE battery, while the cell is a mean over
      // the pair's intersection. Two references with different coverage make those two
      // different measurements, and a reader following the old instruction by hand
      // reproduces the misclassification the code no longer makes.
      h('p', '⚠️ 但判「分不分得出来」用的不是那两条对角线，而是',
        h('strong', '这一对自己的地板'),
        '——只在它们共有的格子上量。两份参照覆盖的格子不一样时，两者会差很多：',
        '把每格的颜色当结论看，不要拿对角线自己心算。')),

    await examples(refs, m));
}

/** Low effort has its own candidate universe. A held-out match is scoped to that
 * universe, and an unfinished holdout must never be presented as a completed test. */
function lowMap(m) {
  const validation = m.validation;
  const checks = validation?.checks ?? [];
  const matched = checks.filter((c) => c.collected_samples === c.planned_samples &&
    c.identification?.model === c.model && !c.identification.withheld).length;
  const closest = mapPairs(m)[0];
  const complete = validation?.validation_complete === true;
  const total = checks.reduce((n, c) => n + c.collected_samples, 0);
  const omitted = (validation?.coverage ?? []).filter((c) => c.status !== 'validated');
  return h('section.section', { id: 'astra-low' },
    h('div.section-head',
      h('div.eyebrow', '新增 · Responses / low'),
      h('h2.section-title', `${m.models.length} 型号 · 独立低档地图`),
      h('p.muted.prose', 'Astra 不接受 none；本图统一使用 low 档、最多 32 个输出 token（含隐藏推理）。',
        `以下比较覆盖图中的 ${m.models.length} 个型号，不能与下方 none 地图直接拼接，也不能排除库外型号。`)),
    h('div.grid-3',
      h('div.card', h('div.stat',
        h('div.stat-label', '最难分的一对'),
        h('div.stat-value', closest ? `${fmt(closest.d / closest.bar, 1)}×` : '—'),
        h('div.stat-note', closest ? `${short(closest.a)} ↔ ${short(closest.b)}` : '暂无可比型号对'),
        h('div.stat-note.faint', closest ? `JSD ${fmt(closest.d)} ÷ 该对地板 ${fmt(closest.bar)}` : ''))),
      h('div.card', h('div.stat',
        h('div.stat-label', '参照采样'),
        h('div.stat-value', `${m.sample_counts?.reduce((n, x) => n + x, 0) ?? '—'} 次`),
        h('div.stat-note', `每型号 40 格 × ${m.reps[0]} 次`),
        h('div.stat-note.faint', `有效率 ${fmt(Math.min(...m.valid_rates) * 100, 2)}%–${fmt(Math.max(...m.valid_rates) * 100, 2)}%`))),
      h('div.card', h('div.stat',
        h('div.stat-label', '另一批样本独立复测'),
        h('div.stat-value', complete ? `${matched}/${checks.length} 认回` : '尚未完成'),
        h('div.stat-note', `已采 ${total} 次，未复用参照样本`),
        h('div.stat-note.faint', `全部 ${m.models.length} 个候选共同参与判定`)))),
    h('div', { style: { marginTop: 'var(--gap-3)' } }, heatmap(m, { compact: m.models.length <= 3 })),
    omitted.length ? h('div.note', { style: { marginTop: 'var(--gap-3)' } },
      h('div.note-title', `${omitted.length} 个型号未达到采样要求`),
      ...omitted.map((c) => h('p', `${short(c.model)}：预检 ${c.valid}/${c.planned} 有效`,
        c.reference_valid_rate == null ? '，未进入本图。' : `，正式参照有效率 ${fmt(c.reference_valid_rate * 100, 2)}%，未进入本图。`))) : null,
    validation ? h('div.note', { style: { marginTop: 'var(--gap-3)' } },
      h('div.note-title', `官方 API 独立复测 · ${validation.checked_utc.slice(0, 10)}`),
      ...checks.map((c) => h('p',
        `${short(c.model)}：${c.collected_samples}/${c.planned_samples} 次，有效 ${fmt(c.valid_rate * 100, 2)}%；`,
        c.identification?.model ? `判为 ${short(c.identification.model)}。` : '当前证据不足以指认。')),
      h('p.faint', '这是所列候选中的独立复测结果；扩库后已有复测也在完整候选库中重新计算。跨日期稳定性尚未验证。',
        '网页的实时检测仍使用下方 none 库。')) : null);
}

function mapPairs(m) {
  const pairs = [];
  for (let i = 0; i < m.models.length; i += 1) for (let j = i + 1; j < m.models.length; j += 1) {
    const d = m.matrix[i][j];
    const bar = m.pairFloors?.[i]?.[j] ?? NaN;
    pairs.push({ a: m.models[i], b: m.models[j], d, bar, klass: classifyPair(d, bar) });
  }
  return pairs.sort((x, y) => (x.d / x.bar) - (y.d / y.bar));
}

/**
 * Show the closest pair as answers, not numbers. "0.14 apart" means nothing until you see
 * that they agree on 34 cells and disagree on 5.
 */
async function examples(refs, m) {
  const models = m.models;
  const cells = displayCells(refs, { total: 16, stable: 4 });
  const grid = fingerprintGrid({ cells, refs, model: models[0] });
  const diff = h('div.demo-diff');

  const picker = h('select.select', {
    style: { width: 'auto' },
    'aria-label': '选择模型',
    onchange: (e) => {
      const changed = grid.setModel(e.target.value);
      diff.replaceChildren(changed.length
        ? h('span', h('strong', `${changed.length} 格`), ' 换了答案')
        : h('span', `这 ${cells.length} 格全部相同`));
    },
  }, ...models.map((mm) => h('option', { value: mm }, mm)));

  return h('section.section',
    h('div.section-head',
      h('div.eyebrow', '同一张表，换个读法'),
      h('h2.section-title', '距离长什么样'),
      h('p.muted', { style: { fontSize: 'var(--step--1)', maxWidth: '62ch' } },
        '12 个有区分度的格子，加 4 个所有型号都给同一个答案的。挨个切模型看：',
        '后面那 4 格从头到尾不动——它们对这批模型没有鉴别力，L2 会自动把这类死格剔掉，',
        '把采样预算全花在会动的格子上。'),
      h('p.muted', { style: { fontSize: 'var(--step--1)', maxWidth: '62ch' } },
        '也说明伪造为什么难：要冒充一个型号，得同时匹配 10 道题 × 4 种语言、共 40 格的完整分布，',
        '包括在哪些格子上应该跟别人一样。')),
    h('div.hero-demo', { style: { marginTop: 0 } },
      h('div.demo-bar', h('span.demo-label', '模型'), picker, diff),
      grid.el));
}
