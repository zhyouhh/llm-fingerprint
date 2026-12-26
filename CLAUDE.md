# llm-fingerprint

用固定问题的单 token 答案分布，检测第三方 LLM API 的行为是否符合所售型号。
公共站点：https://llmfingerprint.z0y0h.com 。CLI 与浏览器共用统计和判定实现。

## 规则与事实来源

- 本文件只放编程约束；机制、操作与测量记录分别进 docs，不追加会话日志。
- `AGENTS.md` 必须是指向本文件的软链；`ui/` 同样保持同源。
- 修改前读相关源码与下表文档；旧方案与历史测量不能当作现行契约。

| 主题 | 入口 |
|---|---|
| 项目使用与文档索引 | [README.md](README.md)、[docs/README.md](docs/README.md) |
| 统计方法、门槛与适用范围 | [docs/methodology.md](docs/methodology.md) |
| 模块边界、数据与网页架构 | [docs/architecture.md](docs/architecture.md) |
| CLI、预算、重判与部署 | [docs/runbook.md](docs/runbook.md) |
| 回归风险与工程经验 | [docs/engineering-notes.md](docs/engineering-notes.md) |
| 当前未决项与旧方案 | [docs/plans/README.md](docs/plans/README.md) |
| 网页特有约束 | [ui/CLAUDE.md](ui/CLAUDE.md) |

## 技术与命名

- Node.js >=24，纯 ESM，原生 fetch 与 node:test；版本契约以 package.json 为准。
- `src/`、`scripts/` 零运行时依赖；不引入统计库。JSD、ROC、EER 的正确性由 golden test 锚定。
- `ui/` 也无运行时依赖；已登记 devDependencies 仅 vite、wrangler、@cloudflare/vite-plugin。
  新增依赖须说明用途并更新架构文档。
- 文件 kebab-case，导出 camelCase；cell 键为 `${task_id}|${lang}`。
- 指纹记录对齐上游 `model/task_id/lang/n_valid/dist/entropy_bits/mode`。
- `vendor/pamela/` 的 MIT 上游代码逐字复用，不改写；署名保留在 ATTRIBUTION.md。
- 不逆向订阅端点；使用用户提供的 API 接口。

## 唯一实现与契约

- `src/contracts.js` 是样本分类、率、逻辑数/尝试数、重试配置与产物信封的唯一事实源。
  各层 import，不复制字段列表或另造判定语义。
- `src/probe/http/` 是生产采样的唯一出站层；重试只在 transport 做，runner 不重试。
  非 2xx 返回结构化错误值，保留 finish_reason / model_reported（允许显式 null）。
- `src/lib/config.js` 统一加载端点与密钥，CLI 只接 `--endpoint <id>`，不另读配置或拼 key 变量名。
- `src/lib/reference-store.js` 统一按 `(model, protocol)` 寻址与加载参照；不得手拼路径绕过校验。
- 浏览器直接复用 `src/`；`ui/src/core/` 仅接线、存储和编排，不复制归一化、统计或判定。
- `applyReasoningTrace`、`evaluateL2({refs})` 等显式参数不能用默认值掩盖漏传；
  `clientsFor` 的 cancelled 必传，可显式 null。vendorConfig 由平台适配模块加载，不是 runner 的必传参数。

## 采样口径与完整性

- 协议、推理档位、输出上限共同定义口径。当前为 chat、responses、responses-low、responses-low-32；
  具体参数由 `FINGERPRINT_PROTOCOLS` 定义，参照和待测必须相同。换档或换预算须新建口径，禁止混采。
- system prompt 使用 vendor/pamela/config/prompts.json 原文；不要靠模型名推断参数接受度或可采性。
- 指纹有效率分母是每侧**固定计划逻辑样本数**，包含失败和中断时未发出的计划项。
  网络尝试次数只在实际发出请求时累加；不得用返回数、samples.length 或重试数替换逻辑分母。
- 分开保存传输失败、空回答、无效回答与 post_reasoning；未知不等于 0，不得丢失败后补采到全绿。
- 按实际每格有效数估算噪声；参照每格下限统一用 comparableCells / REFERENCE_MIN_N。
  usableCells 的 minN 显式传入。参照太薄算不出的量报 NaN/null，不报“无噪声”。
- L1 为 3 格 ×5，只做快筛，不指认型号。L2 预算按选中活格 ×15×侧数计算，不固定写 180。
- `controlSamples:null` 表示未采，H=0 只是该路径占位；不得宣称已测得外壳为零。

## 判定红线

- `src/layers/model-matrix.js` 的 identification() 独占全部命名门槛：分离度点估计 >=2、
  全候选排名稳定度 >=0.95、至少 12 个共同格、validRate >=0.80、覆盖不足候选不得否决赢家。
  validRate 必传，可显式 null；调用方不能另设门槛或漏掉一条。
- separation_lo 是区间上下文，不是 2 倍门槛；排名并列的 bootstrap 抽样不计任何候选获胜。
- 所有候选在同一批格上排名；薄候选 veto 也必须在它与赢家共有的格上对比。
- 噪声地板按相关模型对、实际每格样本数与每次重抽到的格重新计算；不得借全库最大地板。
  校正 map 缺键必须报错，不补 0；矩阵对角线是展示，各对比较用 pairFloors。
- S/H 是同模型采样校正，D 用跨模型 pairBias；pairBias 必须对称，不能拿同模型地板代替。
- 独立指认路径优先于 H/S/D 的失败守卫；待验侧低有效率仍必须阻止命名。
  `identification:null` 是未执行指认，不是“查过但没有匹配”。
- 历史结果按当前代码重判，不能把旧 verdict 直接当当前结论；重判保留原样本与计划分母。
- 报告用“与参照一致 / 疑似替换 / 不确定”，限制到采样时段与口径；不得宣称证明原始权重、
  排除所有库外模型、排除任意外壳影响，或把本批 10/10 复测当泛化准确率。

## 预算、取消与密钥

- 花真实额度前先做离线 dry-run / stub 演练，确认端到端采集、保存、重判与预算能工作。
- 持久预算账本与实际测量日志必须保留；不删账本重试，不退还未知用量或崩溃残留预留。
  续采需通过配置、输入与已有账本校验；不要重发已完成逻辑请求。
- 429 冷却按目标共享、按墙钟记预算；不能截短服务器 Retry-After，期限未到而预算耗尽时放弃请求。
  取消信号一路传到真实客户端和冷却等待；测试必须覆盖真实接线路径。
- key 只经环境变量或 gitignored 的 .env 进入；网页 key 仅在内存/请求头，禁止写盘或日志。
- config/endpoints.json、.env*、var/、baselines/、realtest/ 保持忽略；真实测量不能当垃圾清理。
- 公共记录沿用 relay-A…relay-E 代号，不提交真实站名、host、auth_env、原始报文或私有路径。
  脱敏实验可提交聚合分布、样本计数、参照 SHA 与结论；提交前扫描暂存内容。

## 验证与协作

```bash
npm test
npm run test:golden
npm run verify-data
npm --prefix ui test
npm --prefix ui run build
```

- 统计/归一化改动须跑相应 golden test（G0 字段、G1 距离、G2 论文指标），失败先修实现。
- 只跑与变更相关的必要检查；通过后不无理由重复，也不为纯文案写镜像测试。
- 参照瘦身或候选库改动须跑 UI build-data 的全候选逐位一致性验证。
- 测试中的 test/fixtures/reference 是冻结输入，不能随 live reference 刷新以掩盖回归。
- 遵循上级工作空间协作规则：有独立实施任务才委派；review 使用 Codex。
  本项目按 task commit 后审，修复后复审至 APPROVED；统计正确性还须由测试验证。
- 提交/推送与部署是不同动作；生产发布遵循 `docs/runbook.md` 的独立站流程。不重启或关闭用户已有服务。
