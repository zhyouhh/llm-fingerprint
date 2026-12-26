# ui/ — 网页约束

公开站点：https://llmfingerprint.z0y0h.com 。计算在浏览器，生产用德国独立站的 Node 代理与 Nginx 静态资源，Worker 仅用于开发。
本目录补充根 [CLAUDE.md](../CLAUDE.md)；AGENTS.md 必须是指向本文件的软链。
完整机制见 [架构](../docs/architecture.md)，命令见 [操作手册](../docs/runbook.md)。

## 实现边界

- 直接打包 ../src 的归一化、统计、判定与采样编排；ui/src/core 只接线、喂数据、存结果。
  不另写 JSD、identify、L1/L2 或前端专属门槛。
- Vite 只按解析后的绝对模块路径替换 src/normalize/vendor-config.js，不能用 import 字符串模糊匹配。
  vendorConfig 由平台模块加载，不是 runBattery/screenL1/calibrateL2 的必传参数。
- 零运行时依赖；devDependencies 仅 vite、wrangler、@cloudflare/vite-plugin。新增要登记原因。
- key 仅在页面内存与请求头；样本/历史进 IndexedDB，key 不进存储、日志、URL 或导出文件。
- 关闭标签页会中断；已有样本可查看、导出、重判。没有格子级续跑，不在 UI 复制采集编排来补。
- 服务端不做 bootstrap/历史存储；无 SQLite/KV/D1/DO。不要恢复旧 M2 服务端方案。

## 代理

- 形状为 /p/<host>/<path>，还原 HTTPS 目标；保持共享出站客户端不知道代理存在。
- 仅 GET/POST；目标/path/body 的校验统一在 worker/proxy.js，不另开绕过入口。
- 保留用于画像的响应头；只去掉 content-encoding/content-length/transfer-encoding/set-cookie。
- 请求体 <=64KB；Worker 限流绑定为每 IP 1,200/min；上游 timeout 100,000ms。
- 不记录真实 URL、key、请求/响应体。不要把日志许可描述成已实现的日志存储能力。
- compatibility_date 固定已安装 workerd 支持的日期（2026-08-11），升级运行时后再调整。

## 采样与结果

- sampleControl 默认 false，界面无对照控件。pickControl 仅离线选格/尺度，不能宣称采了对照。
  H=0 是未测占位，报告须显示 noControlNote。要量外壳使用 CLI 的可信对照。
- L1/L2 分别由 tierAvailability 选尺度，按活格数量守门：L1 至少 3 格，指认至少 12 格。
  共有格不等于有区分度的活格，不能用一个布尔条件承诺两个 tier。
- identifyRun 必须与 evaluateL2 使用相同的 identification 输入：同协议全库、每格实际 reps、
  存下来的 subject.valid_rate。固定计划分母不能从样本数组长度反推。
- distributionOf 必须按 model 分侧并检查每行 model/role；无标签样本不能混成 subject。
- clientsFor 的 cancelled 必传，可显式 null；取消要传到 preflight 与真实 request/共享冷却。
- headline/history/report 共用判定词汇，指认优先，不能在组件里重设门槛。
  历史结果用原样本重算，旧 verdict 不能盖住当前指认。
- 所有“N 倍”共用 scaleOf，显示对应距离与地板分母，使屏幕上的两个数能算出该倍数。

## 参照与地图

- build-data 输出 public/data/*.json，网页从 /data/references.json 和 /data/model-matrix.json 读取。
  不是 src/data。构建产物忽略，不手改。
- 瘦身只去掉不需要的样本字段；valid answers 必须保留原顺序，不能排序、去重或计数压缩。
- build-data 对全库各有序对验证选格、地板、L1/L2、矩阵逐位无损，不一致拒绝写入。
  evaluateL2 两侧都传完整候选库，不能只验单对。
- 当前实时检测仅 responses（none/16）10 候选。无同口径参照的型号仅可做 L0。
- responses-low-32 是独立地图区域：10 候选含 Astra、不含 5.3-Codex；40×20 参照、40×15 独立复测。
  候选数、最近对、计数、复测结果和 5.3-Codex 44/120 缺口均从数据读取，不硬编码旧两候选文案。
- coverage_checks 只展示兼容性证据，不加入排名；已在低档图中展示 Astra 时隐藏旧“无可比指纹”卡。
- loadReferenceValidation 校验协议、参数、全候选集与参照 SHA；未完整验证不能显示“已认回”。
  只打包验证摘要，不打包原始 holdout 样本。

## 能力声明与验证

- 一次通过仅代表该批行为一致；跨时间检测与历史时间线是必要的使用提示。
- 指纹不证明 reasoning 档位；quick-check 仍为未完成原型，不可链接成可用保证。
- 参照 collected_utc 超过 90 天标黄；低档 10/10 是所列候选的同批实验，无跨日期/库外验证。
- 改 UI 接线或展示跑 npm --prefix ui test；改参照或构建跑 npm --prefix ui run build。
- 花额度前用 scripts/stub-relay.js 验证真实入口与停止路径，不用付费采样当调试。
- 发布前运行 `npm --prefix ui run build`，按 `docs/runbook.md` 更新独立站的静态资源。不要用 Wrangler 绑定生产域名。
