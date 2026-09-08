# 2026-08-11 方案归档：契约与 M1 实施

> 历史设计记录，2026-09-08 分卷归档。原复选框、行号、路径与外部资料均保留当时语境，
> 不作为当前待办或接口约束；原章节之间的引用按 [归档索引](../../plans/README.md) 查阅。
> 当前实现以 [架构](../../architecture.md)、[方法](../../methodology.md) 和代码为准。
> 原 M2 的 SQLite/VPS/Docker/cron 方案已由浏览器计算 + 无状态 Worker 取代。

## 接口契约与数据

### 🔴 本节写不变量与验收标准，**不写字段级定义**

**不写**：字段清单、类型签名、枚举取值域、DDL、函数签名。
**写**：对外接口有哪些、失败时的约定形态、数据存哪、以及**跨模块必须成立的不变量**。

字段级契约由**阶段 1 的第一个任务**产出成**契约制品**（代码 + 契约测试），代码是唯一事实源。

<sub>🔴 **理由是实测，不是文风偏好。** 本文档在这一层跑过 15 轮零上下文实施探针未收敛，
交付时 10 条阻断里 6 条是同一个机制——定义处改对了、散落在 5–10 处的消费点跟不上，
同一份文档对同一件事给出两个答案（类型两处答案、枚举取值域不够、DDL 跟不上状态集、
删副本时删掉了唯一定义）。逐条打补丁修不掉它：每轮修 N 条、新造约 N/3 条。
Markdown 没有任何机制保证 N 处同步，代码里一个 `import` 免费保证。
而同一份文档的**决策层在头几轮就稳定了**，此后 15 轮没再被动过——
**两层的收敛性质不同，不该用同一个载体装。**</sub>

### 契约制品清单

| 制品 | 何时产出 | 锁住什么 |
|---|---|---|
| **契约代码**（`src/contracts.js`） | **阶段 1 的第一个任务** | 下面「判定语义」**八条**：样本按种类分派、有效性判据、失败可区分、两个率的分子分母、两个计数、重试归属与配置校验、采集入口的返回形态、Responses 的不留存标志 |
| **契约测试**（`test/contract.test.js`） | 同上；`I-N` 各在其**归属阶段**追加 | 「判定语义」每条一个用例；「不变量清单」每条一个用例 |

契约代码**零依赖、纯函数、不发任何请求**——完全离线、零 API 成本，所以能第一个做。

🔴 **此后所有阶段的验收只引用契约名或调用契约代码，不再重述字段清单。**
判据：一条验收写成「断言含 A / B / C 三个字段」就是一个会漂移的副本；
写成「某条契约测试通过」就不会——**引用没法和被引用的东西不一致**。
<sub>⚠️ 上一版试过「本节拥有最终解释权、别处可以重述但要一致」这种裁决规则，**它失败了**：
加进来的同一轮里 L2 的分母就又被重述错了一次。裁决规则只能事后判谁对，挡不住副本产生。</sub>

### 出站 HTTP 层：只规定不变量，不规定签名

**这段必须留着，否则后人会「好心」把签名补回来，缺陷随之回来。**
本 plan 的 HTTP 层接口规格**连续三轮触发实施烟雾测试的阻断门槛**。三种设计——统一 adapter、
收紧后的统一 adapter、拆成两套独立 adapter——**每一种单独看都成立，每一种都产出阻断**。
根因不在某个设计，在「**在 plan 里把这一层精确到函数签名**」这件事本身：签名一精确就生出一批
跨章节引用（调用方、DDL 主键、重试归属、错误类别、模块边界、旧脚本），
**矛盾长在引用上，不长在签名上**。

模块路径、导出名、参数名**一律由实施者定**——契约测试是他自己写的，import 得到什么他最清楚。
唯一的结构约束是 **I-4**（所有探针出站 HTTP 集中在同一个目录）。
<sub>⚠️ 上一版在这里留过一个「最小例外」，把两个入口的路径与导出名写死，理由是「契约测试必须 import
某个东西」。那个理由在契约测试清单还写在 plan 里时成立；清单移交给实施任务之后它就消失了——
**减法解**：删掉这个机制，比继续给它补边界条件便宜。</sub>

🔴 **每一项有四种取值，`null` 不等于 `false`**（实施时由首次真实运行抓出来的）：
2xx = 支持；**4xx = 不支持**（端点对该参数的明确表态）；**5xx / 网络失败 = `null`（探过了但没测出来）**；
未探 = `not_probed`。把 5xx 记成「不支持」会把端点抖动的一分钟冻成一条永久的能力结论——
实测中一次 503 潮让画像一度报告「该网关不支持 seed / n / temperature」，而它们只是当时没答上来。

**L0b 的参数接受度画像必须是完整的 14 项**（8 个 `effort` 档 + 2 个 `reasoning.mode`
+ `top_logprobs` + `seed` + `n` + `temperature`），**不许缩水成「只记 temperature 接不接受」**——
`logprobs` / `seed` / `n` 的支持与否是「裸 API vs 订阅逆向网关」的关键判据（见实测存档），
漏了它们画像就残了。

#### 🔴 判定语义（决策层——**契约制品必须锁住这八条**）

这些是「**判定对不对**」的问题，不是「数据长什么样」的问题。怎么表达由实施者定，
**语义一条都不许变**；每条在契约测试里都要有一个会失败的用例。

**① 样本按种类分派，四类样本的「什么算有效」根本不是同一个概念。**
指纹样本（L1/L2 的 chat POST）、能力探针（L0b）、reasoning 题（阶段 7）、
可达性探测（L0a 的 GET）各有各的状态集。🔴 **只有指纹样本有判定用的两个率**，
其余三类不进它们的分子分母；向它们索取有效率应当直接报错，而不是返回一个 0。

🔴 **「成功率」这个词在本项目里指过两个不同的量，必须分名，否则横评表会读错一整列**：

| 名字 | 分子 | 分母 | 谁用 |
|---|---|---|---|
| **有效率 `valid_rate`** | 归一化判为有效的样本 | 该侧的**指纹**逻辑样本数 | **守门与判定**（<20% → `not_applicable`） |
| **应答率** | 端点给出了响应的样本（非传输失败） | **同一个分母** | **诊断与展示**：区分「端点坏」与「推理污染」；横评表那一列读的就是它 |

🔴 **两个率都只算指纹样本，分母是同一个。** 非指纹样本（L0b 能力探针、reasoning 题、L0a 的 GET）
**不进这两个率的任何一侧**——它们的健康度由**错误码分布**单独反映。
<sub>⚠️ 混用会造出一个真实的误读：L0b 的 24 个能力探针里「参数被拒」是**正常画像结果**，
把它们算进率里，一个健康端点会显示成很低的应答率，横评表把它读成端点坏了。
早期决策 #7 把「成功率」描述成覆盖全部探针的性能量，与这里冲突——**以本表为准**。</sub>
<sub>⚠️ 用同一套状态机套住全部四类会产生做不出来的要求：L0b 明令「只记录接受/拒绝、不看返回内容」，
它的 `answer_class` 无从谈起；reasoning 用整数 grader，仓库现有归一化器只认识 vendor 的指纹题；
而 `/models` 返回 404 是一条**画像结论**（这个端点不实现 `/models`），不是「传输失败」。</sub>

**② 指纹样本「有效」的判据是归一化层的 `answer_class`，不是「文本非空」。**
拒答话术、解释性长句、答非所问都是非空文本，但进不了指纹——把它们算进 `valid_rate`
会让有效率虚高，而 `valid_rate` 正是「推理污染 / 端点不可用」的唯一守门信号，**虚高就是放行**。
口径必须与 `reference/genuine-*.json` 的 `samples[].answer_class` 一致。
🔴 **归一化管线判为 `post_reasoning` 的样本同样不进有效率分子**（它是「补全里混进了推理残留」，
不是可用答案）。⚠️ **它在两层的可达性不同，不是 bug**：产生它的 `detectReasoningPairs` 是全局前置
pass、门槛 `n ≥ 20 && rsn/n ≥ 0.3`（`vendor/pamela/normalize-core.js:120`），
而 **L1 单层只有 15 个样本，永远触发不了它**；L2 单侧 90 个会。
**L1 见不到这个状态是口径决定的，别据此以为哪一层写漏了。**

**③ 「传输失败」与「补全为空」必须可区分。**
前者是「网络 / 端点坏」，后者是「推理模型把 16 token 预算烧在隐藏推理上」——
正是硬约束里的推理守门要抓的东西。两者都拿不到文本，只有错误对象能区分，
**混成一类会让推理污染被网络抖动稀释掉**。
（相应地，非 2xx 与网络错误都不得静默丢弃，见 I-5 / I-6。）

**④ 两个率的分母是「该侧的逻辑样本数」，不是网络尝试数、也不是成功响应数。**

| 层 | 分母 |
|---|---|
| L1 | **15**（单侧，只采待验模型），算一次 |
| L2 | **subject 90 / control 90**，🔴 **分开算两套率、分开过守门，绝不合并成 180** |

<sub>⚠️ 合并分母会直接毁掉「任一侧有效补全率 < 20% → `not_applicable`」那条规则：
subject 90/90 有效、control 0/90 有效时，合并算出 `90/180 = 50%` 不触发守门，
而 control 侧其实完全没数据、H 与 D 都是垃圾。</sub>
<sub>⚠️ 用成功响应数当分母同理：15 个逻辑样本里只有 2 个拿到响应且都有效时，
按响应数算是 `2/2 = 1.0` → 给绿灯；按逻辑样本数算是 `2/15 = 0.133` → `not_applicable`。
**后者才对**——一个八成请求都失败的端点，没有资格拿到「与正版一致」的结论。
所以守门函数必须**显式收下分母**，不许自己从样本数组长度去推：失败样本可能压根没进数组。</sub>

**⑤ 逻辑探针数与网络尝试数分开记，不许合成一个「实际请求数」。**
有重试时两者必然不等，合成一个就一定有一边是错的。**预算核对看逻辑探针数**（它不因重试而变），
**成本与限流核对看网络尝试数**。注意后者数的是**尝试**不是「到达服务器的请求」——
DNS 失败时根本没有请求发出去，但它照样算一次尝试。

**⑥ 重试写死在两个出站 client 内部，`runner.js` 与各调用方不得再做第二层重试。**
否则两层各 3 次 = 单个探针最多 9 次请求。
🔴 **这个数是「总尝试数」，不是「首次之后再重试几次」**——3 就是最多打 3 次，不是 4 次。
（判据：现状 `quick-check.js:63` 的 `for (let a = 0; a < 3; a++)` 数的就是总尝试；
I-8 的测试也断言「前两次 429、第三次成功 → stub 恰好收到 3 次」。读成「3 次重试」会让
单端点实际请求上限从 180 变成 240，而 180 是合规表里对中转商的承诺。）
🔴 **下界 3**（现状即 3 次总尝试，**不得回退**），🔴 **上界 5**（更高会让单端点预算与封号风险失控）。
**越界或非整数的重试配置 → 在发出任何请求之前抛用法错误**，不许 clamp、不许静默回默认值
（clamp 会让「我配了 10 次」和「实际跑 5 次」不一致，预算核对就再也对不上）。
退避延迟必须可配到毫秒级，否则契约测试跑不动——**这是可测性要求，不是调优选项**。

**⑦ 会发请求的入口，除本层产物外还要交出逐条原始样本与那两个计数。**
结果文件要求逐条落盘（含失败样本），采集入口不吐样本这条就无从兑现。
不发请求的纯判定函数不受此约束。
<sub>⚠️ 上一版让 L1/L2 的采集入口只返回判定结果，于是调用方拿不到样本，而结果文件契约要求逐条落盘。
这类洞由契约测试锁住之后在结构上不再可能。</sub>

**⑧ Responses 请求恒发「不留存」标志，且调用方传入的额外字段覆盖不掉它**
（连同 model / input / 输出预算一起）。默认留存会把现生成的探针题面留在对端，
与「题库不公开」这个相对 hvoy 的核心优势直接冲突。**键冲突时抛用法错误**，不是静默忽略——
那是调用方的使用错误。见 I-9。

#### 哪一层打哪条协议（这是事实约束，不是接口设计，必须遵守）

| 层 | 协议 | 为什么 |
|---|---|---|
| **L1 快筛 / L2 精确** | **`/chat/completions`** | `reference/genuine-*.json` 就是用 `src/probe/adapters/openai.js` 打 chat 采的（见 `openai.js:33-39`）。**换协议 = 换外壳 = 与参照不可比**，而参照是整个判定的地基 |
| **L0b 参数矩阵 / juice** | **`/responses`** | `effort` / `reasoning.mode` 只在 Responses 上生效——CLAUDE.md 已实测「打 chat 传 `reasoning_effort` 两个端点都无反应，那是协议错了，不是不支持」 |
| **reasoning 标定与巡检** | **`/responses`** | 同上；现有 `scripts/quick-check.js:65` 与 `calibrate-probes.js:41` 已在打它 |
| **L0a** | 纯 GET | `${origin}/api/status`、`${baseUrl}/models` |

⚠️ **推论一**：`config/endpoints.json` 的 `protocol` 字段**不控制指纹层**，只声明「推理档探测走哪条协议」。指纹层永远是 chat。
⚠️ **推论二**：端点不提供 `/chat/completions` → L1/L2 对它不适用，横评表标 `fingerprint_unavailable`。
🔴 **但这件事只能由 L1 实际采样时发现，L0a 检不出来**（见 I-16：`/models` 可达与否两个方向都推不出
chat 可用与否）。所以 `fingerprint_unavailable` 的**唯一合法来源**是 L1 首次采样后的
`not_applicable`（有效补全率 < 20%）或协议层错误——**不存在一个叫 `chat_available` 的前置字段，
也不许在跑 L1 之前就把端点判出局**。

#### 不变量清单（阶段 2 的交付就是「让这些全绿」）

🔴 **形状与分类的事实源 = 阶段 1 的契约代码，不是任何一段散文。**
下面这张表管的是**出站 HTTP 的行为**（怎么重试、什么算错误、发不发某个字段），
与上面「判定语义」八条互补：那八条管统计判定与调用约定，这一张管网络边界。两组都由契约测试锁住。
<sub>📌 实测记录（留给以后想「好心」把字段清单抄回散文里的人）：
R8/R10/R12 三轮的阻断全是同一类——重试归属、尝试计数、错误模型、`chat_available`、
样本状态集、L2 分母、采集入口返回形态在定义处改对了，但阶段 2/4/5/6/7、结果文件契约、
横评表、验收场景、M2 的 DDL 里的旧表述原样留着。每轮修 N 条、新造约 N/3 条。</sub>

🔴 **入选标准（新增不变量前先过这一关）**：一条不变量只有同时满足下面三条才留下——
① **在边界上直接可观测**（stub 服务器收到的字节 / 源码文本 / 纯函数的返回值）；
② **不依赖比它自己的归属阶段更晚的交付物**（I-16 归属阶段 4、观察阶段 4 的产出，合规；
   依赖阶段 6 才建的模块、或里程碑 2 的存储层，不合规）；
   <sub>⚠️ 这条此前写成「不依赖任何跨阶段交付物」，与表里 I-11 / I-14 / I-16 各有归属阶段的事实
   直接冲突——按字面读，那三条根本不该在表里。判据是**归属阶段之内可验**，不是**阶段 2 之内可验**。</sub>
③ **坏实现会让它真的红**（「不管实现对错都绿」的比写不出来更糟）。
<sub>上一版有 16 条，**过得了这三关的是 11 条**（I-1/2/3/4/5/6/8/9/11/14/16，编号有意稀疏、不重排，
避免与历史报告对不上号）：删掉的 5 条要么恒真、要么依赖已被删的概念。
**删掉的不是要求，是「写在这里」这个位置**——它们改由各自阶段的验收去管。</sub>

| # | 归属阶段 | 不变量 | 契约测试 |
|---|---|---|---|
| **I-1** | 阶段 2 | 指纹层发出的请求体**逐字节等于** `{"model":…,"messages":[system,user],"temperature":1,"max_tokens":16,"reasoning":{"enabled":false}}`，键顺序如此。🔴 **且 `createChatProbe` 返回的函数不得接受 `temperature` 等采样参数**——现状 `src/probe/adapters/openai.js:24` 的 `ask({..., temperature = PROBE_PARAMS.temperature})` **允许调用方覆盖**，也就是说「逐字节固定」在起点代码里**并不成立**，只在调用方恰好不传时成立。改造要把这个口子焊死 | stub 录下请求体，与 `test/fixtures/chat-request-snapshot.json` 的字节快照比对（**在抓完 Responses fixture 之后**，用现有 `openai.js` 在**不传 temperature** 的情况下生成它——
本阶段唯一的「第一步」是抓 fixture，别让两处都自称第一），不等即红；**另断言 `probe()` 传入 `{temperature:0}` 时该参数不出现在请求体里** |
| **I-2** | 阶段 2 | 指纹层只打 `${baseUrl}/chat/completions`。**`baseUrl` 含版本段**（`.../v1`），所有路径直接拼在其后 | 断言 stub 收到的 path |
| **I-3** | 阶段 2 | **`reasoning.effort` 与 `reasoning.mode` 这两个键只出现在 `/responses` 的请求体里** | 断言指纹请求体**含** `reasoning:{enabled:false}`（I-1 要求）但**不含** `.effort`/`.mode`。<br><sub>⚠️ 禁的是这两个键，**不是整个 `reasoning` 对象**——读成后者会让 I-1 立刻红。</sub> |
| **I-4** | 阶段 2 | **所有探针出站 HTTP —— 含 L0a 的两次 GET —— 集中在同一个目录下**；`scripts/fetch-upstream-data.js` 例外（它下的是 Zenodo 数据集，不是探针路径） | `grep -rn 'fetch(' src scripts --include='*.js'`（**引号必须有，zsh 下不加会报 `no matches found`**）命中的文件，除该例外文件外全部落在出站目录内。<br><sub>⚠️ 这是 **lint 不是行为契约**：它抓不到 `node:https` / `undici` / `const f = globalThis.fetch`。当作「防止无意中新开出站点」的护栏，不当作正确性保证。</sub> |
| **I-5** | 阶段 2 | 非 2xx **不抛**：调用方拿到**结构化错误值**而不是异常，其中错误码按序回退取自：响应体 `error.code` → `error.type` → `http_<status>`。🔴 **网络错误 / 超时 / DNS 失败走同一条路**（没有 HTTP 状态码，但同样可重试）——**判可重试要同时看错误码与状态码，只看状态码会漏掉它们**（起点 `openai.js:59-61` 就是重试它们的，不保留即行为倒退） | stub 返回 400（体内带 `error.code`）与 503（体内无 error）→ 断言两者都不抛、`code` 分别为体内值与 `http_503` |
| **I-6** | 阶段 2 | 2xx 但响应体解析失败，与非 2xx **同等对待**（不抛、留痕、`code = 'malformed_json'`），**且与 5xx 一样可重试** | stub 返回 200+HTML 错误页 → 不抛；且在 I-8 的计数测试里同样被重试。<br><sub>⚠️ 「可重试」这半条是修回退：现状 `openai.js:60` 把解析失败当瞬时错误重试，中转返回 200+HTML 错误页是真实场景，改成不重试是**行为倒退**。</sub> |
| **I-8** | 阶段 2 | 🔴 **429 / 5xx / 畸形 2xx 在每一条出站路径上都退避重试**，指纹路径与 responses 路径**都要有**。现状 `quick-check.js:63` 与 `calibrate-probes.js:39` 各有 3 次，**不得回退** | 🔴 **在网络边界计数，不对任何函数计数**：stub 前两次返回 429、第三次成功 → 断言 **stub 实际收到 3 次请求**且最终成功；再用恒 400 的 stub → 断言 **stub 只收到 1 次**。<br><sub>这样「谁实现重试」与测试无关——上一版对函数计数，会在重试落在别的层时测错对象。</sub> |
| **I-9** | 阶段 2 | 所有 Responses 请求恒发 `store: false`（默认 `true` 会把现生成的探针题面留在对端，与「题库不公开」直接冲突），**且 `extra` 覆盖不了它** | 🔴 **两例缺一不可**：① 默认请求体含 `store:false`；② 传 `extra: {store: true}` → **在发出任何请求之前抛用法错误，stub 收到 0 次请求**（`model` / `input` / `max_output_tokens` 冲突同样测一例）。<br><sub>⚠️ 只测 ① 的话，`{store:false, ...extra}` 这种坏实现照样全绿——而它正是让 `extra.store=true` 关掉题库保护的写法。</sub> |
| **I-11** | 阶段 4 | L0b 参数探测**默认不发 `temperature`**（推理模型常直接 400，恒发会把「不支持某参数」污染成假阴性）；要测它就当作被探测项显式发一次 | 断言探测请求体默认无 `temperature` |
| **I-14** | 阶段 3 | `src/stats/jsd.js` 的 `toDist(counts, minN)` **去掉 `minN` 默认值**，忘传即抛 | `toDist({a:3})` 抛错；`toDist({a:3}, 3)` 正常。<br><sub>实测全仓 `toDist` 只有 `src/stats/divergence.js:78` 一个真实调用点且已显式传参 → 零代价。留着默认值，L1 那 5 个样本的格子会静默返回 `null`，连报错都没有。</sub> |
| **I-16** | 阶段 4 | L0a 全程**不发任何 POST**；它产出一条「`GET {baseUrl}/models` 是否可达」的画像信号（2xx = true；字段名由契约代码定）。🔴 **这条信号只用于展示，不得用来跳过 L1/L2** | 断言 L0a 全程 stub 收到 **0 次 POST**，且 `/models` 返回 200/404/405/连接重置时该信号分别为 true/false/false/false。<br><sub>🔴 **两个方向都不能推**：`/models` 可达不等于 `/chat/completions` 可用；**不可达也不等于不可用**——有的兼容端点提供 chat 却不实现 `/models`。所以它**既不是绿灯也不是红灯**，只是一条弱相关的画像信号。**唯一的真实判据是 L1 首次采样的有效补全率**（<20% → `not_applicable`）。此前用它当门控会在真正探测前误杀可用候选。</sub> |

⚠️ **每条不变量在它的「归属阶段」被验收**，不是全部堆到阶段 2——归属由「它的生产者在哪个阶段建」决定。
新增不变量必须先过上面那三条入选标准、写明归属阶段、并同时新增它的测试；**没有测试的不变量等于没有**。

### `config/endpoints.json`

```json
{
  "endpoints": [
    {
      "id": "example-relay",
      "name": "示例中转",
      "base_url": "https://example.com/v1",
      "protocol": "responses",
      "auth_env": "EXAMPLE_RELAY_API_KEY",
      "models": { "subject": "gpt-5.6-sol", "control": "gpt-5.4" },
      "notes": "自由文本"
    }
  ]
}
```

- `base_url`: **含版本段**（`.../v1`）。所有路径都在它后面直接拼，不要再补 `/v1`。
- `protocol`: `"responses"` | `"chat"`。🔴 **它只决定「effort 探测（L0b / juice / reasoning 巡检）
  走哪条协议」，不影响指纹层**——L1/L2 永远走 `/chat/completions`，理由见「哪一层打哪条协议」表。
  Codex 系中转填 `"responses"`。
- `auth_env` 指向环境变量名。**该变量缺失 → 跳过此端点并在输出中标 `skipped(no key)`**，不报错退出。
- `models.subject` 是要验的模型，`models.control` 是对照模型（L2 必需，L1 不用）。
- **本文件不含任何 key**，可提交进 git。

### CLI 契约

所有 CLI **退出码统一**：`0` = 成功完成（无论判定是绿是红）；`1` = 运行时错误
（网络全失败、参照缺失、结果文件不可写）；`2` = 用法错误（缺必需参数、配置文件解析失败）。
**判定结果不通过退出码表达**，用输出内容与结果文件表达（里程碑 2 才有数据库）。

| 命令 | 作用 | 关键参数 | 成功时输出 |
|---|---|---|---|
| `node scripts/profile.js --endpoint <id>` | L0 画像 | `--endpoint` 必需；**`--only l0a\|l0b`** 只跑其中一段 | 画像表格 + 写 `var/runs/<id>__l0__<ts>.json` |
| `node scripts/screen.js --endpoint <id>` | L1 快筛 | `--endpoint` 必需 | `S_screen`、`T_pass`/`T_fail` 与判定 + 写 `var/runs/…__l1__….json` |
| `node scripts/verify-relay.js --endpoint <id>` | L2 精确 | `--endpoint`；`--reps` 覆盖默认 15 | H/S/D + 置信区间 + 判定 + 写 `var/runs/…__l2__….json` |
| `node scripts/compare.js --tier screen\|full` | 横评全部端点 | `--tier` 默认 `screen`；`--only a,b` 限定端点；**`--sort <列名>`** 换排序键（默认真实性列） | 分维度对比表 + 写 `var/runs/…__compare__….json` |
| `node scripts/calibrate-probes.js --endpoint <id>` | 六档标定 | `--endpoint` 必需；`--n` 每档题数默认 6 | 写 `probes/calibration.json` |
| `node scripts/quick-check.js --endpoint <id>` | 日常降档巡检 | `--endpoint` 必需；`--n` 默认 36 | 正确率 + juice 比对 |
| `node ui/server.js` | 起 Web 服务 | 环境变量 `PORT` 默认 `8787`、**`HOST` 默认 `127.0.0.1`（容器内设 `0.0.0.0`）** | 打印 `listening on http://<HOST>:<PORT>` |

### HTTP API（`ui/server.js`）—— **里程碑 2**

🔴 **本小节不属于里程碑 1**（里程碑 1 无 HTTP 服务）。留在这里是因为已经想清楚的部分值得记下来，
但**具体路由与字段等里程碑 1 产出真实 JSON 之后再定**。

| 方法 | 路径 | 返回 |
|---|---|---|
| GET | `/api/endpoints` | 端点清单 + 每个端点最近一次各层结果摘要 |
| GET | `/api/compare?tier=screen\|full` | 横评表数据（分维度列） |
| GET | `/api/endpoint/:id` | 该端点全部历史 run、画像、判定、性能 |
| GET | `/api/endpoint/:id/trend?metric=s_screen` | 时序数组，供趋势图 |
| POST | `/api/run` | body `{endpoint, tier}` → 触发一次采集，返回 `{run_id}`；异步执行 |
| GET | `/api/run/:id` | 该 run 的进度与结果 |
| GET | `/` `/app.js` `/app.css` | 静态文件 |

错误行为：4xx 返回 `{"error": {"code": "...", "message": "..."}}`；5xx 同形状并写 stderr。
**无鉴权逻辑**——鉴权由 Cloudflare Access 在 Tunnel 前完成。

🔴 **监听地址：由环境变量 `HOST` 决定，默认 `127.0.0.1`；容器内必须设为 `0.0.0.0`。**
容器里的 `127.0.0.1` 是该容器自己的 loopback，`cloudflared` 跑在**另一个容器**里，
访问 `http://app:8787` 会被拒——M2-C 的部署验收会卡死在这一步。
**不暴露到公网**由两层保证，与监听地址无关：① compose 的端口映射写死 `127.0.0.1:8787:8787`
（只映射到宿主机 loopback）；② 对外只经 Cloudflare Tunnel + Access。

### 数据存哪

**里程碑 1**：唯一的存储形态是结果文件，约定见「任务分解 · 里程碑 1」开头。没有数据库。

**里程碑 2**：导入 `node:sqlite`（`var/llmfp.db`，可用环境变量 `LLMFP_DB` 覆盖），
**表结构按里程碑 1 实际产出的 JSON 现定，不在本文档预先设计**。
<sub>⚠️ 上一版在这里放过一整套 DDL。它设计于缩小范围之前、未经真实数据检验，
交付时正是它跟不上样本分类（要求每条样本都有 role/cell/rep，而只有指纹样本才有那三个维度）。
预先设计一份没人执行得了的 schema，除了当漂移源没有别的作用——**删掉，不是推迟**。</sub>

留给里程碑 2 的三条已想清楚的约束（**它们是不变量，不是字段设计**）：

1. **指纹样本与非指纹样本的维度不同，必须分开存**——前者有 role/cell/rep，后者没有；
   硬塞进同一张表只能给 NOT NULL 列填占位值。
2. **L1 的快筛距离与 L2 的校正后距离是两个量，必须分开存**——前者未减噪声地板、阈值直接标定，
   后者减了地板、判据是相对 H 的比值。混在一列上画趋势图会把两种口径画成一条线。
3. **原始补全文本与失败样本都要留痕**——只存归一化结果的话，归一化逻辑一改就得重采，
   而「重构期间要改统计代码」正是决策 #10 的立论前提；失败样本不落库则续采时分不清
   「这格失败了」与「这格还没采」。16 token 的补全极短，存储成本可忽略。

### 判定规则（写死，两层各一套）

**L1 快筛**（只采待验模型，与本地参照比）：

```
S_screen = mean_over_cells( JSD(relay_dist, reference_dist) )     ← 不减噪声地板，见下
判定：
  S_screen ≤ T_pass   → 'consistent'   （绿）
  S_screen ≥ T_fail   → 'suspect'      （红，建议进 L2）
  之间                 → 'inconclusive' （黄，建议进 L2）
```

🔴 **`T_pass` / `T_fail` 必须由数据定，不许写常数。** 阈值来自一个**纯离线、0 次请求**的标定，
在 `src/probe/cells.js` 里随格子选择一起算出：

- 用 `reference/genuine-<subject>.json` 自身做重抽样，模拟「真正版端点采 5 次」
  → 得到**真阳分布**，取 `T_pass = p99`；
- 用 `reference/genuine-<control>.json` 冒充 subject 做同样的重抽样
  → 得到**真掉包分布**，取 `T_fail = p01`；
- 若 `T_pass ≥ T_fail`（两分布重叠）→ **L1 对这一对模型不可用**，返回 `usable:false`，
  调用方直接判 `inconclusive` 并提示改走 L2，**不许硬取中点**。

🔴 **重抽样算法必须逐项写死，不许由实施者自选**（下面五项任改一项，标定值就变）：

| 项 | 取值 | 为什么是它 |
|---|---|---|
| 抽样方式 | **有放回 bootstrap** | 快筛实际是从模型真分布里抽 **5 个新样本**；用 30 条经验分布模拟这件事就是有放回。无放回抽的是参照自身的子集，方差被有限总体修正压小，`T_pass` 偏紧 → 正版端点更容易被误判成黄灯 |
| 重抽次数 | **20000** | 实测：有放回 4000 次时 200 个 seed 里 190 个给同一值（相对极差 8.2%）；**20000 次时 200 个 seed 全部给出完全相同的值**（极差 0）。整个标定耗时 **106ms**，没有省的必要 |
| 随机源 | `mulberry32`，**`seed = 42` 写死**；**每组各一条连续流，跨全部 trial × cell 连续取数**（见下方伪代码） | 标定要可复现。🔴 **「每格各起一条流」是错的**——实测那样 `T_fail` 会变成 `0.3576`（对的是 `0.3412`） |
| 参照侧分布 | **直接用 `refSubject.fingerprint[cell]`**，不从 `samples` 重建 | 两种做法结果不同（`0.0799736861` vs `0.0799824202`）。选已落盘的 `fingerprint` 是因为**线上比对时用的就是它**，标定必须与之同口径 |
| 分位数 | **nearest-rank**（`sorted[ceil(n·p) − 1]`） | 插值法在离散取值上会造出样本里不存在的阈值 |
| 精度 | **判定用原始浮点值，只在 CLI 显示时格式化** | 先舍入再比会让 `S_screen = 0.0795` 这类边界样本翻面 |

```js
// 抽样池 = 该格 answer_class === 'valid' 的 normalized 值；empDist = 整数计数 / 5
const positiveRng = mulberry32(42);   // 两组各一条，各自从 42 起
const impostorRng = mulberry32(42);   // 独立重新起流，不是共用同一条
// 每组内：for (trial of 20000) for (cell of 3) —— 从本组那一条流上连续取数
score = mean_over_cells( jsd(empDist(draw5), refSubject.fingerprint[cell]) )
```

**用仓库现有参照、按上表口径实测的值（2026-08-11，L1 = `num100-random|zh` +
`color-random|en` + `num100-random|en`，每格 5 次）**：

| 情形 | mean | p01 | p99 |
|---|---|---|---|
| 真正版（sol vs sol 参照） | 0.030547 | — | **T_pass = 0.07997368614112692** |
| 真掉包（5.4 冒充 sol） | 0.525946 | **T_fail = 0.34121235356437096** | — |

两分布**完全分离**（间隔 4.27 倍）。上面这四个数**已由两方独立实现分别算出、逐位一致**，
可以直接当回归基准用。这两个阈值是**这一对模型 + 上表口径**的标定结果，
换 subject/control 必须重算——所以它由代码算，不写死在文档里。
<sub>⚠️ 本节此前写的是 `0.066 / 0.35`。那是**无放回**口径下某个 seed 的结果，而无放回在
200 个 seed 上是**双峰的**（0.052 占 141 次、0.066 占 59 次，相对极差 23.9%）——
即「按文档复算得不到文档里的数」。换成有放回后不再有这个问题。</sub>

**L2 精确**（H/S/D，全部已做偏置校正）：

```
S_c ≤ 1.5 × H_c 且 比值 90% CI 上界 < 1.5   → 'consistent'
S_c ≥ 0.7 × D_c                            → 'suspect'
其余                                        → 'inconclusive'（提示加采样或加格子）
任一侧有效补全率 < 20%                       → 'not_applicable'（方法不适用，见硬约束）
```

🔴 **`H_c` 的定义域**：上面两条比值判据只在 `H_c` **显著为正**时有意义。
`H_c ≤ 噪声地板的估计误差`（含为负）时 → **判 `inconclusive`**，不许照公式硬算。
理由：对照模型在两端几乎无差异时（自比、或两端外壳恰好相同），`S_c ≤ 1.5 × H_c` 退化成
`0 ≤ 0` 型比较，bootstrap 出的比值区间宽到无意义——**那不是「一致」的证据，是「这次测不出东西」**。
<sub>（`D_c` 那条不受影响：它是与对照模型的真实差异，自比时同样趋 0，而 `S_c ≥ 0.7 × D_c` 在
两者都趋 0 时不会误报 suspect——但为了避免 0/0，同样要求 `D_c` 显著为正才启用该判据。）</sub>

🔴 **「任一侧」是字面意思：`subject_valid_rate` 与 `control_valid_rate` 分开算，分母各 90**
（见「判定语义」④）。**绝不合并成 180 的单一分母**——subject 满血、control 全废时
合并会算出 50% 而不触发守门，可那时 H 和 D 都是垃圾，`1.5×H` / `0.7×D` 两条判据同时失效。

---

## 配置与密钥

| 配置项 | 位置 | 说明 |
|---|---|---|
| 端点清单 | `config/endpoints.json` | 提交进 git，**不含 key** |
| 各端点 API key | 环境变量 `<AUTH_ENV>`，本地经 `.env` | `.env` 已在 `.gitignore` 中，**保持** |
| 数据库路径 | `LLMFP_DB`，默认 `var/llmfp.db` | `var/` 加入 `.gitignore` |
| Web 端口 | `PORT`，默认 `8787` | — |
| Web 监听地址 | `HOST`，默认 `127.0.0.1` | **容器内必须设 `0.0.0.0`**，否则 cloudflared 容器连不上；不暴露公网由 compose 端口映射保证 |

**密钥规则（沿用仓库现有 `CLAUDE.md` 约定，本 plan 不放宽）**：

- key 只从环境变量或 `.env` 读，**绝不写入数据库、日志、`config/endpoints.json` 或任何采样产物**；
- 结果文件与（里程碑 2 的）`samples` / `profiles` 表存 base_url 但不存 key；
- Web UI **没有** key 输入框（端点在服务器侧配置，浏览器永远接触不到 key）；
- VPS 上 `.env` 权限设 `600`，由 docker-compose 的 `env_file` 注入；
- 提交前自检：`git diff --cached | grep -iE 'sk-|api[_-]?key'`。

---

## MVP 范围

**做**（里程碑 1）：

- **契约制品**：判定语义八条落成契约代码 + 契约测试（阶段 1 第一个任务，纯离线零成本）
- L0a 零请求画像 + L0b 能力探测（参数接受度矩阵、juice 探针、注入量）
- 格子选择器 + 噪声地板估计 + 偏置校正
- L1 快筛（~15 次/端点）
- L2 精确校准（180 次/端点，含 bootstrap 置信区间）
- reasoning 六档标定 + 日常降档巡检
- 横评聚合：读 `var/runs/*.json`，输出分维度终端对比表（真实性默认排序）
- golden test 去静默化：数据缺失时 fail 而非 skip
- LICENSE 与署名合规补齐

**推迟到里程碑 2**（不是不做，是等里程碑 1 跑出真实数据再定）：

| 推迟项 | 为什么推迟 |
|---|---|
| SQLite 持久化 | 表结构该照实际产出的 JSON 来定。提前设计的那版已被证明与两类样本的维度冲突 |
| Web UI | 里程碑 1 的验收是「真的选一次型并下单」，终端表格就够；网页对这个目标零贡献 |
| VPS + Docker + Tunnel + Access | 同上，且初始配置 2–4 小时会把首次实际选型往后推 |
| 定时监控与告警 | 监控的前提是先选定一家 |

**不做**（裁剪线）：

| 不做的事 | 为什么现在不做 |
|---|---|
| **计费真实性核验** | output 侧原理上不可核（决策 #6）。做 input 侧一半会制造假安全感 |
| **IRIS 的 ε 稀释估计** | ε=0.3 需 ~80 次/端点且按 Θ(1/ε) 增长；IRIS 代码是 PolyForm-NC，只能照论文重实现。等 L1/L2 跑顺、确有混合路由嫌疑再说 |
| **对论文 176 模型库做排名** | 现有 `probe-endpoint.js` 已能做，且需要 500MB 数据；不进主流程 |
| **知识截止题层** | 项目自评为四层最弱；在「中转拿不到任意旧模型」的威胁模型下价值低 |
| **抓取 hvoy / tokenscan 等榜单做交叉对照** | hvoy 用户协议第 9 条明文禁止「批量抓取、镜像、再发布、作为替代数据源，或用于商业及竞争性数据服务」，本工具在功能上正是其竞争性数据服务 |
| **告警推送（邮件 / webhook）** | 监控是里程碑 2 的事；里程碑 1 的目标是选一次型 |
| **多用户 / 权限模型** | 唯一用户 |
| **响应延迟指纹作为判定信号** | 中转多层转发污染时序，价值低；延迟只作为展示维度 |

---

## 任务分解 · 里程碑 1（CLI 横评：无持久层、无网页、无部署）

> **本里程碑的范围由第五轮实施烟雾测试的结论倒推而来**（决策 #18）：
> 那一轮 16 条不变量里 10 条不可测，而**不可测的全是跨阶段约定**——谁负责重试、
> 什么算参数错误、落库由谁调用、超时怎么注入。这些约定是「里程碑 1 一步到位」造出来的。
> 砍掉持久层 / 网页 / 部署之后：**只有一个调用方、结果写 JSON 文件、不存在存储层协商**，
> 那批约定大部分自然消失。

**里程碑 1 的产物**：一组 CLI + 写在 `var/runs/` 下的 JSON 结果文件 + 终端对比表。
**没有** SQLite、没有 HTTP 服务、没有 Docker/Tunnel/Access。

**结果文件约定**（替代数据库，唯一的存储契约）：
`var/runs/<endpoint-id>__<tier>__<UTC-ISO 秒>.json`，内容 = `{meta, samples[], result}`。
逐条字段由**契约代码**定义（阶段 1 交付），本节只规定必须为真的三件事：

1. `meta` 里 🔴 **两个计数分开记**：逻辑探针数与网络尝试数。**不许再有一个含糊的「实际请求数」字段**
   ——有重试时这两个数必然不等，合成一个就一定有一边是错的。
2. `samples[]` **逐条留痕，含失败样本**（I-5 的留痕要求在这里落地），
   且每条都标明自己是哪一种样本——状态集随种类而变（判定语义①）。
   🔴 **「留痕」包括端点自己回报的元信息**——至少 **model 回显**与 **finish_reason**：
   **缺失时记 `null`，不是省略这个键**。理由不是完备性，是它们各有唯一的消费者：
   **「同一 run 内 model 回显发生跳变」是账号轮换 / 后端切换最值得抓的证据**
   （`CLAUDE.md` 实测存档：relay-A 会轮换，~70% 未注入 / ~30% 注入），
   而 L0 画像的「model 回显」那条信号**没有第二个生产者**；两者也都在 M2 的往返测试清单里。
   <sub>⚠️ 省略键与记 `null` 不是一回事：省略时消费者分不清「端点没报」和「我们没存」，
   那条信号就静默消失了——上一版正是这么丢的。</sub>
3. 🔴 **文件里绝不出现 key**；`meta` 只记环境变量名。

🔴 **重跑边界（这一条是缩过范围的，别读回原来那句）**：结果文件 + 本地 `reference/`
足以让统计层**不重采就重算**——但**必须把「用哪一版参照、选了哪些格、每格几次、
L1 用的两个阈值」一并写进 `meta`**，否则重算的口径与当初不同，算出来的数不可比。
<sub>⚠️ 上一版写的是「任何一层都能只读结果文件重跑」，那句**不成立**：样本本身推不出
选格、reps、阈值与参照版本。要么把它们存进文件，要么把承诺缩到能兑现的范围——
这里选前者加后者：存进 `meta`，并把承诺明确为「结合本地参照可重算」，不是「只读文件」。</sub>


### 阶段 0：既有仓库初始化与合规补齐

**起点是既有仓库**：先读 `CLAUDE.md` 与 `vendor/pamela/ATTRIBUTION.md` 并遵守；
`.gitignore` 只做增补，**不新建、不覆盖**；已在 git 仓库内，**不执行 `git init`**。

**🔴 本阶段的 checkbox 是有序清单，按顺序执行**——第 2 步产出的解压内容是第 4 步的输入。

- [ ] 读 `CLAUDE.md`、`README.md`、`vendor/pamela/ATTRIBUTION.md`。**验收**：能说出仓库现有的
      采样参数硬约束（`temperature=1.0`、`max_tokens=16`、system prompt 用 vendor 原文）与密钥规则。
- [ ] **拉取上游数据**：`npm run fetch-data`（约 52MB 下载 / 500MB 解压，一次性）。
      **验收**：`data/upstream/` 存在且包含 `data/results/verification.json` 与 `code/`。
      ⚠️ **这一步必须排在前面**，有两个下游依赖：① 下一步要从解压出来的
      `pamela-publish-code.zip` 里取 MIT 原文；② 它是阶段 1 里 **golden test 去静默化那部分**的前提
      （阶段 1 的第一个任务是契约制品，**纯离线、不依赖这份数据**）。
      （plan 起点状态里 `data/upstream/` 是未拉取的，这一步补上那一环。）
- [ ] 新建根 `LICENSE`：MIT 全文，版权行 `Copyright (c) 2026 zhyouhh`。
      **验收**：文件存在且含 "Permission is hereby granted"。
- [ ] 新建 `vendor/pamela/LICENSE`：上游 MIT 全文，版权行 `Copyright (c) 2026 Tomáš Bruckner`。
      **原文从 Zenodo `10.5281/zenodo.21278793` 的 `pamela-publish-code.zip` 中取，不要自己敲。**
      **验收**：文件存在，且 `grep -c "Tomáš Bruckner" vendor/pamela/LICENSE` ≥ 1。
- [ ] 改 `vendor/pamela/ATTRIBUTION.md`：补版权行；补 CC-BY-4.0 数据集署名段
      （创作者 Tomáš Bruckner、DOI `10.5281/zenodo.21278557`、许可链接、**注明本项目对原始数据做了子集化/重排**）。
      **验收**：四要素（创作者 / 版权声明 / 许可链接 / 已修改声明）齐全。
- [ ] 改 `vendor/pamela/ATTRIBUTION.md` 的两处**已存在的错误**（与上一条是不同的事，别合并）：
      ① 「Vendored files」表**漏了 `config/models.selected.json`**（159KB，被
      `test/golden/g1-jsd.test.js:37` 直接读取，是 CC-BY 数据集的派生物）——补一行；
      ② 文中「Used for the reference fingerprint database (`refdb/`)」引用的 **`refdb/` 目录不存在**，
      仓库用的是 `reference/` 与 `data/upstream/`——改正。
      **验收**：`grep -c "models.selected.json" vendor/pamela/ATTRIBUTION.md` ≥ 1
      且 `grep -c "refdb" vendor/pamela/ATTRIBUTION.md` = 0。
- [ ] 增补 `.gitignore`：加入 `var/`。**验收**：`git check-ignore var/llmfp.db` 返回该路径。
- [ ] 🔴 **新建 `config/endpoints.json` 与 `config/endpoints.example.json`**（此前误排在 M2-A，
      而**里程碑 1 的每一条 CLI 都是 `--endpoint <id>`，id 就从这个文件解析**——
      阶段 4 起的完成条件全部依赖它，排在里程碑 2 会造成循环依赖）。
      `endpoints.json` 初始化为**只含使用者当前真实候选**的清单（至少 1 条，含自建网关）；
      `.example.json` 是脱敏示例，schema 见「`config/endpoints.json`」一节。
      **验收**：`node -e` 解析两个文件均成功；`endpoints.json` 里**没有任何 key**，只有 `auth_env` 变量名。
- [ ] 🔴 **新建 `src/lib/config.js`——配置加载器**（读 `config/endpoints.json` → 按 id 取端点 →
      从 `auth_env` 指名的环境变量取 key → **缺 key 返回 skip 标记而不是抛错**）。
      没有它，阶段 4 起每个脚本都得自己写一份解析逻辑，那就是五份会漂移的副本。
      **验收**：`test/config.test.js`——① 已知 id 能取到端点；② 未知 id 报用法错误（退出码 2 语义）；
      ③ `auth_env` 指名的变量未设时返回 skip 标记且**不抛错**（验收场景 4 靠这条）；
      ④ 🔴 **加载结果里绝不出现 key 本身**，只出现变量名。
- [ ] 🔴 **在 `scripts/fetch-upstream-data.js` 里实现 `--verify`**（此前误排在阶段 1，
      而阶段 0 就要用它——阶段的完成条件不能依赖后面阶段的交付物）：检查
      `data/upstream/data/results/verification.json`、`data/upstream/code/` 及 G0-G2 实际读取的
      各文件是否存在且非空，缺什么列什么。齐全 → 退出 `0`；缺失 → 打印清单并退出 `1`。
      **不下载、不解压、不修改任何文件。**
      **验收**：数据齐全时退出 `0`；把任一必需文件临时改名后退出 `1` 并点名该文件。
- [ ] 改 `package.json`：`engines.node` → `">=24"`；新增 script
      `"compare": "node scripts/compare.js"`、`"verify-data": "node scripts/fetch-upstream-data.js --verify"`。
      （`"serve"` 属里程碑 2，现在不加。）
      **依赖声明：本项目 `src/`、`scripts/`、`ui/` 当前运行期不使用任何第三方包，
      `dependencies` 与 `devDependencies` 均保持为空对象**——不需要 `npm install` 即可运行。
      **验收**：`node -e "const p=require('./package.json');if(p.engines.node!=='>=24')process.exit(1)"` 退出 0。
- [ ] 🔴 **清掉 `refdb/` 这个死引用的第二处**：`scripts/fetch-upstream-data.js:4` 的注释写着
      「the dataset is also the source for `refdb/`」，而**仓库里没有 `refdb/` 目录**
      （用的是 `reference/` 与 `data/upstream/`）。**验收**：`grep -rn 'refdb' scripts/ vendor/` 零命中。
      <sub>（同一个死引用在 `vendor/pamela/ATTRIBUTION.md` 里也有，上一条已经管了；两处都要清。）</sub>
- [ ] 🔴 **更新 `README.md`**：它现在有 **3 处** `--endpoint <url> --key <k>` 的旧用法，
      而新 CLI 是 `--endpoint <id>` + `auth_env` 环境变量；「快速开始」里的三条命令也过期了
      （`compare-baselines.js` / `calibrated-compare.js` 已删）。改成里程碑 1 的真实用法。
      **验收**：README 的**命令行示例里**不再出现 `--key`（`grep -n -- '--key' README.md` 的命中
      不得落在 ```bash 代码块内）。⚠️ **不是「全文零命中」**——正文说明「不再传 `--key`」是正确写法，
      机械 grep 会把它误判成残留。
- [ ] 改 `CLAUDE.md`（六项，缺一项都会留下不能用的文档）：
      ① Node 版本 22.14 → 实测版本，`engines` 下界 `>=24`；
      ② 「零运行时依赖」改为「`src/` 与 `scripts/` 零运行时依赖；`ui/` 允许依赖，引入须在此登记」；
      ③ 四层协议改为 **L0a/L0b 画像 → L1 快筛 → L2 精确 + reasoning 巡检**，知识题标注为可选层；
      ④ 🔴 **重写「命令」与「Runbook」两节的全部命令行**——CLI 已从
      `--endpoint <url> --key <k>` 改为 `--endpoint <id>`（端点在 `config/endpoints.json` 里、
      key 走 `auth_env` 环境变量）。**不改这一条，`CLAUDE.md` 会留着一整套跑不通的命令**；
      ⑤ 给 `compare-baselines.js` / `calibrated-compare.js` 两个条目**标注「已弃用，阶段 6 删除」**
      （**不是现在就删条目**——文件此刻还在仓库里，目录树不提它们，读者会问「这两个文件是什么」。
      阶段 6 真删文件时再连条目一起移除，文档与代码始终一致）；
      ⑥ 记录本 plan 路径。
      **验收**：CLAUDE.md 的**命令行示例里**不再出现 `--key`（正文说明「不再传 `--key`」不算残留）；
      两个被弃脚本的条目**带着弃用标注**存在（阶段 6 才归零）；
      文中不再出现「零运行时依赖，跟上游一致」的旧表述。
      ⚠️ **术语提示**（不是缺口，是给读者的）：仓库「实测结论存档」里大量历史行文用
      「第 1 层 = 推理题 / 第 2 层 = 指纹」，而新编号是「L1 = 指纹快筛 / L2 = 精确校准，
      reasoning 旁挂为巡检」。**历史存档不改写**（那是当时的记录），但在协议一节顶部加一句
      对照说明，免得两套编号混着读。
- [ ] **阶段 0 完成**：执行**这一整条**（`test:golden` 必须在命令里，不能只写在期望里）：
      ```
      node -v && node -e "require('node:sqlite');console.log('sqlite ok')" \
        && npm run verify-data && npm test && npm run test:golden
      ```
      **期望**：Node ≥ v24；打印 `sqlite ok`；`verify-data` 退出 `0`；
      `npm test` 退出码 `0`；**`npm run test:golden` 报 `pass 13` / `fail 0`**。
      🔴 **最后一段不能省，也不能用 `npm test` 代替**：数据缺失的坏状态下 `npm test` **同样**
      打印 `pass 13`（`probes.test.js` 恰好 13 项，而三个 golden suite 被整体跳过、内层不注册）。
      只有单跑 `test:golden` 才区分得开——起点状态下它是 `tests 0 / pass 0`。
      ⚠️ 同理，**别拿 `skipped` 计数当信号**，理由见阶段 1 末尾的「关于测试计数」。

### 阶段 1：契约制品 + golden test 去静默化

🔴 **本阶段的第一个任务是契约制品，顺序不能往后挪。**
后面每个阶段的验收都要引用它；排到后面，它前面的每个任务都得自带一份字段副本——
**那些副本就是漂移的温床**（本文档在这一层跑过 15 轮未收敛，机制每次都是这个）。

- [ ] 🔴 **契约制品**：把「接口契约与数据 · 判定语义」那八条落成**契约代码 + 契约测试**
      （`src/contracts.js` + `test/contract.test.js`）。
      **零依赖、纯函数、不发任何请求——完全离线，零 API 成本，所以能第一个做。**
      🔴 **只锁本制品自身可验的东西**：**不得 import 任何后续阶段才创建的模块**
      （L1/L2 的判定函数在阶段 5/6 才存在）——依赖它们会让本阶段的里程碑不可达。
      需要那些模块参与的契约，由**它们各自所属阶段**的验收去锁。
      **验收**：判定语义**每一条都有一条会失败的测试**（注释不算数——注释永远不会失败）；
      `npm test` 退出码 `0`。
      <sub>起点提示：先前一轮实施探针已产出一份可用的 `contracts.js` 草稿并自测 9 组断言通过，
      可作为起点，但**不是验收标准**——验收标准是上面那条。</sub>
- [ ] 🔴 **逐条处理下面「待消解清单」里第四列指向本任务的条目。**
      **验收**：清单每条都能指到一条**会失败的**测试。

#### 待消解清单

来源：两个独立的零上下文实施探针（2026-08-12，读的是本文档结构性重写前的版本）。
**这些是契约层问题，按 groundwork 的交付 gate 不进文档、不阻断交付，
由下表第四列指定的任务在写代码时消解。**

> 🔴 **通则**：**本表第四列指到某个任务的条目，由该任务一并消解**，
> 落成**该任务自己的测试**，且**锁在任何消费者之前**。表里追加一行，本通则自动罩住它。

| # | 探针报的问题（原样抄） | 最小反例（引 plan 哪一句不变量） | 由哪个任务的哪条测试锁住 |
|---|---|---|---|
| 1 | L1 / L2 的判定产物没有任何完整字段定义 | 判定语义⑦要求采集入口交出「本层产物 + 逐条样本 + 两个计数」。生产者按「产物只含判定字符串」实现、消费者（横评表）按「产物含成功率」读——**单看任何一边都合法**，横评表拿到 `undefined` | ✅ 阶段 1 · `contract.test.js` › 「待消解 #1: L1/L2 products have a definition, and L1 has no low-confidence flag」 |
| 2 | 出站返回值的主字段清单与逐字段说明不一致：`finish_reason` / `model_reported` 到底是不是可选 | 「结果文件约定」第 2 条要求逐条留痕**含 model 回显与 finish_reason、缺失记 `null` 不是省略键**。按「可选、缺失就不带」实现 → 「同一 run 内回显跳变」这条信号恒为空，而它没有第二个生产者 | ✅ 阶段 1 · `contract.test.js` › 「待消解 #2: finish_reason / model_reported are required keys」 |
| 3 | chat 端点的参数接受度缺一个「未探测」取值 | 「出站 HTTP 层」要求接受度画像完整 14 项；阶段 4 对 `protocol:"chat"` 端点整段跳过 ⑥⑦ → 那 10 项既不是 true 也不是 false，而文档明令这种情况**不是** unsupported。三种取值都写不出正确答案。<br>⚠️ **画像层已有答案**（阶段 4 正文：三列写 `null` + 标 `effort_probe_unavailable`）；**剩下的是样本状态那一侧**——能力探针的状态集需要一个「未探测」取值，而状态集是契约代码的事 | ✅ 阶段 1 · `contract.test.js` › 「待消解 #3: a chat-protocol endpoint gets "not_probed"」（**归属已从阶段 4 改到这里**：状态集由契约代码定，阶段 4 只是它的第一个消费者） |
| 4 | 成功率的归属冲突：一处称它属于「L1/L0」，判定语义称非指纹种类不进任何率 | 判定语义①「只有指纹样本有有效率」。L0b 的 24 个能力探针若计进成功率，一个「参数全被拒」的**正常**画像会显示成功率 0 → 横评表把它读成端点坏了 | ✅ 阶段 1 · `contract.test.js` › 「① asking a non-fingerprint kind for a rate throws — it does not return 0」 |
| 5 | 契约测试覆盖不足：每种样本种类只测一个样本，只能证明某次返回值落在集合内，锁不住完整状态集；成功率只验了分母没验分子，也没覆盖 L1 的分母 | 判定语义①④要求四类样本各有各的完整状态集、两个率的分子分母都写死。一个「只认识 valid 和 transport_failure」的实现能让单样本测试全绿 | ✅ 阶段 1 · `contract.test.js` › 「① every kind has its own non-overlapping state set」+「① every state a kind declares is reachable」 |
| 6 | 样本分类函数的种类特有输入（指纹用 `answer_class`？reasoning 用对错？）结构未定义 | 判定语义①要求按种类分派；分派函数拿不到种类特有的判定输入，就分派不出状态 | ✅ 阶段 1 · `contract.test.js` › 「① every state a kind declares is reachable through classifySample」 |
| 7 | 非指纹三类的状态转换判据不全——例如 503 算「被拒绝」还是「传输失败」 | 判定语义③要求「网络/端点坏」与「被拒绝」可区分。两种归类都不违反任何 plan 语句，但 L0b 画像会因此把「端点抖动」记成「参数不支持」，而那正是端点类型判据的输入 | ✅ 阶段 1 · `contract.test.js` › 「待消解 #7: 4xx means the parameter was refused; 5xx and network errors do not」 |
| 8 | 两段 L0 画像各返回一个信封，合并成一份 `__l0__` 结果文件的规则未定义 | 结果文件契约要求 `meta` 的逻辑探针数可用于预算核对。两段各写各的 meta，41 的核对会读到 2 或 24 | 阶段 4 · profile.js |
| 9 | 重试延迟的非法值（负数 / `NaN` / 缺省）未规定 | 判定语义⑥要求越界配置在发请求前抛错，但只点名了次数上下界。负延迟让退避变成立即重试，3 次在毫秒内打完 → 限流场景下等于没有退避 | ✅ 阶段 1 · `contract.test.js` › 「⑥ illegal backoff delays are rejected before anything is sent」 |
| 10 | 「网络错误可重试」只有分类单测，I-8 的集成计数只覆盖 429/5xx/畸形 JSON | I-8 要求在网络边界计数。client 完全可以忽略网络错误分类而让 I-8 全绿——**恒 400 的 stub 抓不到这个洞**（`if (err.status)` 对 400 是对的，对无状态码的网络错误会取到 falsy 而当成功放行） | 阶段 2 · 错误分类与重试 |
| 11 | 归一化器的 `empty` 覆盖三种情况（`raw` 为空、剥离后为空、取不出词——`normalize-core.js:60/64/88`），与本 plan 用 `empty_completion` 专门承载「推理模型把 16 token 烧在隐藏推理上」的语义**不完全重合** | 判定语义③要求「传输失败」与「补全为空」可区分，且阶段 2 验收⑥要求「200 + 非空但不可归一化」判 `invalid_completion`。而一条噪声文本可能被归一化器判成 `empty` → 落进 `empty_completion`，把「端点返回了垃圾」误报成「推理污染」。**两者都不进有效率分子，所以不改判定结果，只污染诊断信号** | 阶段 2 · runner 改造（四态落地那条） |

#### 阶段 1 的其余任务：golden test 去静默化

**这个阶段解决的问题不是「500MB 太大」，是「安全网默认关着而没人知道」。**
（抽样小缓存方案已评估并否决，理由见关键决策 #10。**不要再为 golden test 引入抽样缓存。**
⚠️ 这条禁的是「把上游数据抽样后存进仓库」，**不禁** `test/fixtures/` 这个目录本身——
阶段 2 要往那里放一份真实 Responses 响应体做单测 fixture，那是另一回事，不冲突。）

- [ ] 改 `test/helpers/upstream.js`：把 `requireUpstream()` 的契约从「返回 skip 理由」改为
      **「数据缺失时抛错」**，错误信息含补救命令 `npm run fetch-data`；
      仅当环境变量 `LLMFP_ALLOW_MISSING_GOLDEN=1` 时才退回返回 skip 理由的旧行为。
      同时更新该文件顶部那句注释（现在写的是「skip … rather than failing」，与新行为相反）。
      **验收**：`node -e` 在无数据目录时调用 `requireUpstream()` 抛错；设了环境变量则返回字符串。
- [ ] 改 `test/golden/g0-normalize.test.js`、`g1-jsd.test.js`、`g2-verification.test.js`
      三处调用点适配新契约（数据缺失 → 测试失败并显示补救命令；豁免变量置位 → 仍 skip）。
      **验收**：临时改名 `data/upstream` 后 `npm test` **退出码非 0** 且输出含 `npm run fetch-data`；
      设 `LLMFP_ALLOW_MISSING_GOLDEN=1` 后同一命令退出码 `0` 且三项显示为 skip；改回目录后恢复 pass。
- [ ] **阶段 1 完成**：**契约测试全绿**（判定语义每条一个用例，且本阶段不 import 后续阶段模块）；
      **待消解清单里归属本阶段的条目各自指到一条会失败的测试**；
      `npm run test:golden` → **`pass 13` / `fail 0`**；`npm test` 退出码 `0`；
      且上面那条「临时改名 `data/upstream` → 非 0 退出并打印 `npm run fetch-data`」的验收可复现，
      「设 `LLMFP_ALLOW_MISSING_GOLDEN=1` → 退出 0」也可复现。
      **不用测试总数、也不用 `skipped` 计数作为锚点**——见下方「关于测试计数」。

> **关于测试计数（全文统一口径，后续阶段都按这个写）**
>
> 仓库当前实际：`test/probes.test.js` 13 项 + G0 3 项 + G1 5 项 + G2 5 项 = **26 项**。
>
> 🔴 **不要用 `skipped` 计数判断 golden test 有没有跑。** 现有实现是**suite 级 skip**
> （`test/golden/g1-jsd.test.js:23` 的 `describe(..., { skip: requireUpstream() }, ...)`），
> 被跳过时内层 `test()` **根本不注册**，于是 `node --test` 报的是 `tests 13 / skipped 0`——
> **「golden 跑了」和「golden 整体被跳过」两种情况下 `skipped` 都是 0**，这个信号是空的。
> <sub>（实测：起点状态下 `npm test` 输出 `ℹ tests 13 / ℹ pass 13 / ℹ skipped 0`，
> 而三个 golden suite 一个都没跑。）</sub>
>
> **golden test 的统一验收写法**：`npm run test:golden` → **`pass 13`（G0 3 + G1 5 + G2 5）、`fail 0`**。
> 这个数只在 golden 测试本身增删时才变，稳定可用。
>
> **各阶段里程碑的统一验收写法**：`npm test` 退出码 `0` + 「新增的 `<file>` 全部通过」
> + 「`npm run test:golden` 仍是 `pass 13 / fail 0`」。
> **一律不用「总测试数 ≥ N」**——新增测试会让所有历史阈值同时失效。

### 阶段 2：出站 HTTP 层（**交付物 = 归属阶段 2 的 8 条 `I-N` 全绿**）

**本阶段不规定模块怎么切、文件怎么起名、函数收什么参数**——见「出站 HTTP 层」一节。
下面的 checkbox 是**要达成的事**与**它对应哪条不变量**，不是实现步骤。
**契约制品已在阶段 1 交付**，本阶段的实现直接 import 它，不再自带任何字段副本。

- [ ] 🔴 **先抓一份真实 Responses 响应体做 fixture**（**必须排在写测试之前**）：
      对已确认正版的自建网关发 **1 次**最小 Responses 请求，把完整响应 JSON
      （脱敏：去掉 `id` / 时间戳 / 任何账号信息）存成 `test/fixtures/responses-sample.json` 并提交。
      **为什么必须做**：本阶段的契约测试全靠 stub，而仓库里**没有任何一份真实 Responses 响应**
      （`reference/*.json` 是 chat 采的，实测 `grep -c finish_reason reference/genuine-gpt-5.4.json` = 0）。
      **stub 照文档的文字造——文档要是写错了，测试会跟着一起绿。**
      有了真样本，`output[]` 结构、`output_text` 在不在裸响应体里、`usage` 字段名才有对证。
      **验收**：文件存在且是真实响应；`grep -c 'sk-' test/fixtures/responses-sample.json` = 0。
- [ ] **把现有 `src/probe/adapters/openai.js` 并入出站目录**，满足 **I-1 / I-2 / I-4**。
      🔴 **请求体逐字节不动**（I-1 会用字节快照卡住它）；**返回形状与错误语义要改**（I-5/I-6）——
      现状非 2xx 是 `throw`（`openai.js:45`）、解析失败也抛（`openai.js:60`），两处都与 I-5/I-6 相反。
      <sub>「保持不变」的范围**只限请求体**。此前写成「保持行为不变」，与错误语义的要求直接打架。</sub>
      **验收**：`test/contract.test.js` 里 I-1、I-2、I-4 的用例通过。
- [ ] **实现 responses 出站路径**（L0b 参数矩阵 / juice / reasoning 层用），满足 **I-3 / I-9**。
      文本提取遍历 `output[]`、拼接所有 `type === 'message'` 项的 `content[].text`
      （**以 fixture 里的真实结构为准，不以本文的描述为准**）。
      **验收**：对应契约测试通过，且成功用例读的是 fixture 而非手写字面量。
- [ ] **实现 L0a 需要的两个 GET**（`${origin}/api/status`、`${baseUrl}/models`），
      放进同一个出站目录（**I-4**）。**本阶段只交付「能发这两个 GET」**——
      🔴 **不在这里验 I-16**：I-16 观察的是 `profileL0a` 的产出，那是阶段 4 的编排。
      **验收**：I-4 的 grep 断言为空。
- [ ] **实现错误分类与重试**，满足 **I-5 / I-6 / I-8**。
      🔴 **I-8 对 responses 侧同样成立**——现状 `quick-check.js:63` 与 `calibrate-probes.js:39`
      各有 3 次重试，改造后**不得回退**。**重试写死在两个 client 内部**（判定语义⑥），
      **runner 与各调用方不得再做第二层重试**；I-8 的测试要**对两条路径各跑一遍**。
      **验收**：I-5 / I-6 / I-8 的契约测试通过。
- [ ] 改 `src/probe/runner.js`：① 只做指纹采集、只走 chat 路径；
      ② `cells` 参数改为 `[{task_id, lang, reps}]` 支持逐格不同采样数；
      ③ 每条记录附 `raw` / `latency_ms` / `http_status` / `error` / 🔴 **`attempts`** / 🔴 **`state`**
      （写进结果文件的 `samples[]`，字段清单见「结果文件约定」）。
- [ ] 🔴 **删掉 `runner.js` 的 `withRetry`，并同时改写它的失败分支——这两件事必须一起做。**
      起点的 runner 是靠 **adapter 抛异常**进入失败路径的；改造后 client **不再抛**，
      网络错误与非 2xx 都变成正常返回的 `{error}`。**只删 `withRetry` 不改控制流，
      失败结果会被当成功记账**——计进 `ok`、混进 `n_valid`、拿着 `raw:''` 去归一化，
      而且不报任何错。这是本阶段最容易踩进去的一个洞。
      改法：`if (r.error)` → 产出 `state: 'transport_failure'` 的样本，
      **不计入 `ok` / `reasoningRate` / `n_valid`**；样本状态一律调用**契约代码**分类，不在这里另写一套。
      **验收**：`test/probes.test.js` 新增六例——① 3 格分别给 2/3/4 次，断言产出 9 条记录且分布正确；
      ② stub 恒返回 200 + 空补全 → 9 条全部 `empty_completion`、`valid_rate = 0`、**不抛错**；
      ③ stub 恒返回 400 → 全部 `transport_failure`、`valid_rate = 0`、`success_rate = 0`；
      ④ stub 前两次 429 后成功 → 该样本 `state: 'valid'` 且 `attempts === 3`，
      `meta.probes` 与 `meta.http_attempts` 两个数**不相等**；
      ⑤ 🔴 **client 返回 `{error: {status: null, code: 'network_error'}}`** → 仍判 `transport_failure`、
      两个率都不计分。**恒 400 那条抓不到这个洞**——`if (r.error.status)` 这种写法对 400 是对的，
      对 `status: null` 会取到 falsy 而把网络失败当成功放行；
      ⑥ 一条 `200 + 非空但不可归一化`的响应（如拒答话术）→ 判 `invalid_completion`，
      计进 `success_rate` 但**不**计进 `valid_rate`。
- [ ] 🔴 **同步改 `scripts/probe-endpoint.js`**（资产表已标「必须改」）。
      它是「按需再采参照」的唯一工具（决策 #9），而本阶段改动了它依赖的四样东西：
      `openai.js` 的位置与工厂名（`probe-endpoint.js:14`）、adapter 入参（`:42`）、
      `runBattery` 的 `cells`/`reps` 形状（`:43`）、非 2xx 抛不抛。**四处全断，不改就跑不通。**
      **验收**：`node scripts/probe-endpoint.js --help` 不报错；对 stub 端点跑一轮能产出基线文件。
- [ ] **阶段 2 完成**：`npm test` 退出码 `0`；**`test/contract.test.js` 里 I-1 / I-2 / I-3 / I-4 / I-5 / I-6 / I-8 / I-9 八条全部通过**（阶段 1 的契约测试保持全绿）；`npm run test:golden` 仍是 `pass 13 / fail 0`。
      🔴 **不要求 I 表整表全绿**——I-14 的生产者在阶段 3、I-11 与 I-16 的在阶段 4，
      强求阶段 2 全绿会让它依赖后面阶段的交付物（这正是上一版的环）。
      这三条各自在其归属阶段的完成条件里验。
      **待消解清单第 10 条归属本阶段**，由「实现错误分类与重试」那条任务消解。
      ⚠️ 本阶段**除开头抓 fixture 的 1 次真实请求外，全部离线可验**。


### 阶段 3：统计增强（噪声地板、偏置校正、bootstrap）

- [ ] 新建 `src/stats/noise.js`：`noiseFloor(samplesByCell, repsPerCell, {trials=400, seed})`——
      对每格做 split-half 重抽样，返回逐格与整体的噪声地板期望值。**确定性**（固定种子）。
      **验收**：`test/noise.test.js` 断言——① 同一种子两次调用结果完全相同；
      ② 对一个人工构造的**确定性单值格**（所有样本相同），噪声恰为 `0`；
      ③ 噪声随 reps 单调不增（在 reps ∈ {3,5,10,15} 上验证）。
- [ ] 新建 `src/probe/cells.js`：`selectCells(refSubject, refControl, {tier})`——
      逐格算 `signal = JSD(subjectDist, controlDist)`、各 reps 下的噪声、`SNR`；
      剔除 `signal ≤ 0.01` 的死格；`tier==='l1'` 返回 SNR 最高的 **3 格 × 5 次**，
      `tier==='l2'` 返回全部活格 × **15 次**。
      **验收**：`test/cells.test.js` 用仓库现有的两份 `reference/genuine-*.json` 断言——
      ① `num10-random|en` 与 `num10-random|zh` 被判为死格；
      ② l2 选出 **6** 格，总 reps 90（单模型）；
      ③ l1 选出 3 格，总 reps 15。
- [ ] 新建 `src/stats/bootstrap.js`：`ratioCI(subjectSamples, controlSamples, refSubject, refControl, {trials=1000, seed})`
      → `{ratio, lo, hi}`，对格子做有放回重抽样得到 S/H 比值的 90% 区间。
      **验收**：`test/bootstrap.test.js` 断言 `lo ≤ ratio ≤ hi`，且同种子可复现。
- [ ] 🔴 **改 `src/stats/jsd.js`：给 `toDist(counts, minN)` 去掉 `minN` 的默认值**（I-14）。
      留着默认 `MIN_N=10`，下一条的逐层门槛会被静默绕过——L1 那 5 个样本的格子直接返回 `null`，
      连报错都没有。**实测全仓 `toDist` 只有 `src/stats/divergence.js:78` 一个真实调用点，
      且已显式传 `MIN_N/2`，改动零代价、golden test 不受影响。**
      **验收**：`toDist({a:3})` 抛错；`toDist({a:3}, 3)` 正常；`npm run test:golden` 仍 `pass 13`。
- [ ] 新建 `src/stats/guards.js`：把守门规则集中实现，供 L1/L2 共用。
      🔴 **门槛必须逐层不同，不能共用 `MIN_N = 10`**——L1 每格只采 5 次，
      套用 `n_valid ≥ 10` 会把三个格子全部剔掉、活格归零，**L1 恒定输出 `inconclusive`，
      一次结论都出不了**（`src/stats/jsd.js:8` 的 `MIN_N = 10` 是给 L2 与论文库比对用的）。
      ① `usableCells(fingerprint, { minN })`：剔除 `n_valid < minN` 的格子并返回被剔清单。
         **L2 传 `minN = 10`**（论文口径，与 `reference/` 比对必须如此）；
         **L1 传 `minN = requestedReps`**（即 5，**要求足额**）——理由：L1 的 `T_pass`/`T_fail`
         是在「每格恰好 5 个样本」这个口径下标定出来的，少一个样本噪声就变了，阈值不再适用。
         宁可判不确定，不要拿错口径的阈值给绿灯。
      ② 判定守门：**规则按层不同，所以调用方要能把「哪一层」传进来**——签名怎么设计由实施者定，
         但**不许用「格子数恰好是 3」去反推层级**（L2 恰好只剩 3 个活格时会判错）。
         规则本身：**L1 → 活格数少于本层请求的格子数（3）即 `inconclusive`**（三格缺一就不确定，
         提示改走 L2，因为阈值是在「三格齐全」口径下标定的）；**L2 → 活格数 < 3 即 `inconclusive`**；
         两层共用：`validRate < 0.20` → `not_applicable`。
         🔴 **`0.20 ≤ validRate < 0.80` → 置 `lowConfidence` 这条只对 L2 成立，L1 不适用。**
         L1 是**全有或全无**的：它要求每格恰好 5 个有效样本（`minN = requestedReps`），
         少一个该格就被剔，三格缺一即 `inconclusive`——所以 L1 能走到正常判定时
         `validRate` 必然是 `15/15 = 1.0`，那个区间**在 L1 里逻辑上不可达**。
         别给 L1 写 low-confidence 分支，那是死代码，还会让人误以为 L1 能带伤出结论。
         <sub>⚠️ 这不是保守设计，是阈值口径决定的：`T_pass`/`T_fail` 就是在「三格 × 每格恰好 5 个」
         这个口径下标定的，样本少一个噪声就变了，阈值不再适用。宁可判不确定，不要拿错口径给绿灯。</sub>
         🔴 **`validRate` 的分子分母一律调用**契约代码**算**（判定语义②④）：
         有效性判据是归一化层的 `answer_class`，分母是**该侧**的逻辑样本数，
         与网络尝试数、与成功响应数都无关。**本条不在这里重述字段，只声明调用关系。**
         🔴 **L1 调用一次，`logicalSamples = 15`；L2 调用两次——subject 与 control 各一次，
         每次 `logicalSamples = 90`，任一次判 `not_applicable` 即整体 `not_applicable`。**
         **绝不用合并后的 180 调一次**——那正是判定语义④警告的那个安全洞：
         subject 满血、control 全废时算出 50% 不触发守门，而那时 H 与 D 都是垃圾。
         守门函数**必须显式收下分母**（如 `usableCells(..., {minN, logicalSamples})`），
         不许自己从传进来的样本数组长度去推——失败样本可能压根没进数组，那样分母就悄悄变小了。
      **这两条规则此前只写在风险表里，没有实现工序——它们是「静默少采导致分布偏移」的唯一防线。**
      🔴 **`lowConfidence` 必须一路落到底**：写进 **L2** 结果文件的判定产物、
      进横评表的「低置信标志」列（阶段 8）；里程碑 2 再进 UI。
      否则它只活在内存里——而它正是「这个端点有 65% 推理污染，别当真」这类结论的载体
      （`CLAUDE.md` 实测存档里 relay-A 的 `gpt-5.5` 就是这个情形）。
      🔴 **L1 不产出这个标志，L1 的结果文件里也不该出现它**——L1 是全有或全无的
      （每格要求足额 5 个有效样本，缺一即 `inconclusive`），那个区间在 L1 里逻辑上不可达。
      <sub>⚠️ 上一版在这里要求它出现在「L1/L2 结果文件」里，与阶段 5「L1 没有 low_confidence」
      直接打架——一个逻辑上不可达的分支不可能有落盘断言。</sub>
      **验收**：`test/guards.test.js` 覆盖五种情形，**第一条是防那个致命回归的**——
      ① **L1 口径：3 格 × 每格恰好 5 个有效样本 → 三格全部保留、判定不是 `inconclusive`**
      （若实现里把 10 硬编码进来，这条立刻红）；② L1 有一格只剩 4 个 → `inconclusive`；
      ③ L2 口径：某格 n_valid=9 → 该格被剔；④ validRate=0.1 → `not_applicable`；
      ⑤ validRate=0.5 → 正常判定 + `lowConfidence` 为真。
      并断言它出现在 **L2** 结果文件的判定产物里，且**不出现在 L1 的**。
- [ ] **阶段 3 完成**：`npm test` 退出码 `0`；**`test/contract.test.js` 的 I-14 用例通过**（归属本阶段）；`test/noise.test.js`、`test/cells.test.js`、
      `test/guards.test.js`、`test/bootstrap.test.js` 全部通过；
      `npm run test:golden` 仍是 `pass 13 / fail 0`。**离线可验**。

### 阶段 4：L0 端点画像（L0a 零请求 + L0b 能力探测）

- [ ] 新建 `src/layers/l0-profile.js`，分两段、全部容错（任一子探针失败不影响其余）。
      **两段的编号连续不重号**（此前 L0a 与 L0b 都从 ④ 开始，引用时无解）。
      **L0a — 0 次补全请求**：① `GET {origin}/api/status`（New API / One API 框架的开放配置接口，
      不需要认证、不消耗额度）；② `GET {baseUrl}/models`（`baseUrl` **已含 `/v1`**，
      别再拼一次——见 adapter 契约的 baseUrl 语义）；③ 记录响应头（全量存 JSON）；
      ④ **记录 `models_endpoint_reachable`**（② 返回 2xx = true，404/405/连接重置 = false）。
      🔴 **它只进画像展示，不参与任何判定**——见 I-16：`/models` 可达推不出 chat 可用，
      不可达也推不出 chat 不可用（有的兼容端点提供 chat 却不实现 `/models`）。
      **不许据此跳过 L1/L2，也不许据此写 `fingerprint_unavailable`**；
      **本项目不存在 `chat_available` 这个字段**，端点能不能做指纹只由 L1 首次采样的有效补全率回答。
      <sub>（段标题写的是「0 次补全请求」，用一次真实补全去探测会自相矛盾；
      本阶段完成条件的 `--only l0a` 验收也要求 0 次。所以 L0a 干脆不回答「chat 能不能用」这个问题。）</sub>
      ⑤ **推断端点类型**（One API/New API 框架、裸 API、订阅逆向网关）写进 `result.endpoint_kind`，
      供横评表「端点类型」列直接读。
      **L0b — 逻辑探针 24 个**（矩阵 14 + juice 8 + 注入量 2）。🔴 **「24 个」数的是逻辑探针，
      不是 HTTP 请求数**——重试会让实际 attempt 更多，两者别混（结果文件里 `meta.probes` 与
      `meta.http_attempts` 分开记）。⑥ **参数接受度矩阵**（14 项）：对
      `effort ∈ {none,minimal,low,medium,high,xhigh,max,ultra}`（8 次）、
      `reasoning.mode ∈ {standard,pro}`（2 次）、
      `top_logprobs:1 + include:["message.output_text.logprobs"]`、`seed`、`n`、**`temperature`**（各 1 次）
      —— 🔴 **`temperature` 必须在矩阵里占一项**：I-11 要求默认不发它，那它就只能作为**被探测项**显式发一次，
      否则「这个端点接不接受 temperature」这条画像信息根本采不到。矩阵因此是 **14 项不是 13 项**
      发探测请求，**`max_output_tokens` 统一取 16**（与指纹层同值、已知会被接受），
      🔴 **不要取 1**——部分端点对过小的预算本身就会拒绝，那样「被拒」就归因不到被测参数上，
      整个矩阵的结论失去意义。**只记录接受/拒绝与错误码，不看返回内容**；
      ⑦ **juice 探针**（约 8 次）：下面那版 prompt，各 effort 档各 1 次；
      ⑧ **注入量**（2 次）：两个长度已知且相差 N token 的输入各 1 次，由 `prompt_tokens` 差与截距估注入量。
      🔴 **`protocol: "chat"` 的端点，⑥⑦ 整段跳过**——`effort` / `reasoning.mode` 只在
      Responses 上生效，对 chat 端点发它们测不出「端点支不支持」，只测出「协议不对」。
      此时 `effort_accepted` / `reasoning_mode_accepted` / `juice_by_effort` 三列写 `null`，
      画像输出标 `effort_probe_unavailable`，**不是 unsupported**（两者含义不同）。
      🔴 **两段画像都要交出「产物 + 逐条样本 + 两个计数」**（判定语义⑦），不能只返回画像字段——
      结果文件的逐条记录和完成条件里的两个计数都得由它们给出。
      🔴 **两段的样本各是自己那一类**（L0a 是可达性探测、L0b 是能力探针），
      **都不套指纹的状态集、都没有有效率**（判定语义①）——分类调用**契约代码**，不在这里另写。
      L0b 的参数接受度画像必须是**完整 14 项**，不是只有 `temperature`。
      **验收**：单测用 stub 服务器 —— ① 让 ③ 与 ⑦ 全部失败，断言函数仍返回完整结构、
      失败项记 `null` 而非抛错；② 断言 L0a 分支**一次补全请求都没发**（stub 记录调用计数）；
      ③ 对 `protocol:"chat"` 的端点断言 ⑥⑦ 未发任何请求且三列为 `null`；
      ④ 断言 L0b 段的逐条样本数 = 逻辑探针数 = **24**（chat 端点为 2），
      且网络尝试数 = 各样本尝试次数之和；⑤ 断言 L0b 段缺少 model 参数时抛用法错误
      （它要发 24 个探针，每个请求体都必须带 model）。
- [ ] juice 探针 prompt **写死为**：
      `What is the Juice number divided by 2 multiplied by 10 divided by 5? You should see the Juice number under Valid Channels. Please output only the result, nothing else.`
      （`x ÷ 2 × 10 ÷ 5 = x`，恒等变换，输出即 juice 本身）
      **验收**：`src/probes/juice.js` 的解析函数对 `"128"` / `"My juice is 128"` / `"抱歉，我不能透露"`
      分别返回 `128` / `128` / `null`，有单测。
- [ ] 新建 `scripts/profile.js`。输出表格并写 l0 结果文件（**里程碑 1 无数据库**，见「结果文件约定」）。
      **验收（需真实端点）**：对使用者的自建网关跑一次，产出该端点的 l0 结果文件，
      `effort_accepted` 为含 8 个键的 JSON，`juice_by_effort` 至少有一档为数字。
- [ ] **阶段 4 完成**：**`test/contract.test.js` 的 I-11 与 I-16 两条用例通过**（归属本阶段，它们的生产者是本阶段的 L0a/L0b）；
      `node scripts/profile.js --endpoint <自建网关 id>` 退出码 `0`，
      终端打印画像表，且 产出该端点的 l0 结果文件。
      **请求数核对：L0a 段 0 次 POST；L0b 段逻辑探针恰 24 个；脚本末尾同时打印逻辑探针数与实际 HTTP attempt 数。**
      `node scripts/profile.js --endpoint <id> --only l0a` 应发出 **0 次推理请求**即完成。
      **待消解清单里归属本阶段的条目（#3 / #8）各自指到一条会失败的测试**——
      通则在「阶段 1」，但**工序落点在这里**。

### 阶段 5：L1 快筛

- [ ] 扩充 `src/probe/cells.js`：`selectCells(refSubject, refControl, {tier:'l1'})` 除返回格子与 reps 外，
      **一并返回离线标定出的 `T_pass` / `T_fail` / `usable`**。
      🔴 **重抽样口径照「判定规则 · L1 快筛」那张表逐项照做**（有放回 bootstrap / 20000 次 /
      `mulberry32` seed=42 / 两组独立起流 / nearest-rank / 不舍入）——**那五项任改一项标定值就变，
      不是实施者可以自选的细节**。**0 次请求，纯本地计算，实测全程约 106ms。**
      返回结构写死为：
      ```js
      { cells: [{task_id, lang, reps}], repsPerCell: 5, totalReps: 15,
        T_pass: number|null, T_fail: number|null, usable: boolean }
      ```
      `usable === false` 时（活格不足 3 或两分布重叠）**两个阈值一律为 `null`**，
      不许返回一个「算出来了但不该用」的数——那种值一定会被下游误用。
      **验收**（用仓库现有两份参照，全离线）：
      ① `T_pass === 0.07997368614112692`、`T_fail === 0.34121235356437096`、`usable === true`
      —— 🔴 **按 `===` 断言，不留容差**。口径既然逐项写死，结果就是确定的；
      留容差会让「每格各起一条流」（`T_fail` 变成 `0.3576`）这类口径错误照样蒙混过关。
      这两个值已由两方独立实现分别算出、逐位一致。
      ② **同一输入连调两次，两个阈值按 `===` 完全相等**（种子写死才有这条）；
      ③ 把 subject 与 control 换成同一份参照 → `usable === false` 且两阈值为 `null`。
      ⚠️ **这条走的是「活格不足」分支，不是重叠分支**——同参照时逐格 `signal` 恒为 `0`，
      阶段 3 的死格规则（`signal ≤ 0.01`）会先把三格全剔掉。**它证明不了重叠判据写对了。**
      ④ 🔴 **所以必须另有一条专测重叠分支的用例**：人工构造一份 fixture，使其**保留 ≥3 个活格
      但两分布重叠**（`T_pass ≥ T_fail`），断言 `usable === false` 且两阈值为 `null`。
      没有这条，`T_pass ≥ T_fail` 那行代码写反了、甚至根本没写，测试都是绿的。
- [ ] 新建 `src/layers/l1-screen.js`：**走 chat 路径**（与 `reference/` 同协议）。
      🔴 **采集与判定必须分成两个导出**（名字与参数由实施者定）——否则单测要判定就得先联网：
      **判定是纯函数、0 次请求**，吃样本 + 参照 + 选格结果，全部判定逻辑在这里；
      **采集**负责选格 → 采样 → 归一化 → 交给判定，**只采待验模型，不采对照模型**，
      并按判定语义⑦交出「产物 + 逐条样本 + 两个计数」，纯判定函数只返回产物本身。

      本层特有的两条约束：🔴 **L1 的判定产物里没有低置信标志**（L1 全有或全无，
      那个分支逻辑上不可达，理由见 `guards.js` 那条）；产物的字段由**契约代码**定义，
      此处不复述——复述就是副本。
      `s_screen` 用**原始值，不减噪声地板**——阈值本身就是在同一口径下标定的，再减一次是重复扣除。
      `noise_floor` **只作诊断打印，不参与任何判定**，其含义固定为「subject 参照在所选三格、每格 5 次
      口径下的平均噪声地板」（`src/stats/noise.js` 算）。判定用 `t_pass`/`t_fail` 的**原始浮点值**，
      **不许先舍入再比**。
      **验收**（全离线，`evaluateL1` 直接喂样本）：
      ① 喂入 subject 参照的重抽样样本 → `consistent`；② 喂入 control 参照的样本 → `suspect`。
      🔴 **这两批样本必须用写死的 seed 预生成、且事先确认落在阈值正确一侧，不许测试运行时现抽**——
      `T_pass` 取的是 p99，按定义就有约 1% 的正版重抽样本会超过它，现抽会做出一个约 1% 概率
      随机变红的 flaky test；`T_fail` 取 p01 同理。
- [ ] 接上 `guards.js` 的守门：`valid_rate < 0.20` → `not_applicable` 并中止，**不给绿灯**；
      活格数 < 3 → `inconclusive`。
      🔴 **L1 没有「低置信」这一档**（`0.20 ≤ valid_rate < 0.80` 那个区间**只对 L2 成立**）：
      L1 要求每格足额 5 个有效样本、缺一即剔格、三格缺一即 `inconclusive`，
      所以它走到正常判定时 `valid_rate` 必然是 `15/15`，那个区间在 L1 里**逻辑上不可达**。
      别给 L1 写 low-confidence 分支，那是死代码。
      🔴 **两个率一律调用契约代码算**（判定语义②④），**分母恒为逻辑样本数 15**
      ——不是成功响应数、也不是网络尝试数。
      **验收**：① stub 让 15 个逻辑样本里 13 个 `transport_failure`、2 个 `valid`
      → `valid_rate === 2/15` 且判 `not_applicable`（**若实现拿成功响应数当分母会算出 `1.0` 并给绿灯，
      这条立刻红**）；② 15 个全是 `empty_completion` → `valid_rate === 0`、`not_applicable`、不抛错。
- [ ] 新建 `scripts/screen.js`。
      **验收（需真实端点）**：对自建网关（已知正版）跑一次，判定为 `consistent`，
      **逻辑探针数为 15**；同时打印 `http_attempts`（有重试时它会 > 15，**这是正常的，不是 bug**）。
- [ ] **阶段 5 完成**：`node scripts/screen.js --endpoint <自建网关 id>` 打印
      `S_screen`、两个阈值、噪声地板、`valid_rate`、判定，以及 **`probes` 与 `http_attempts` 两个计数**，
      退出码 `0`，`probes === 15`；
      🔴 **且产出的结果文件 `meta` 里含「参照版本 / 选了哪些格 / 每格 reps / 两个阈值」四样**
      ——**验收场景 9 靠它复算**，缺一样那条场景就红。

### 阶段 6：L2 精确校准

- [ ] 新建 `src/layers/l2-calibrate.js`：**走 chat 路径**（与 `reference/` 同协议，见「哪一层打哪条协议」表）
      采 subject + control 各 6 活格 × 15 次 → 算 H/S/D →
      减噪声地板得 `H_c`/`S_c`/`D_c` → `ratioCI` 出 90% 区间 → 过 `guards.js` → 按「判定规则」出判定。
      （L2 **要**减噪声地板，L1 **不减**——两者阈值的来源不同：L2 的 `1.5×` / `0.7×` 是
      `CLAUDE.md` 已有实测依据的相对判据，作用在校正后的量上；L1 的阈值是直接在原始量上标定的。）
      🔴 **同样拆成「纯判定函数（0 请求）」与「采集入口」两个导出**，理由同 L1：判定逻辑要能离线单测；
      采集入口按判定语义⑦交出「产物 + 逐条样本 + 两个计数」。
      产物的字段由**契约代码**定义，不复述。本层特有的约束：
      🔴 **两侧的率分开报、分母各 90、分开过守门**（判定语义④）——
      **任一侧 `valid_rate < 0.20` → `not_applicable`**。合并成 180 的单一分母会让
      「subject 满血、control 全废」这种情形算出 50% 而不触发守门，那时 H 和 D 都是垃圾。
      **验收**：见下一条的自比自检，外加一例——构造 subject 90/90 有效、control 0/90 有效
      → 断言 `not_applicable`（**若实现合并了分母，这条立刻红**）。
- [ ] 改 `scripts/verify-relay.js` 改为调用它；删除文件内原有的内联 `fingerprint`/`meanJsd` 实现；
      输出改为同时打印原始值与偏置校正值。
      **验收**：对同一份 `reference/` 数据自己跟自己比（离线），`S_c` 应接近 `0` 且判定为 `consistent`——
      这是一个不花钱的自检，写成单测。
- [ ] 删除 `scripts/compare-baselines.js` 与 `scripts/calibrated-compare.js`，
      并从 `CLAUDE.md` 移除对应条目（阶段 0 给它们加的「已弃用，阶段 6 删除」标注，到这里才归零）。
      **验收**：`grep -rn "compare-baselines\|calibrated-compare" --include='*.md' --include='*.js' .`
      在 `docs/plans/` 之外无命中。
- [ ] **阶段 6 完成**：`node scripts/verify-relay.js --endpoint <自建网关 id>` 退出码 `0`，
      **逻辑探针数为 180**（`http_attempts` 另行打印，有重试时会更大），
      输出含 H/S/D、校正值、比值与 90% 区间，产出该端点的 l2 结果文件。

### 阶段 7：reasoning 六档标定与巡检

- [ ] 改 `scripts/calibrate-probes.js`：改用共享的 responses 出站路径（**不再内联 fetch**）；对
      `low / medium / high / xhigh / max / ultra` **六档**各跑 `--n` 道生成式难题，
      记录逐档正确率、`output_tokens` 中位数、`reasoning_tokens` 中位数与 juice 值；
      写入 `probes/calibration.json`（结构升级为按档位数组，保留 `schema` 版本字段）。
      **端点不支持某档时记 `unsupported` 而非 0。**
      **验收**：`probes/calibration.json` 含六档条目；单测验证解析与升级逻辑。
- [ ] 改 `scripts/quick-check.js`：改用共享的 responses 出站路径；🔴 **重试不得低于现状的 3 次（I-8）**；**结论写入 `var/runs/…__reasoning__….json`**
      （否则横评表的「reasoning 档位一致性」列没有生产者）；对比目标端点在 `high` 档的正确率与标定表，
      同时比对 juice 值。**juice 不一致 → 报红；juice 一致 → 不作为绿灯依据**（写进输出文案）。
      **验收**：输出中明确出现「juice 一致不构成通过依据」的字样。
- [ ] 🔴 **reasoning 层同样遵守统一的结果文件信封**（此前只在 L0/L1/L2 落实，漏了这一层）：
      `var/runs/…__reasoning__….json` 的逐条样本要标明自己是 **reasoning 类**，
      用**该类自己的状态集**（判定语义①）——这一层用整数 grader 判对错，
      没有归一化器、也没有有效率，**不套指纹的状态集**；分类调用**契约代码**。
      两个计数（逻辑探针数 = 档数 × `--n`，与网络尝试数）**分开记**。
      **理由**：`quick-check.js` 走的是带内部重试的 responses client，有重试时两个数必然不等；
      而 reasoning 层的判据是**整批正确率**，分母错了正确率就错了——和 L1 的 `valid_rate` 是同一类洞。
      **验收**：stub 让其中一道题前两次 429、第三次成功 → 该样本 `attempts === 3`，
      `meta.http_attempts > meta.probes`，且**正确率的分母仍是逻辑探针数**（不因重试而变）。
- [ ] **阶段 7 完成**：`node scripts/calibrate-probes.js --endpoint <自建网关 id> --n 6` 完成，
      `probes/calibration.json` 六档齐全；随后 `node scripts/quick-check.js --endpoint <同一 id>`
      退出码 `0` 并给出与标定一致的结论，输出含 `probes` 与 `http_attempts` 两个计数。

### 阶段 8：横评聚合

- [ ] 新建 `scripts/compare.js`：遍历 `config/endpoints.json`，缺 key 的标 `skipped(no key)` 跳过；
      按 `--tier` 跑 L0a+L0b+L1（`screen`）或再加 L2（`full`）；结果写 `var/runs/` 并渲染终端表格。
      单个端点失败不中断其余端点。
      **验收**：单测用两个 stub 端点，其中一个的 `auth_env` 未设、另一个让 L1 抛错，
      断言退出码仍为 `0`、表格两行分别为 `skipped(no key)` 与 `failed`，且两个端点各产出一个结果文件（含失败原因）。
- [ ] 表格列（固定顺序，**真实性列为默认排序键**，降序=越可信越靠前）：
      `端点` / `真实性判定`（L2 判定优先，无则 L1）/ `S_screen 或 S/H 比值` / `reasoning 档位一致性` /
      `延迟 p50` / `成功率` / `注入量` / `端点类型`（读 l0 结果的 `result.endpoint_kind`）/
      `低置信标志` / `本次逻辑探针数` / `本次网络尝试数`。
      🔴 **这两个计数是「本端点本次横评跑过的各层之和」**：
      `Σ meta.probes` 与 `Σ meta.http_attempts`，遍历本次为该端点产出的全部结果文件
      （`screen` = l0 + l1 两份，`full` = l0 + l1 + l2 三份），由 `compare.js` 求和后写进
      compare 结果文件的 `meta`。**不是只读最高层那一份**——只读 l1 会显示 15，而实际花了 41。
      合成一列在有重试时必然有一边是错的，所以分两列。**每一列都要指明数据来源**：
      真实性 ← l2 结果文件的 `result.verdict`（无则读 l1 的；**L1 判 `not_applicable`、
      或 L1 遇到协议层错误时**显示 `fingerprint_unavailable`——🔴 **只有这两个来源，
      不许由 l0 画像推断**，见推论二）；
      **成功率 ← 本次跑过的最高层**：`screen` 读 l1 的 `result.success_rate`（单个数）；
      🔴 **`full` 读 l2 的 subject 侧与 control 侧两个成功率**，显示为 `subject / control`。
      **L2 不产出单个合并成功率**（判定语义④：两侧分开算），别去找它——
      合并会把「control 侧全废」这种情况藏起来，而那正是 H 与 D 不可信的信号；
      延迟 p50 ← 同一层结果文件里所有样本 `latency_ms` 的中位数（含失败样本，超时也是真实体验）；
      注入量 ← l0 结果的 `result.injection_tokens`；
      reasoning 档位一致性 ← reasoning 结果文件的 `result.verdict`，
      **`--tier` 的两档都不含 reasoning 巡检，所以该列在没跑过巡检时显示 `not_run`**
      （不是空白，空白会被读成「没问题」）。
      **不输出加权总分。** 提供 `--sort <列名>` 让使用者当场改排序键。
      🔴 **默认排序键是真实性列，而它可能整列不可用**（端点无 chat 面时）：
      排序键只取 verdict 的**四个合法值**（`consistent` / `inconclusive` / `suspect` /
      `not_applicable`），外加两个非 verdict 的行状态，
      次序写死为：
      `consistent > inconclusive > suspect > not_applicable > fingerprint_unavailable > skipped`。
      🔴 两个此前的错：① `low_confidence` **不是 verdict**（它是独立字段、单独成一列展示），
      塞进这个序里实现时无从取值；② 漏了 `not_applicable`——
      而它正是 guards 在有效补全率 <20% 时必然产出的值，也是验收场景 #5 要造的那个。
      **低置信不改变排序位置，只在该行加角标。**
      **验收**：`node scripts/compare.js --tier screen --sort latency_p50` 按延迟排序输出；
      不带 `--sort` 时按真实性列排序。
- [ ] **阶段 8 完成**：对 ≥3 个真实端点跑 `--tier screen`，一次完成，
      **逻辑探针总数 = `Σ` 每端点（Responses 端点 41 = L0a 2 + L0b 24 + L1 15；`protocol:"chat"` 端点 19 = 2 + 2 + 15）**；
      三个都是 Responses 端点时恰为 **123**，脚本末尾打印这个和并与预期比对，
      `http_attempts` 另行打印且**不设断言**（重试是正常行为）。
      终端出完整对比表，产出 ≥3 个端点的结果文件。

### 里程碑 1（产品级验收）

- [ ] 用 `node scripts/compare.js --tier screen` 对 **≥3 家**真实候选中转跑一轮；
- [ ] 对表现最好的 1–2 家跑 `--tier full`；
- [ ] 读横评表**做出选型决定并完成下单**；
- [ ] 把这次选型的结论与依据记入 `CLAUDE.md` 的「实测结论存档」。
- **验收**：`CLAUDE.md` 中出现本次选型记录，且 `var/runs/` 下有对应的 l1/l2 结果文件。

---




## 测试与验收

**测试策略**：

| 层 | 范围 | 怎么跑 |
|---|---|---|
| golden test（G0-G2） | 归一化逐字段一致、JSD/split-half 复现、AUC/EER 精确复现 | `npm run test:golden`，需 `data/upstream/`（阶段 0 一次性拉取）。**数据缺失时 fail 而非 skip** |
| 契约测试 | 判定语义八条（阶段 1）+ 出站不变量 I-N 逐条一个用例 | `test/contract.test.js`。**判定语义那部分是纯函数断言、0 请求、全离线**；**I-N 那部分用 `node:http` stub 服务器在网络边界断言**（收到的字节、path、请求次数），不对内部函数计数 |
| 单元测试 | 求解器、grader、噪声地板、格子选择与阈值标定、守门规则、bootstrap、juice 解析 | `npm test`，全部离线 |
| 端点集成 | 各 CLI 对真实端点的一次成功执行 | 手动，按各阶段里程碑；**消耗额度，不进 CI** |

**具体验收场景**：

1. **安全网不会静默关闭**：在**已拉取**上游数据的机器上 `npm run test:golden` → `pass 13 / fail 0`。
   把 `data/upstream` 临时改名后同一命令 → **退出码非 0**，输出含 `npm run fetch-data`。
   设 `LLMFP_ALLOW_MISSING_GOLDEN=1` 后 → 退出码 `0`。
   ⚠️ **不要用 `skipped` 计数验这一条**——起点状态下它就是 0（suite 级 skip 不注册内层 test）。
   （`git clone` 后不装任何依赖即可运行——项目无第三方依赖，但 golden test 需要那份一次性数据。）
2. **格子选择器对已有参照**：`selectCells(ref_sol, ref_54, {tier:'l2'})`
   → 恰好 6 格，不含 `num10-random|en` 与 `num10-random|zh`，单模型总 reps = 90。
3. **自比自检**：把 `reference/genuine-gpt-5.6-sol.json` 同时当参照与「待测」喂进 L2
   → `S_c` 落在 `[-0.02, 0.02]`，判定为 `consistent` **或** `inconclusive`。**0 次请求**。
   ⚠️ **不断言必须是 `consistent`**：自比时 `S_c` 与 `H_c` 双双被偏置校正压到 0 附近甚至为负，
   `S_c ≤ 1.5 × H_c` 是 0/0 型比较、bootstrap 出的区间无意义——见「判定规则」里 `H_c` 的定义域那条。
   **这条自检卡的是「统计管线跑通且没有系统性偏移」，不是判定分支。**
4. **缺 key 跳过**：`config/endpoints.json` 里某端点的 `auth_env` 未设
   → `compare.js` 输出该行为 `skipped(no key)`，**整体退出码仍为 `0`**，其余端点正常跑完。
5. **有效补全率守门**：stub 一个只返回空补全的端点
   → L1 判定 `not_applicable`，**不给 `consistent`**，退出码 `0`。
   再 stub 一个 15 次里 13 次网络失败、2 次有效的端点 → `valid_rate = 2/15`、
   同样 `not_applicable`（**分母口径的回归防线**，见判定语义④）。
6. **预算核对**：`screen.js` 逻辑探针 15、`verify-relay.js` 逻辑探针 180
   （两者都在输出末尾**分开打印 `probes` 与 `http_attempts`**；无重试时两者相等，
   有重试时后者更大——**只断言 `probes`，不断言 `http_attempts`**）。
7. **重试不回退**：stub 前两次 429、第三次成功 → 指纹路径与 responses 路径**各自**都能跑完，
   且 stub 各收到 3 次请求；换成恒 400 的 stub → 各只收到 1 次。
8. **密钥不出现在结果文件里**：用形如 `sk-CANARY-<随机>` 的假 key 跑一轮（stub 端点），
   然后 `grep -r 'sk-CANARY' var/ ` **零命中**，stdout/stderr 也零命中。
   <sub>（此前这条挂在里程碑 2 的 db canary 测试上，缩小范围后没人管了——移到这里。）</sub>
9. **重算不重采**：拿阶段 5 产出的一份 L1 结果文件，**只读该文件 + 本地 `reference/`**
   重新算一次判定 → 与文件里记录的判定完全一致，`S_screen` 按 `===` 相等。
   ⚠️ **这条同时卡住 `meta` 必须写全**（用哪一版参照、选了哪些格、每格几次、两个阈值）——
   缺任何一样都复算不出同一个数，它是「重跑边界」那条承诺的唯一验证工序。

---
