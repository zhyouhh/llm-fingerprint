# 2026-08-11 方案归档：背景与决策

> 历史设计记录，2026-09-08 分卷归档。原复选框、行号、路径与外部资料均保留当时语境，
> 不作为当前待办或接口约束；原章节之间的引用按 [归档索引](../../plans/README.md) 查阅。
> 当前实现以 [架构](../../architecture.md)、[方法](../../methodology.md) 和代码为准。
> 原 M2 的 SQLite/VPS/Docker/cron 方案已由浏览器计算 + 无状态 Worker 取代。

## 背景与问题

使用者自购第三方中转 API 跑 Codex（OpenAI `gpt-5.x` 系，走 Responses API）。中转链路不透明：
付的是旗舰模型的钱，后端可能是量化版、同族小模型、别家开源模型，或是同一模型被跑在更低的
reasoning 档位上——**且通常不是一开始就换，是跑一阵后悄悄降配**。

现有仓库已经能对**单个**端点做「还是不是原来那个模型」的二元判定，但：

1. 一次判定要 **480 次请求**，横评 5–10 家候选完全不现实；
2. **reasoning 档位那条线完全没有工程化**：`effort` 只在 `/v1/responses` 上生效，而现有代码
   只有两个脚本各自内联 fetch 打它，没有共享的客户端、没有落库、没有与画像层拼在一起；
3. 没有多端点横评、没有持久化、没有界面，每次都是手工跑脚本读终端输出。

本次重构把它从「验证单个已购中转」改造成「**选型时横向评测多家候选，选定后长期监控**」的私有工具。

---

## 现状与起点

**形态：既有 Git 仓库，工作区 clean。**

| 项 | 值 |
|---|---|
| branch | `master` |
| commit | `fd5244ca24330a8a8373fdb8ded894bb5b063788` |
| `git status --porcelain` | 空（clean） |
| tracked 文件数 | 37 |
| 未拉取的 gitignored 资源 | `data/upstream/`（Zenodo 数据，`npm run fetch-data` 获取）、`baselines/` |
| 本 plan 自身 | 落在 `docs/plans/`，该目录在本 plan 写入前不存在。**plan 产物本身不计入上述基线** |

### 资产盘点与留 / 改 / 弃

| 资产 | 现状 | 决定 | 理由 |
|---|---|---|---|
| `vendor/pamela/`（上游 MIT 代码，逐字复用） | `ATTRIBUTION.md` + `normalize-core.js` + config/stats | **留**，但**必须补 LICENSE 全文与版权行** | 归一化管线仍被 L2 使用；当前缺 MIT 要求的 copyright notice（见「复用与第三方代码」） |
| `src/stats/jsd.js` / `verify.js` / `distributions.js` / `divergence.js` | 合计 327 行（53 / 101 / 71 / 102），G0-G2 验证过 | **留，不动** | JSD 与 ROC/EER 是通用统计，任何方法论都要用。这是本项目的正确性基石 |
| `src/normalize/index.js` | 87 行，vendor 薄封装 | **留** | L2 仍用论文题库 |
| `src/probe/adapters/openai.js` | 66 行，硬编码 `/chat/completions` | **改**：并入 I-4 要求的那个出站目录；请求体逐字不动（I-1），返回形状与错误分类按 I-5/I-6 改。**模块怎么切由实施者定** | 指纹层必须留在 chat（`reference/` 就是它采的）；Responses 是 `effort` / `reasoning.mode` 唯一生效的协议，L0b 与 reasoning 层需要它 |
| `src/probe/runner.js` | 86 行，采样引擎 | **改**：只走 chat 路径；支持逐格不同 reps；记录 `raw`/`latency_ms`/`http_status`/`attempts`；🔴 **删掉 `withRetry`**（重试改由 client 内部负责，两处都做会变成 3×3 次） | 需要逐格预算分配与轻量性能采集；重试上移到 client 是契约测试逼出来的（见「判定语义」⑥） |
| `src/probes/reasoning.js` | 150 行，生成式+精确 minimax 求解器 | **留，不动** | 已通过外部交叉验证：对 `haowang02/codex-candy-eval`（806★）的 41 颗糖实例算出 **21**，与该项目声明答案一致，11ms |
| `src/probes/knowledge.js` + `probes/knowledge.json` | 52 行 + 策展题库 | **留，降级为可选** | 项目自身评估其为四层里最弱的一层；不投入新工作，也不删 |
| `reference/genuine-gpt-5.4.json` / `genuine-gpt-5.6-sol.json` | 各 ~38KB，8 格 × 30 次原始样本，采集于 2026-07-21 | **留**，作为 L1/L2 的参照与格子选择器的输入 | 一次性投入资产。**注意时效**：采集已过 3 周，模型版本更新后需重采 |
| `scripts/verify-relay.js` | 137 行，H/S/D 校准 | **改**：预算从 480 → 180，加偏置校正与 bootstrap 置信区间，改由数据层驱动 | 见「关键决策 #3/#4」 |
| `scripts/probe-endpoint.js` | 139 行，单端点采样 + 对论文库排名 | 🔴 **必须改**（此前误标「留，不动」），降级为运维工具 | 它是「按需再采参照」的唯一工具（决策 #9），而阶段 2 改动了它依赖的四样东西：`openai.js` 的路径与工厂名、adapter 入参名、`runBattery` 的 `cells`/`reps` 形状、以及非 2xx 抛不抛。**四处全断**，不改就是一句跑不通的话 |
| `scripts/quick-check.js` / `calibrate-probes.js` | 111 + 121 行，各自内联 fetch `/responses` | **改**：改用共享的 `responses.js` 客户端，六档标定，结论写 `var/runs/…__reasoning__….json` | 消除重复的 HTTP 代码；巡检结论此前完全没有产物 |
| `scripts/compare-baselines.js` / `calibrated-compare.js` | 54 + 109 行 | **弃**（删除） | 功能被新的横评聚合层覆盖，保留只会有两套并存的判定路径 |
| `test/golden/` | 3 个 suite（G0 3 项 / G1 5 项 / G2 5 项），**当前全部 skip**（缺 `data/upstream/`） | **留**，把「数据缺失就静默 skip」改成「显式 fail」 | 见「关键决策 #10」 |
| `test/probes.test.js` | 13 个测试全绿 | **留，扩充** | 新增六档标定与格子选择器的单测 |
| 根 `LICENSE` | **不存在** | **新建** | `package.json` 声明 `"license": "MIT"` 却无对应文件 |

**没有的东西（本次新建）**：Responses 适配层、L0 端点画像、格子选择器、L1 快筛、SQLite 数据层、
横评聚合、Web UI、部署配置。

---

## 目标用户与成功标准

**用户**：仓库所有者本人，唯一使用者。私有部署，不对外发布、不出售。

**成功标准（里程碑 1 的验收，可观察）**：

> 用这个工具对 ≥3 家候选 Codex 中转跑完一轮横评，读它给出的分维度对比表，
> **据此真的选定一家并完成下单**——而不是「代码跑通了」。

次级标准：
- 一次横评（3 家快筛 + 其中 1 家续跑精确）的**逻辑探针总数** ≤ **400**。逐层实际数：
  **L0a 2（GET）+ L0b 24（`protocol:"chat"` 时 2）+ L1 15 = screen 41／端点**；full 再加 L2 180。
  故 `3 × 41 + 180 = 303`，留余量。
  ⚠️ **这里数的是逻辑探针，不是 HTTP 请求**——有重试时后者更大，两者的区别见「接口契约」；
- **golden test 不会再静默关闭**：上游数据已拉取时 G0-G2 实际运行且通过；数据缺失时
  `npm test` **以非零退出码明确失败**并打印补救命令，而不是 skip。

**里程碑 2 的标准**（不属于本次验收）：网页可从另一台设备经 Cloudflare Access 打开并查看历史结果。

---

## 关键决策

| # | 决策点 | 选择 | 理由 |
|---|---|---|---|
| 1 | 方法论架构 | **分层混合**：**L0a 零请求画像 → L0b ~25 次能力探测** → L1 15 次快筛 → L2 180 次精确校准 | 三档判定的成本差一个数量级（判「是不是它」个位数次 / 判「是谁」8 次 / 判「掺了多少」~80 次），统一预算是浪费。L0 拆两半是因为读开放接口与响应头确实 0 请求，而参数接受度矩阵要逐个参数试探，不免费 |
| 2 | 交互形态 | 用户自选**快筛档**（L0+L1）或**精确档**（+L2） | 横评时先廉价筛掉大部分，只对决赛选手花钱 |
| 3 | L2 预算 | **180 次**（6 活格 × 15 次 × 2 模型），弃用 480 | 实测：去掉零信号格后噪声地板 0.074、标准差 0.019，判据余量仍 ~3σ；降到 120 次余量掉到 ~2.2σ，86 次仅 ~1.7σ |
| 4 | 格子选择 | 每次运行前从 `reference/` **现算**逐格信号/噪声，自动剔除零信号格 | 实测 `num10-random` 中英两格对 sol-vs-5.4 信号 JSD 恰为 0.000，白烧 480 次里的 120 次。但死格是**逐模型对**的，不能写死 |
| 5 | 偏置校正 | 所有 JSD 统计量减去同分布噪声地板 | 实测记录的 H≈0.17 / S≈0.18 中约 0.056 是有限采样正偏置，真实值约 0.11 / 0.12 |
| 6 | 计费真实性维度 | **不做** | output 侧原理上不可核：reasoning tokens 不可见却按 output 价计费，已有论文报告可虚增最高 1469% 而软件侧发现不了。做一半会给假安全感 |
| 7 | 性能与稳定性维度 | **轻量版**：整体延迟（p50/p95）、**应答率**、错误码分布。🔴 **三者都是「本次跑过的最高层」口径**，不是「全部探针」的合计——应答率的定义见「判定语义」②的补注表；**错误码分布记进结果文件、里程碑 1 不单独出横评列**（列已 11 个），需要时读文件 | 探针请求本来就要发，顺手记录，边际成本为零。⚠️ **不做「首 token 时间」**——它要开流式才拿得到，而流式带来 SSE 解析、超时语义、`usage` 只在末帧到达三项成本，「顺手、零成本」的前提在它身上不成立。16-token 探针的整体延迟本来就由首 token 时间主导，用它足够 |
| 8 | reasoning 降档检测 | juice 探针进 L0（**只信红灯不信绿灯**）；难题正确率法**六档全标定** | juice 是服务端注入、隔 HTTP 可观测，但自我报告 + prompt 全公开 = 一行正则即可伪造。判定仍靠难题正确率 |
| 9 | 正版参照来源 | 继续用自建 cliproxyapi 网关；现有 `reference/` 先不采新的，按需再采 | 用户明牌决策，见「外部平台与合规约束」表 |
| 10 | golden test | **全保**；数据靠一次性 `npm run fetch-data`；**数据缺失时 fail 而非 skip** | 重构期间要改统计代码，安全网默认关着正是最危险的时候。**抽样小缓存方案已评估并否决**：① `detectReasoningPairs` 是全局前置 pass（门槛 `n ≥ 20 && rsn/n ≥ 0.3`，`vendor/pamela/normalize-core.js:120`），抽样必然改变归一化结果，G0 会红；② `split-scores.json` 约 27,225 模型对 × 40 格 ≈ 109 万行（≈65–130MB），压不进仓库；③ `normalizeRuns` 只接受 `<runsDir>/<id>/responses.jsonl` 目录结构，扁平抽样文件进不去。真正要解决的是「安全网静默关着」，不是「500MB 太大」 |
| 11 | 仓库可见性 | 保持 `private`，但补齐 LICENSE 与 vendor 版权声明 | 探针题库不公开 = 中转商无法针对性硬编码，这是相对 hvoy 的真实优势 |
| 12 | 零依赖边界 | `src/`（采集 + 统计，golden test 覆盖的部分）**零运行时依赖**；`ui/` 允许依赖 | 原约束「整个项目零依赖」收窄为「正确性承重部分零依赖」，写进 `CLAUDE.md` |
| 13 | 存储 | `node:sqlite`（Node 内置，实测 v26.3.0 可用） | 符合核心零依赖；单文件、易备份 |
| 14 | 横评输出 | 分维度独立列，**真实性为默认排序键**，不做黑箱加权总分 | 唯一用户，权重应由他当场定；`relay-radar` 那套写死权重（真实性仅 25%）不适用 |
| 15 | 部署 | VPS + Docker + Cloudflare Tunnel + Cloudflare Access | Workers 需重写代码、golden test 在 workerd 跑不了，且**全球 colo 随机出站 IP 会把网络抖动搅进 JSD** |
| 16 | Web 层实现 | `node:http` + 单页静态 HTML + JSON API，无构建步骤 | 单用户工具路由仅十余条；Access 已在前面挡住鉴权。`ui/` 保留引入依赖的权利但当前不用 |
| 17 | 端点配置 | 数据驱动 `config/endpoints.json`，key 走**该端点 `auth_env` 字段指名的环境变量**（不按 id 推导变量名），缺 key 自动 skip。<sub>⚠️ 早期写的是 `<ID>_API_KEY` 这种由 id 推导的约定，与 schema / 阶段 8 / 验收场景 4 用的显式 `auth_env` 是两套机制，**取显式那套**：id 常含连字符、推导规则要再定一层转义，而显式字段零歧义。</sub> | 借鉴 `cuihuan/llm-gateway-bench`（MIT）的数据模型 |
| 18 | 里程碑 1 范围 | **CLI 横评：无持久层、无网页、无部署**。网页 / SQLite / VPS 全部移入里程碑 2 | **这一条是被实施烟雾测试推翻后重定的**：原定「一步到位」，但连续五轮探针显示 HTTP 层的阻断全部来自跨阶段约定（谁重试 / 什么算参数错误 / 落库由谁调用），而那批约定正是「一步到位」造出来的。缩小范围后只有一个调用方、结果写 JSON 文件，约定大部分不再存在。**代价：网页要等；好处：首次实际选型来得更早，而那才是里程碑 1 的验收标准** |
| 19 | **跨模块契约的事实源** | **代码，不是散文**。字段清单、类型签名、枚举取值域、DDL **一律不写进本 plan**；契约代码 + 契约测试是**阶段 1 的第一个交付**，此后所有阶段的验收只引用它、不重述字段清单 | **第二次触发 BLOCKED_STRUCTURAL 后由使用者拍板换的做法**（2026-08-12）。判据是实测：同一组定义表连续三轮（R8/R10/R12）产出阻断，机制每次相同——定义处改了、5–10 个消费点跟不上，每轮修 N 条新造约 N/3 条。第一次重写只把签名降级成「不变量 + 契约测试」，契约仍留在散文里，所以没治住；第二次把事实源指向一个尚不存在的文件，于是「删掉副本」删成了「删掉唯一定义」。**第三次（2026-08-14，按更新后的 groundwork 交付 gate）才走到底**：字段级内容整块移出文档，探针报回的契约层问题进「待消解清单」由实施任务消解。<br>**对照证据**：阶段 5 有可执行的地面真值（阈值能算、能被独立复算到逐位一致），两轮就收敛；散文契约层九轮没收敛。**代价**：文档变薄，部分细节要等代码写出来才定 |

---

## 竞品与差异定位

**已有什么**（2026-08 调研，`覆盖度=不足`：GitHub/HN/sov2ex/linux.do/语义检索均完成，**Reddit 一格未查**）：

| 项目 | 状态 | 为什么不能直接用 |
|---|---|---|
| [ToseaAI/llm-fingerprint-detector](https://github.com/ToseaAI/llm-fingerprint-detector) | MIT，11★，2026-07-21 一次性发布后未再更新 | 复现同一篇论文、同样 JSD。指纹层同样打 `/chat/completions`——**这一点本项目相同且正确**（参照就是 chat 采的）。差距在别处：它**全仓 0 处 `/v1/responses`**，因此完全够不到 `effort` / `reasoning.mode` / juice 这一整条 Codex 降档线；无对照校准；单端点，无横评 |
| [cenbonew/zing](https://github.com/cenbonew/zing) | Apache-2.0，1★，2026-06-08 后停更 | **唯一真支持 `/v1/responses`**（`zing/clients/responses.py` 完整客户端）。但 `compare` 是 target vs baseline 一对一，无 N 家横评 |
| [AetherCore-Dev/relay-radar](https://github.com/AetherCore-Dev/relay-radar) | **无 LICENSE 文件**（仅 package.json 声明 MIT），118★，最活跃 | 多端点横评最全。但**参照基线自述采自 CodeBuddy 这个第三方中转站**——拿中转当「正版」去判中转，循环论证；且无 gpt-5.5 / 5.6-sol profile；0 处 `/v1/responses` |
| [cuihuan/llm-gateway-bench](https://github.com/cuihuan/llm-gateway-bench) | MIT，2026-08-11 仍在推送 | 横评架构最值得借鉴。但 `/v1/responses` 只出现在 mock server 里，不能探 Codex 端点 |
| [haowang02/codex-candy-eval](https://github.com/haowang02/codex-candy-eval) | **无 LICENSE、README 无授权声明**，806★ | 社区事实标准的 codex 降智测试。走本地 Codex CLI 而非 HTTP，测订阅链路不测中转 API。**代码不可复用**（保留全部权利），题面是事实可对齐 |
| [hvoy.ai](https://www.hvoy.ai) / tokenscanai.com / truthprobe.com | 在线榜单 | **运营方自跑 + 带 affiliate 参数**（hvoy 的仓库通篇 `?id=40424&source=git`）。hvoy 检测代码已闭源，方法无法核实。`[利益相关]` |

**本项目的差异点**（三条，逐条说明证据强度）：

1. **「Codex 系模型 + 自带 key + 指定 N 家 + 当场跑 + 身份与降档一起判」这个交集，
   5 个深查候选一个都不覆盖。** 证据：逐仓库源码级核查（见上表）。
   ⚠️ 措辞要准：本项目的**指纹层也走 `/chat/completions`**（与参照同协议），
   Responses 只用在 `effort` / `reasoning.mode` / juice 这条降档线上。
   差异点不是「我们用 Responses 而他们不用」，是**「我们两条线都有，他们只有一条」**。
2. **对照校准法 H/S/D**——用双方都提供且已独立确认正版的对照模型测出纯外壳效应再扣除。
   在已公开的实现里未找到第二家；IRIS 论文明确未处理 system prompt 注入。
   这恰好补上 `relay-radar` 那个循环论证的洞。
3. **参照从已确认正版端点自采**，而非从另一个中转站校准。

⚠️ **格局类结论的证据限制（必须随本文档传递）**：「横评是红海」这一判断部分依赖
tokenscanai / truthprobe / hvoy 三家**运营方自营且带 affiliate 的站点**（`[利益相关]`），
它们对自身覆盖面的宣称无法独立核实。GitHub 侧的项目清单是 `gh api` 直读元数据，不受此限制。

**明确不追求的**：成为公开工具、跑排行榜、服务他人。

---

## 方案概述

三层递进，成本逐层放大，只有前一层报警才进入下一层。

```
config/endpoints.json  ──►  [L0a 零请求画像]  0 次推理请求
                              · /api/status 开放接口（New API/One API 框架）
                              · GET {base}/models 清单（base 已含 /v1）
                              · 响应头特征
                                    │
                                    ▼
                            [L0b 能力探测]  ~25 次请求
                              · 参数接受度矩阵 14 项（effort 8 档 + reasoning.mode 2 项
                                + logprobs + seed + n + temperature）
                              · juice 探针（各 effort 档各 1 次 ≈ 8 次，只信红灯）
                              · 注入量截距（2 次）
                                    │
                                    ▼
reference/genuine-*.json ──►  [格子选择器]  0 次请求（纯本地计算）
                              读参照原始样本 → 逐格算 信号JSD / 噪声地板 / SNR
                              → 输出 L1 用的 top-3 格与 L2 用的活格清单及逐格 reps
                                    │
                                    ▼
                              [L1 快筛]  ~15 次请求（3 格 × 5 次，只采待验模型，走 chat.js）
                              S_screen = mean JSD(待验端点, 本地参照)   ← 不减噪声地板
                              → 与离线标定的 T_pass / T_fail 比 → 绿 / 需精确确认
                                    │
                                    ▼
                              [L2 精确]  180 次请求（6 活格 × 15 次 × 2 模型）
                              H = 对照模型 参照↔待测      （纯外壳差异）
                              S = 待验模型 参照↔待测      （待判定）
                              D = 待测端点上 待验↔对照    （真实模型差异的尺度）
                              全部减去噪声地板；bootstrap 出 S/H 的 90% 置信区间
                                    │
                                    ▼
                              [SQLite]  ──►  [横评聚合]  ──►  [Web UI / CLI 表格]
                                             分维度独立列，真实性列默认排序
```

**数据流**：全部出站请求经同一个出站目录（I-4）——指纹层走 `/chat/completions`，
L0b 与 reasoning 层走 `/responses`，L0a 走两个 GET。
**原始响应逐条写进该次运行的结果文件**（`var/runs/<id>__<tier>__<ts>.json`，含失败样本）。
指纹样本再经归一化 → 按格聚合成分布 → 统计层算距离与判定 → 写进同一文件的判定产物；
聚合层读多个结果文件拼成横评表。
🔴 **重跑边界**：结果文件 + 本地 `reference/` 足以让统计层**不重采就重算**——
前提是选格 / 每格 reps / L1 的两个阈值 / 参照版本都已写进 `meta`（见「结果文件约定」）。
**不是「只读结果文件」**：样本本身推不出这四样。
（里程碑 2 才把这些文件导入 SQLite。）

---

## 技术栈与环境

| 项 | 值 |
|---|---|
| Runtime | **Node.js ≥ 24**。开发机实测 **v26.3.0**。⚠️ 仓库现有 `CLAUDE.md` 写「实测 22.14」，需更新 |
| `package.json` `engines.node` | 从 `">=20"` 改为 `">=24"` |
| 为什么是 24 而不是 22.5 | `node:sqlite` 在 22.x 需要 `--experimental-sqlite` 标志才能加载，无标志可用是更晚的版本。**准确的下界未经本项目实测**（手边只有 v26.3.0），故取一个已知可用的 LTS 作保守下界。**真正的要求是「`require('node:sqlite')` 无 flag 可用」**——阶段 0 的里程碑命令就是这条要求的可执行形式，它比版本号更权威 |
| 包管理 | npm。**`src/` 与 `scripts/` 零运行时依赖**；`devDependencies` 也保持为空（用 `node --test`） |
| `ui/` 依赖 | 当前为零（`node:http` + 静态 HTML）。约束允许将来引入，引入时须记入 `CLAUDE.md` |
| 数据库 | `node:sqlite`（内置，无需安装） |
| 目标平台 | Linux x86-64 VPS（Docker），开发在 macOS |
| 容器基础镜像 | `node:24-bookworm-slim` 或更新的 LTS slim 镜像。🔴 **不得用 `node:22`**——`node:sqlite` 在 22.x 需要 `--experimental-sqlite`，而本文档明令不给代码加 flag；用 22 建出来的镜像会在 `require('node:sqlite')` 处直接崩，而 `docker build` 不执行代码、测不出来 |
| 入口 | CLI：`node scripts/<name>.js`；服务：`node ui/server.js` |
| 测试 | `node --test`（内置） |

**环境验证命令**（阶段 0 里程碑用）：

```bash
node -v                                                      # 期望 v24 或更高
node -e "require('node:sqlite');console.log('sqlite ok')"    # 期望打印 sqlite ok，且不带任何 flag
```

⚠️ **第二条是为里程碑 2 的存储层设的前置闸，里程碑 1 根本不用 `node:sqlite`——这是有意为之**：
基础镜像选错要到容器起来才崩（`docker build` 不执行代码），把它挪到里程碑 2 就是把这个失败
推到部署现场。**代价只有一条命令，值得早失败。**

**若第二条在某个版本上报错**，说明该版本还需要 `--experimental-sqlite`——升级 Node，
不要给代码加 flag（部署时 Docker、CLI、测试三处都要带 flag，是三个新的失败点）。

---

## 目录结构与模块边界

```
CLAUDE.md                      项目权威规则（本次要更新：Node 版本、零依赖边界、四层→三层）
LICENSE                        【新建】本项目 MIT 全文
README.md                      更新：三层协议与两档用法

config/
  endpoints.json               【新建】候选端点清单（不含 key）
  endpoints.example.json       【新建】示例
docs/plans/                    本 plan 所在

src/                           ← 零运行时依赖，golden test 覆盖
  contracts.js                 【新建·阶段 1 第一个交付】契约代码：判定语义八条的唯一事实源
  lib/jsonl.js                 流式 JSONL（不动）
  lib/config.js                【新建·阶段 0】端点配置加载器：读 endpoints.json、按 id 取端点、
                               从 auth_env 取 key、缺 key 返回 skip 标记（**里程碑 1 必需**）
  lib/db.js                    【新建·里程碑 2】node:sqlite 封装：建表、迁移、查询
  normalize/index.js           归一化（不动）
  stats/
    jsd.js  verify.js  distributions.js  divergence.js     （不动）
    noise.js                   【新建】噪声地板估计（split-half）与偏置校正
    bootstrap.js               【新建】S/H 比值的置信区间
    guards.js                  【新建】n_valid / 活格数 / 有效补全率三条守门规则
  probe/
    runner.js                  【改】只用 chat probe、逐格 reps、记录延迟/尝试次数/样本状态；**自己不重试**（重试在 client 内）
    cells.js                   【新建】格子选择器 + L1 阈值离线标定（信号/噪声/SNR/T_pass/T_fail）
    http/                      ← **I-4 的「唯一出站目录」**，必须容纳：指纹 POST、responses POST、L0a 的两次 GET
      chat.js / responses.js / errors.js
                               【建议·可自由增删】文件怎么切、导出叫什么由实施者定；
                               唯一的结构约束是 I-4（出站 HTTP 都在这个目录下）
  layers/
    l0-profile.js              【新建】端点画像（L0a 零请求 + L0b 能力探测）
    l1-screen.js               【新建】快筛
    l2-calibrate.js            【新建】H/S/D 精确校准
  probes/
    reasoning.js               生成式推理题 + minimax 求解器（不动）
    knowledge.js               策展知识题（不动，可选层）
    juice.js                   【新建】juice 探针与六档标定表读写

scripts/
  fetch-upstream-data.js       【改】增加 --verify：校验 data/upstream/ 完整性（不新增缓存逻辑）
  probe-endpoint.js            采集新参照（运维工具，不进主流程）
  verify-relay.js              【改】调用 l2-calibrate，180 次预算
  screen.js                    【新建】L1 快筛单端点
  profile.js                   【新建】L0 画像单端点
  compare.js                   【新建】横评入口：对 config 里全部端点跑指定档位并出表
  calibrate-probes.js          【改】六档标定（reasoning + juice）
  quick-check.js               【改】用 responses.js，日常降档巡检，结论写结果文件
  compare-baselines.js         【删除】
  calibrated-compare.js        【删除】

ui/                            ← **里程碑 2**；允许依赖（当前为零）
  server.js                    【新建】node:http，JSON API + 静态文件
  public/index.html            【新建】单页：横评表 / 端点详情 / 历史趋势
  public/app.js  public/app.css

test/
  golden/g0 g1 g2              【改】数据缺失时 **fail 并打印补救命令**；只有显式设
                               `LLMFP_ALLOW_MISSING_GOLDEN=1` 才降级为 skip
  helpers/upstream.js          【改】把「找不到数据就 skip」改成「抛错」，豁免开关在此实现
  probes.test.js               【改】扩充（逐格 reps + 429 重试 + 400 不重试）
  contract.test.js             【新建·阶段 1 起】判定语义八条（阶段 1 全部落地）
                               + 不变量表 I-N（**11 条，编号稀疏：I-1/2/3/4/5/6/8/9/11/14/16**）
                               一条一个用例；**I-N 各条在其「归属阶段」才加进来**，
                               否则 npm test 会因生产者不存在而红
  noise.test.js  cells.test.js                                 【新建】
  guards.test.js    bootstrap.test.js  db.test.js  server.test.js   【新建】
  fixtures/responses-sample.json      【新建·阶段 2】一次性抓的真实 Responses 响应体（脱敏后提交）
  fixtures/chat-request-snapshot.json 【新建·阶段 2】I-1 的请求体字节快照
  config.test.js                      【新建·阶段 0】配置加载器单测

deploy/                        ← **里程碑 2**
  Dockerfile  docker-compose.yml  cloudflared-config.example.yml   【新建】

vendor/pamela/
  LICENSE                      【新建】上游 MIT 全文 + 版权行
  ATTRIBUTION.md               【改】补版权行与 CC-BY 署名段
  ...                          其余不动

data/upstream/                 gitignored，完整 Zenodo 数据（可选）
baselines/                     gitignored，临时采样产物
var/                           gitignored，【新建】里程碑 1：`var/runs/*.json` 结果文件；
                               里程碑 2 起还放 SQLite 数据库文件
```

**模块边界**：`src/layers/*` 只编排，不含统计逻辑；统计一律在 `src/stats/*`（golden test 的管辖范围）；
**端点配置只由 `src/lib/config.js` 解析**——各 CLI 不得自己读 `config/endpoints.json` 或自己拼环境变量名
（五个脚本各写一份就是五份会漂移的副本）；
**`src/probe/http/*` 是唯一发出站 HTTP 的地方**（含 L0a 的两个 GET），其余模块不得直接 `fetch`；
唯一例外是 `scripts/fetch-upstream-data.js`（下 Zenodo 数据集，不是探针路径）。这就是 I-4。

---



## 复用、fork 与第三方代码

| 资产 | 固定版本 / commit | 使用方式 | 授权原文 | 对本项目用途的义务 | 交付动作 |
|---|---|---|---|---|---|
| **pamela 上游代码**（Zenodo `10.5281/zenodo.21278793`） | 2026-07-09 发布版，已 vendored 在 `vendor/pamela/` | 逐字复用归一化管线、prompts、color-lexicon | **MIT**（Zenodo API 字段 `license.id = mit-license` 直核）。义务句：*"The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software."* | 仓库内保留 MIT 全文 + 版权行。私有部署不构成分发，但仓库本身一旦被 clone / 分享即是复制件 | ☐ 新建 `vendor/pamela/LICENSE`（含 `Copyright (c) 2026 Tomáš Bruckner`）<br>☐ `ATTRIBUTION.md` 补版权行 |
| **pamela 数据集**（Zenodo `10.5281/zenodo.21278557`） | v1，2026-07-08 | golden test 的输入数据（一次性 `npm run fetch-data`，gitignored 不入库）；参考指纹库 | **CC-BY-4.0**（Zenodo API `license.id = cc-by-4.0` 直核）。§3(a)(1) 要求署名四要素；§3(a)(2) 允许用一个链接兜住；§4 明确 Sui Generis Database Rights 适用且允许 extract/reuse | 严格读，单人私有部署不触发 "Share to the public"。**但按触发处理，成本近零** | ☐ Web UI 页脚署名行<br>☐ `ATTRIBUTION.md` 署名段<br>☐ **注明「已修改」**（做了子集化与重排） |
| **`cenbonew/zing` 的 `clients/responses.py`** | 参考 `pushed_at 2026-06-08` 的版本 | **只读作参考实现**，用 JS 重写 `responses.js`；不复制代码 | **Apache-2.0**（LICENSE 文件 11347B + NOTICE 489B 实际存在） | 只做行为参考、不复制代码 → 无义务。**若将来直接复制任何代码片段，必须保留 LICENSE 与 NOTICE** | ☐ 在 `responses.js` 顶部注释注明「行为参考自 cenbonew/zing (Apache-2.0)，代码为独立实现」 |
| **`cuihuan/llm-gateway-bench` 的端点数据模型** | 参考 `pushed_at 2026-08-11` 的版本 | 借鉴 `gateways.json` 的字段设计与「缺 key 自动 skip」约定；不复制代码 | **MIT**（LICENSE 文件 1064B 实际存在） | 借鉴设计思路无义务；复制代码则需保留版权声明 | ☐ 在 `config/endpoints.example.json` 加 `"_comment"` 字段注明设计来源（**不能用字面 JSON 注释**——它自己的验收要 `node -e` 解析，注释会让解析失败） |
| **`haowang02/codex-candy-eval` 的题面** | 2026-07-09 版 | **不使用其代码**；仅把那道 41 颗糖的实例作为求解器的交叉验证用例 | 🔴 **无 LICENSE 文件、README 无授权声明 = 保留全部权利** | **代码不可复用。** 题面陈述的是数学事实、答案是数字，作为验证用例不构成代码复用 | ☐ 在 `test/probes.test.js` 注释注明用例来源与「未复用其代码」 |
| **IRIS**（arXiv:2607.20860 / `Photen/IRIS-audit`） | — | **本期不使用**（见 MVP 不做清单） | 代码 **PolyForm-Noncommercial 1.0.0**，数据 **CC BY-NC 4.0**（`gh api` 返回 `NOASSERTION`，仓库内为上述两个许可） | 自用非商业可用；**一旦本工具收费或商用即不可用** | ☐ 将来若引入 ε 估计，**照论文重新实现方法**（方法不受版权保护），**不复用其代码与数据集** |

🔴 **未列入本表的第三方代码不得进入承重路径。** 许可未知的资产先查清再用，顺序不能反。

---

## 外部平台与合规约束

| 平台 / 来源 | 本项目的具体用途 | 原文约束 | **证据结论** | **用户决定** | 设计应对 | 重估触发条件 |
|---|---|---|---|---|---|---|
| **OpenAI**（经第三方中转访问） | 对中转端点发探针请求判定模型身份 | ToU / Service Terms / Business Terms / Usage Policies 四份全文关键词扫描：**`benchmark` 命中 0 次**。约束义务人是 OpenAI 的 Customer；使用者与 OpenAI 就该链路**无合同关系** | **有条件允许** | 继续 | 无需改设计 | 若 OpenAI 新增直接约束终端用户的条款；若使用者转为 OpenAI 直接客户 |
| **OpenAI**（自建 cliproxyapi 网关，ChatGPT 订阅 OAuth） | **采集 `reference/genuine-*.json` 正版参照** | ToU "Registration and access"：*"You may not share your account credentials or **make your account available to anyone else** and are responsible for all activities that occur under your account."* Business Terms §3.1 禁 credential sharing / 转售账号访问；§3.3(i) 禁 *"violate or circumvent Usage Limits"*；§3.3(d) 禁 Reverse Engineer；ToU 禁 *"Automatically or programmatically extract data or Output"*。§14.1 把 §3.3 违约排除在责任上限之外。URL: `https://openai.com/policies/terms-of-use/`（Effective 2026-01-01）、`https://openai.com/policies/business-terms/`（Updated 2026-06-12） | 🔴 **明文冲突** | **已知情继续** | ① 现有 `reference/` 继续使用，**不主动采新参照**，仅在模型版本更新等必要时按需采；② 网关当前仅剩 1 个主号，暴露面小于原先 3 号池；③ 该链路**只用于采参照**，横评探针打的是中转，不走此链路 | 收到 OpenAI 警告或封号通知；网关重新扩为多账号池；本工具转为对外提供服务；使用者获得 OpenAI 官方 API 访问后应改从官方直连采参照 |
| **待测中转商**（relay-A 等 New API / One API 框架站点） | 发 15–180 次探针请求；读 `/api/status` 开放接口 | `GET https://<relay-A>/api/status`（2026-08-11 抓取）返回 `user_agreement_enabled: False`、`privacy_policy_enabled: False`；`/tos` `/terms` `/user_agreement` `/privacy` 四路径均为 SPA 空壳无实质内容；`/api/about` 返回空 | **未知**（无公开条款） | 继续 | **双向影响都要记**：无禁令，但也**无任何保护**——被风控封号 / 余额清零无条款可援引。设计应对：① 单端点单轮请求上限 180，不做压测；② 请求间保持默认并发（≤6），不刻意提速；③ 先在低余额账号上试跑 | 目标站上线服务条款；出现限流、风控或封号；单端点单轮请求数需要超过 180 |
| **hvoy.ai** | **本期不访问** | 用户协议第 9 条：*"未经事先书面授权，不得批量抓取、镜像、再发布、转售、作为替代数据源，或用于商业及竞争性数据服务。"*（`https://www.hvoy.ai/terms`，页面未标生效日期，2026-08-11 抓取） | **明文冲突**（若抓取其榜单） | 避开 | 已列入 MVP「不做」清单：不抓取其排名 / 掺水率做交叉对照。本工具在功能上正是其竞争性数据服务 | 若将来确需交叉对照，须先取得书面授权 |
| **Zenodo 数据集与代码** | golden test 缓存、参考指纹库、归一化管线 | 见「复用、fork 与第三方代码」表 | **允许** | 继续 | 履行 MIT 与 CC-BY 署名义务 | 上游发布新版本快照 |
| **Cloudflare**（Tunnel + Access 免费档） | 私有访问鉴权 | 定价页：Zero Trust Free Plan `$0 forever`，`50 user limit`；一次认证事件占 1 席位，同一用户跨应用仍占 1 席 | **允许** | 继续 | 单用户远在 50 席位内 | 用户数增长；Cloudflare 变更免费档 |

---

## 风险与应对

| 风险 | 信号 | 应对 |
|---|---|---|
| 🔴 **自建网关触发 OpenAI 封号**（上表明文冲突项的失效路径） | 网关日志出现 401/403；ChatGPT 账号收到违规通知 | 立即停用该网关采参照。`reference/` 已落盘的两份不受影响可继续用。若需新参照，改从 OpenAI 官方付费 API 采（需先开通账号） |
| **低比例掺假检不出**（掺假比例 ε ≤ 0.2） | 无——这正是问题所在 | **写进 UI 页脚与 README 的能力声明**。两篇独立论文互相印证这条边界：arXiv:2504.04715 报告 p≤0.2 时 MMD 检验功效塌到显著性水平；arXiv:2607.20860 报告 ε=0.3 时需 m≈80 且代价按 Θ(1/ε) 增长。**不假装能覆盖** |
| **参照过期**（厂商换权重后旧参照不代表正版） | 已知正版端点上 `S_screen` 无故上升；模型版本号变化 | 每季度检查；`reference/*.json` 的 `collected_utc` 在 UI 上随判定一起显示，超过 90 天标黄 |
| **格子选择过拟合单一模型对** | 换 subject/control 后死格判定明显变化 | 格子选择**每次现算**而非写死（决策 #4）；`cells.test.js` 只断言当前这对的结果，换对时重跑 |
| **juice 探针被伪造** | 无法直接观测 | 设计上已处理：**只信红灯不信绿灯**，juice 一致不作为通过依据，输出文案中明写 |
| **中转限流 / 封号导致采样中断** | 429 密集、连续超时 | **重试写死在两个 client 内部**（I-8 与判定语义⑥），次数默认 3、上限 5、越界前置报错；🔴 **`runner.js` 的 `withRetry` 整个删掉**，否则两层各 3 次 = 单探针最多 9 次请求。样本逐条写进结果文件（含失败条目），中断后可据此续采；`compare.js` 单端点失败不影响其余端点 |
| **静默少采导致分布偏移** | `n_valid` 低于预期而无报错 | 每次判定前过 `guards.js` 校验逐格 `n_valid`，**门槛逐层不同**（L1 = 本层请求的 reps=5，L2 = 10；用 10 卡 L1 会让它恒判 inconclusive）；不足的格子排除出均值并在输出中列出；活格不足时判 `inconclusive` |
| **「不设上限慢慢做」导致再次半途停滞** | 超过一个月没有新提交且里程碑 1 未达成 | 缓解而非根治：每个阶段的里程碑都设计为**独立可验证**，且**大部分离线**——阶段 1 与阶段 3 完全离线；阶段 0 需要一次性下载上游数据；阶段 2 除开头抓 fixture 的 **1 次**真实请求外全部离线；🔴 **阶段 4 起的完成条件依赖真实端点**（画像、快筛、校准、巡检都要真的打一次）。别把「离线可验」读成整段不花钱；里程碑 1 的验收锚定在「真的选一次型」而非代码完成度。⚠️ **使用者未设定熄火信号**，这一条只能靠里程碑结构缓解 |
| **Web 服务暴露**（**里程碑 2 才存在**） | 公网可直接访问 8787 | 里程碑 1 无 HTTP 服务，此风险尚不存在。里程碑 2 的既定应对：容器内绑 `0.0.0.0`（cloudflared 是另一个容器，必须如此），**公网隔离靠 compose 端口映射写死 `127.0.0.1:8787:8787`** + 不开防火墙端口，对外只经 Tunnel + Access；验收含「直连公网 IP 被拒」 |

---

## 参考资料

**方法论（一手）**
- Bruckner, T. (2026) *One Token Is Enough* — https://arxiv.org/abs/2607.10252（v1，2026-07-11；数据 https://doi.org/10.5281/zenodo.21278557，代码 https://doi.org/10.5281/zenodo.21278793）
- IRIS: budgeted black-box auditing of model substitution and routing dilution — https://arxiv.org/abs/2607.20860（2026-07-23；代码 https://github.com/Photen/IRIS-audit，PolyForm-NC）
- Cai et al., *Are You Getting What You Pay For?* — https://arxiv.org/abs/2504.04715（主张软件侧方法不足、需 TEE；`[利益相关]`，其自身推的就是 TEE 方案）
- KBF: Knowledge Boundary as Fingerprint — https://arxiv.org/abs/2605.29524
- Stability Monitor — https://arxiv.org/abs/2603.19022（同端点跨时间自比范式）
- Gao et al., *Model Equality Testing*, ICLR 2025 — https://arxiv.org/abs/2410.20247（31 个商业端点中 11 个偏离参考权重）

**平台与 API（一手）**
- OpenAI Responses API 参考 — https://platform.openai.com/docs/api-reference/responses（⚠️ WebFetch 直连 403，用 `r.jina.ai/` 前缀）
- OpenAI reasoning 指南（含 effort 取值与 reasoning tokens 计费） — https://developers.openai.com/api/docs/guides/reasoning
- Azure Foundry reasoning models（逐模型 effort 边界，2026-08-06 更新） — https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning
- OpenAI ToU — https://openai.com/policies/terms-of-use/ ｜ Business Terms — https://openai.com/policies/business-terms/

**部署（一手）**
- Workers 限制 — https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Zero Trust 定价 — https://www.cloudflare.com/plans/zero-trust-services/

**竞品**
- ToseaAI/llm-fingerprint-detector ｜ cenbonew/zing ｜ AetherCore-Dev/relay-radar ｜ cuihuan/llm-gateway-bench ｜ haowang02/codex-candy-eval（链接见「竞品与差异定位」表）

**调研覆盖度**：`覆盖度 = 不足`（28 个必查渠道格完成 26 格：prior art 的 **Reddit** 未查、
methodology 的 **Semantic Scholar 引用追踪** 因 429 未完成）；`命中 = 发现相关方案`。
按规则结论写为**「已发现相关方案，但调研覆盖不足」**。两处缺口对本 plan 的判定影响评估为低
（HN 数据显示该议题在英文社区基本不存在；被引论文发表仅 1 个月，0 引用属正常），
但**不因此改写为「完整」**。
