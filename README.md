# llm-fingerprint

用固定问题的单 token 答案分布，检查第三方 API 的行为是否符合所售模型，
复现自 [One Token Is Enough](https://arxiv.org/abs/2607.10252)。

[网页版](https://llmfingerprint.z0y0h.work) 输入中转 URL 与自己的 key 即可检测；
[型号地图](https://llmfingerprint.z0y0h.work/map) 无需 key。计算在浏览器，服务端是无状态代理，
key 不写入应用存储或日志。CLI 与网页共用判定代码。

使用方法见 [操作手册](docs/runbook.md)，方法、架构与实验见 [文档索引](docs/README.md)。
[CLAUDE.md](CLAUDE.md) 面向代码协作者，不再承载全部历史记录。

## 当前能力（2026-09-08）

- CLI 已具备 L0 画像、L1 快筛、L2 多候选指认、离线重判与横评。
- none/16 与 low/32 各有 10 个候选；低档库含 Astra，5.3-Codex 因低有效率未入该库。
  两套协议独立保存，网页实时检测仍使用 none 库。
- low/32 各型号有 800 次参照与 600 次独立复测；10 批复测在完整库中均认回自身。
  这是本批实验结果，不能理解为未来 100% 准确率。
- reasoning 巡检仍是未完成原型，现有校准没有可用题族；旧 SQLite/VPS 网页方案已归档。
  完整阶段状态见 [计划索引](docs/plans/README.md)。

## 如何判断

对同口径的全部候选参照比较 JSD 距离，同时要求分离度点估计 >=2、
全候选重抽样排名稳定度 >=95%、至少 12 个共同格、有效率 >=80%，且无薄候选否决。
通过门槛才命名；最近的候选本身不等于答案。L1 只有 3 格，因此只快筛，不指认型号。

L2 还保留 H/S/D 校准路径。可信对照可用于估计外壳影响；未采对照时外壳未测。
比值不能排除任意外壳效应。完整公式、缺失值语义和限制见 [方法与判定](docs/methodology.md)。

## 实测记录

公共记录使用 relay-A…relay-E 代号，结论只限所列日期、分组与口径。

| 日期 | 记录 | 结果 |
|---|---|---|
| 2026-09-07 | [Astra/Sol 初始 low/32 实验](docs/experiments/2026-09-07-astra-map.md) | 两批独立复测认回自身，新增费用估算 $1.800654 |
| 2026-09-07 | [low/32 扩库](docs/experiments/2026-09-07-low-map-expansion.md) | 10 候选；本轮新增 11,320 次逻辑采样，保守记账 $2.996317 |
| 2026-09-08 | [relay-B Astra 与历史 Sol 重判](docs/experiments/2026-09-08-relay-B-astra.md) | Astra 的 405 次 L2 计划完成后，行为指纹按固定规则疑似 Luna；历史两批 Sol 重判也指向 Luna |

旧测量与当时结论保留在 [历史归档](docs/archive/2026-08-project-history.md)。
它们不是经营者或整站行为的事实证明，也不代替当前规则重判。

## 快速开始

需要 Node.js >=24。端点配置见 [模板](config/endpoints.example.json)，实际 key 放在 gitignored 的 .env，
所有 CLI 通过 --endpoint 使用本机配置。

```bash
npm run fetch-data       # 首次获取论文数据
npm run verify-data      # 本地完整性检查
npm test                 # 含 G0/G1/G2 golden test

# 以下只读本地数据，不发生成请求
node scripts/model-matrix.js --fp-protocol responses-low-32
node scripts/identify.js --fp-protocol responses-low-32 --endpoint <id>
node scripts/rejudge.js <id>
npm run compare -- --only <id>
```

付费采集从快筛到 L2 逐步进行；先按计划量确认费用，通用 CLI 没有美元硬限额账本：

```bash
node scripts/profile.js --endpoint <id> --only l0a   # 0 补全，仍有 GET
node scripts/screen.js --endpoint <id> --fp-protocol responses   # 15 次
node scripts/verify-relay.js --endpoint <id> --fp-protocol responses --no-control
# L2 每侧为活格×15；--no-control 只采待验侧，外壳未测
```

参照只能从已在工具之外确认来源的端点采集；新协议、预算恢复、对照选择见 [操作手册](docs/runbook.md)。
旧 `compare-baselines.js` / `calibrated-compare.js` 仍保留，但不进入推荐流程。

网页版开发：

```bash
npm --prefix ui install
npm --prefix ui run dev      # data 自证 + Vite/workerd
npm --prefix ui test
npm --prefix ui run build    # 含全候选参照瘦身逐位验证
```

数据生成到 ui/public/data；不要手改构建产物。关闭标签页会中断，已有样本可查看、导出、重判，
尚无格子级续跑。部署是独立动作，Git 推送不表示最新代码已上线。

## 适用范围

一次一致只说明该批行为与参照一致；跨时段轮换需要跨时段测量，低比例混流不保证检出。
本方法不能证明原始权重、可靠排除推理降档、识别未采过参照的所有型号，或防住了解探针的对手。
参照之间可分不保证每个中转都能命名：例如原 none 库中部分 5.4 实测与 5.3-Codex 分离不足，
工具会报告不确定。陈旧参照和采样失败也必须随结论披露。

许可：[MIT](LICENSE)。上游代码与数据署名见 [ATTRIBUTION.md](vendor/pamela/ATTRIBUTION.md)。
