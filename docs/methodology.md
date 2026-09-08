# 方法与判定

本项目比较固定问题的答案分布，判断待测端点的行为是否与已有模型参照一致。
它提供行为证据，不能证明厂商原始权重、推理设置或某个站点持续提供同一模型。
当前实现以 [contracts.js](../src/contracts.js)、[model-matrix.js](../src/layers/model-matrix.js)
与 [l2-calibrate.js](../src/layers/l2-calibrate.js) 为准。

## 来源与基本量

方法复现自 Bruckner (2026), [One Token Is Enough](https://arxiv.org/abs/2607.10252)。
数据 DOI `10.5281/zenodo.21278557`（CC-BY-4.0），软件 DOI `10.5281/zenodo.21278793`（MIT）；
[上游署名](../vendor/pamela/ATTRIBUTION.md) 随仓库保留。上游代码逐字复用。

- 一个 cell 是 task × language；电池为 paper-1 的 10 道题 × en/ru/zh/ar，共 40 格。
  Study B 的 coord、anticoord、secret-password 不进入指纹电池。
- 指纹为每格归一化有效答案的经验分布。单 token 指的是答案形态，实际请求预算可大于 1，
  且输出计费可能包含隐藏推理，不能按每请求只收 1 token 估价。
- 距离用底数 2 的 Jensen-Shannon 散度，值域 [0,1]。只在双方满足有效数要求的格上比较。
- 论文 EER 阈值不直接充当本项目命名门槛。Golden test 复现论文输入输出：
  G0 归一化逐字段、G1 距离/split-half、G2 AUC 0.971342、EER 0.07282。

## 四种采样口径

口径由 [FINGERPRINT_PROTOCOLS](../src/probe/http/fingerprint-probe.js) 固定。
同一道题在不同协议或档位下分布会变，参照与待测不能跨口径比较。

| ID | 接口与关键请求参数 | 用途 |
|---|---|---|
| `chat` | Chat Completions；temperature=1、max_tokens=16、reasoning.enabled=false | 论文/OpenRouter 口径；该关闭推理参数不是官方通用参数 |
| `responses` | Responses；effort=none、max_output_tokens=16、store=false | 原有官方 10 型号参照，网页实时检测使用此库 |
| `responses-low` | Responses；effort=low、max_output_tokens=16、store=false | 探索性 pilot，不是完整可用候选库 |
| `responses-low-32` | Responses；effort=low、max_output_tokens=32、store=false | 含 Astra 的独立 10 型号地图 |

system prompt 和题面来自上游配置原文。接不接受参数、是否有有效补全均需实测；
HTTP 200 只表示请求被接受，不证明参数被执行，模型回显也不证明身份。
2026-09-07 Astra 拒绝 none，而 Sol/Luna/Terra 的 none 小样均成功；不能从同一家族推断能力。
Sol 在 low/16 预检只有 81/120 有效，因此后续统一改为 low/32，旧 none 参照独立保留。

截至 2026-09-08，两份正式 Responses 候选库分别为：

| 库 | 候选与缺口 | 验证边界 |
|---|---|---|
| none/16 | 5.1、5.2、5.3-Codex、5.4、5.4 Mini/Nano、5.5、5.6 Sol/Luna/Terra | 10 份参照两两可分；实际中转仍可能难以分开最近型号对 |
| low/32 | 上述去掉 5.3-Codex、加入 6 Astra | 各 800 次参照、600 次独立复测；6,000 条复测分成的 10 批均认回自身 |

5.3-Codex 的 low/32 预检仅 44/120 有效，未入该库。两库不能合并排名；
10/10 是同一采集时期、所列候选中的批次结果，未量出跨日期准确率或库外模型误报率。
细节与参照 SHA 见 [扩库实验](experiments/2026-09-07-low-map-expansion.md)。

## 分层与成本

| 层 | 工作 | 逻辑采样量 | 如何解读 |
|---|---|---:|---|
| L0a | 状态、模型列表、响应头画像 | 0 次补全；仍有 GET | 端点特征线索，不能证明模型身份 |
| L0b | 参数接受度、juice 等能力探测 | Responses 约 24 次 | accepted/rejected/unknown/not_probed 分开；不能把接受当透传 |
| L1 | 对已存参照快筛 | 3 格 ×5 =15 | 提示行为是否偏离；3 格不足以指认型号 |
| L2 | 多候选指认与 H/S/D 校准 | 活格 ×15×采样侧数 | CLI 默认两侧，网页默认仅待验侧 |
| reasoning 原型 | 生成题、low/high 校准、简单检查 | 不作为正式巡检预算 | 当前 calibration 的 usable_families 为空，尚无可用巡检闭环 |

L2 不是固定 180 次：29 活格时为 435/870，27 活格时为 405/810。
真实传输重试另计，运行前按实际选格、输出上限和预留预算核算。

## 指认的五道门槛

`identification()` 对**完整候选库在同一批共同格上**排名，只有同时满足下列条件才命名：

| 条件 | 当前门槛 |
|---|---|
| 分离度点估计 | >=2；次近距离除以最近距离与相关噪声地板的较大值 |
| 排名稳定度 | >=0.95；1,000 次按格 bootstrap 中，全部候选重新排名；并列不计赢家 |
| 共同格 | >=12 |
| 待验侧有效率 | >=0.80，分母为固定计划逻辑样本数；缺失/未知不通过 |
| 薄候选否决 | 覆盖不足候选不能赢，但若在它与赢家共有格上更近，则阻止命名 |

`separation_lo` 是分离度 90% 区间下界，**不是 >=2 的门槛**，也不能代替全候选排名稳定度。
报告每个倍数时须说明具体分子与地板分母。地板按相关模型、每格实际有效数和每一抽的格计算；
不能使用全库最抖候选的地板，更不能把缺失地板当 0。

命名为另一个型号时 `impostor:true`，L2 独立给出 `suspect`。控制侧失败或 D 塌陷不能埋掉
有效的待验侧指认；但待验侧低有效率仍会阻止命名。没有通过门槛时可以展示 nearest、距离与
withheld 原因，不能把 nearest 写成已经认定的型号。

## H/S/D 与独立指认的关系

| 量 | 比较对象 | 有限样本校正 |
|---|---|---|
| S | 待验样本 vs 所售型号参照 | 同模型 noiseFloor，按待验实际有效数 |
| H | 对照样本 vs 对照参照 | 对照侧自己的 noiseFloor |
| D | 待验 vs 对照；未采对照时改用两份参照 | 跨模型 pairBias，不能以同模型地板替代 |

H 的外壳解释依赖“对照在两端确为同一模型”的假设。对照被换掉时 H 会误导；
没有采对照时 H=0 只是占位，外壳**未测**，分母使用噪声地板，D 是离线尺度。
CLI 默认带对照；网页默认不采。这是采样策略差异，判定实现相同。

在覆盖、有效率、地板与 D 定义域守卫通过后，校准路径用校正后的比值：
S/H 的整个 90% 区间 <1.5 才支持 consistent，S/D 的整个区间 >=0.7 才支持 suspect。
同代最近邻替换可能无法被 S/D 稳定捕获，因此保留独立指认路径。库外型号也不保证被 S/D 抓到。
比值不会消除任意网关外壳；给两个距离加同一个常数也不会在相除时抵消。

## 产物语义与可复现性

- `probes` 是计划逻辑样本数，`http_attempts` 是实际网络尝试；各侧的 valid_rate / response_rate
  分母固定，即使中途取消、失败样本没进入数组，也不能用已返回数量重算。
- 传输失败优先分类；有文本未必有效，空回答、拒答/解释、post_reasoning 各自保留。
- `identification:null` 表示没有运行指认；`controlSamples:null` 表示未采对照；NaN 经 JSON
  变成 null 后表示不可测，不可当 0。有效率 20%/80% 守卫与命名五道门槛是不同层次。
- 参照按 `(model, protocol)` 存储，日期快照不参加当前候选排名。低档验证摘要绑定全部参照 SHA；
  刷新或扩库后必须重算。参照超过 90 天提示陈旧，不自动改写一次测量的 verdict。
- 旧文件里的 verdict 是当时的规则结果；离线重判需保留原始样本、计划分母与协议，并说明重判日期。
- 早期中转结果参与过门槛选择，属于 in-sample；后续官方 holdout 不等于中转误报率验证。

## 能力边界

一次一致仅表示该批行为与参照一致；跨时段轮换要跨时段测量。少数请求混入其他模型的功效
不足，不能据一次通过排除混流。原 none 库里 5.4/5.3-Codex 的参照可分，但部分真实 5.4
端点的分离度仍不足 2，必须报告不确定。输出分布不能可靠证明 reasoning effort 没被降档；
当前 reasoning 脚本只是原型，不能作为已完成的验证工具。了解探针的对手也可能针对性应答。
