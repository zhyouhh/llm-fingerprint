# 架构与数据

CLI 与网页共用 `src/` 的统计、归一化与判定。网页在浏览器采样和计算，线上 Nginx 与 Node 服务、开发环境 Worker
只提供无状态路径代理与静态资源；没有 SQLite、后端历史、KV、D1 或 Durable Object 存储。
旧 VPS/SQLite 设计见 [历史方案](plans/README.md)，不属于待实现架构。

## 模块边界

| 路径 | 职责 |
|---|---|
| `src/contracts.js` | 样本分类、率与计数、重试配置、采集信封、L1/L2 结果的唯一契约 |
| `src/probe/http/` | 生产采样唯一出站层：Chat/Responses/GET、超时、结构化错误与重试 |
| `src/probe/runner.js` | 电池采集、归一化、逐样本进度；不实现重试 |
| `src/probe/cells.js` | 活格选择、L1 阈值模拟/实测标定 |
| `src/normalize/`、`src/stats/` | 上游兼容归一化、JSD、bootstrap、地板与偏置 |
| `src/layers/` | L0/L1/L2、统一指认、模型矩阵、存量重判和横评 |
| `src/lib/config.js` | 端点配置与密钥解析；其他脚本不自行取 key |
| `src/lib/reference-store.js` | 按协议加载参照、排除日期快照、验证 low/32 候选及 SHA |
| `src/lib/collection-budget.js` | 持久 JSONL 预算、并发预留、结算与 journal 恢复 |
| `scripts/` | 单一职责 CLI；collector 管理采集锁，横评/重判/地图/指认均可离线运行 |
| `ui/src/core/` | 浏览器的引擎接线、代理客户端、数据加载、IndexedDB |
| `ui/worker/` | 路径还原、代理守卫、静态资源 |

Node.js >=24 是 package.json 的运行版本契约，当前不依赖 node:sqlite。
根与网页均无运行时依赖。UI 的 devDependencies 为 Vite、Wrangler、@cloudflare/vite-plugin，
分别用于打包、部署和在本地 workerd 运行同一 Worker。前端使用原生 DOM，无框架。

## 浏览器与 Worker

浏览器把 `https://relay.example/v1` 改写为同源 `/p/relay.example/v1`，共享 HTTP 客户端继续
拼接 `/responses` 等路径。同源代理再还原为 HTTPS 上游请求，转发用户 Authorization。
这种路径代理避免另造请求信封，也保持 CLI/网页使用同一出站代码。

- 仅支持 GET/POST；目标与路径按 `ui/worker/proxy.js` 的规则校验，只允许 HTTPS。
  阻止 IP 字面量、localhost、`.internal`、`.local` 等目标。
- 路径允许 `/responses`、`/chat/completions`、`/models`、`/api/status`；请求体上限 64KB。
- 生产由 Nginx 与 Node 限流，本地 Worker 使用限流绑定，按 IP 计，配置为每分钟 1,200；上游超时 100,000ms。
- 透传响应头，去除 content-encoding、content-length、transfer-encoding、set-cookie。
- key 仅在页面内存与转发请求头；当前实现不记录目标 URL、key 或报文体，不声称已有持久访问日志。
- `compatibility_date` 当前固定 2026-08-11，与已安装 workerd 对齐；升级运行时后再调整。

样本与历史存在浏览器 IndexedDB。关闭标签页任务会中断；已保存部分可查看、导出、重判，
尚无格子级续跑。CLI 的持久账本恢复不能当作 UI 已具备同一能力。
公开站点为 https://llmfingerprint.z0y0h.com ；Git 推送不会自动等于本次代码已部署。

## 平台适配与展示

`src/normalize/core.js` 是纯归一化实现；Node 适配模块负责读 vendor JSON。
Vite 的 resolveId 按**解析后的绝对路径**把 `src/normalize/vendor-config.js` 替换为浏览器模块，
不按 import 字符串模糊匹配。runner/screen/calibrate 不要求调用方传 vendorConfig，不能照旧文档补一个假参数。

网页默认 `sampleControl:false`，CLI 默认 true。网页 `pickControl` 是离线选格/尺度选择，
不代表对该模型发请求；L1/L2 的可用性分别按活格数量判断。
报告与历史共用 headline 词汇，指认优先；加载历史时用原始样本和固定计划分母重算，
不能把无 model/role 标签的两侧混合，不能用 samples.length 代替有效率分母。

## 参照与构建产物

| 路径 | 内容与维护方式 |
|---|---|
| `reference/<protocol>/genuine-<model>.json` | 已脱敏的正式参照；按协议独立存储，日期快照不作为额外候选 |
| `reference/checks/` | 参数兼容性与覆盖缺口；不加入指纹排名 |
| `reference/checks/evidence/` | 官方预检/holdout 证据与历史验证；不能与参照样本混用 |
| `reference/responses-low-32/validation.json` | 完整候选集、参数和参照 SHA 绑定的低档复测摘要 |
| `ui/public/data/` | `npm --prefix ui run data` 生成、gitignored；网页从 `/data/*.json` 加载 |
| `test/fixtures/reference/` | 冻结回归输入，不随正式参照更新 |

build-data 保留 fingerprint 和**按原顺序**排列的 valid answers，删除不需要的完整 samples 字段。
不得排序、去重或只留计数：确定性抽样按原数组索引取样，换序会改变地板。
构建对所有候选比较瘦身前后的选格、地板、L1/L2、矩阵等计算，逐位不等则拒绝输出。
低档验证还经 `loadReferenceValidation()` 检查参数、候选集与参照 SHA。

当前网页实时检测使用 none/16 的 10 候选库；low/32 在型号地图中独立展示，包含 Astra，
并展示 5.3-Codex 缺口。低档地图展示能力不能写成实时检测已支持 Astra。

## 本地私有数据

`config/endpoints.json` 从 example 复制，仅存 URL、型号、auth_env 等配置；key 来自 .env 或环境。
两者都忽略。`var/runs/<id>__<tier>__<ts>.json` 保存结果、样本、元数据，禁止写 key；
`var/collections/` 的账本保存付费尝试与恢复状态。baselines/、realtest/ 同属私有测量。
这些目录不参与文档归档或垃圾清理。公开实验只保留匿名汇总和可复算证据。
