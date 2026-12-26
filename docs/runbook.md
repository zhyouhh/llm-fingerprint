# 操作手册

先选同口径参照，再按用途选择离线分析、快筛或 L2。模型地图只读本地数据，不消耗 API 额度。
本手册中的尖括号参数需替换为本机配置；不要把实际 key 放进命令或仓库。

## 配置与环境

使用 Node.js >=24。复制 [端点模板](../config/endpoints.example.json) 到 `config/endpoints.json`，
填写 id、base_url、protocol、models.subject/control、auth_env；实际 key 写入 .env 中对应变量。
所有 CLI 经 `src/lib/config.js` 解析端点；配置和 .env 均已忽略。
`genuine:true` 只用于已在工具之外确认来源的参照端点，不能靠本工具自证后直接充当真值。

```bash
cp config/endpoints.example.json config/endpoints.json
npm run fetch-data       # 首次下载论文数据，约 52MB，解压约 500MB
npm run verify-data      # 仅检查本地完整性，无下载
npm run test:golden      # G0/G1/G2 与上游公开输入输出对拍
```

共享 CLI 的 --help 退出 0，用法错误退出 2。实际成本取决于协议、输出与隐藏推理用量、
重试和服务商计价，不能把一次指纹请求当成只计 1 个输出 token。

## 离线读数与重判

```bash
node scripts/model-matrix.js --fp-protocol responses
node scripts/model-matrix.js --fp-protocol responses-low-32
node scripts/identify.js --fp-protocol responses-low-32 --endpoint <id>
node scripts/rejudge.js <id>
npm run compare -- --only <id-a>,<id-b> --sort latency_p50
```

这些命令不发生成请求。identify 读取 var/runs，不接受任意 JSON 文件参数；
rejudge 按端点与协议选择最新 L1/L2，使用当前参照和规则计算并打印，不覆写原始结果。
compare 读取已有结果并重判后出表，不会自动采样；它仍检查已配置的 key，缺 key 的端点显示 skipped。
不要使用旧文档的 `--tier` 自动补采流程。

## 验一个端点

```bash
# 仅画像：0 次补全，仍会请求 GET /models 与状态接口
node scripts/profile.js --endpoint <id> --only l0a

# 完整画像包含 L0b，Responses 约 24 次能力请求
node scripts/profile.js --endpoint <id>

# 15 次快筛，明确协议避免同型号多库歧义
node scripts/screen.js --endpoint <id> --fp-protocol responses

# L2：CLI 默认采 subject 和 control；两份参照须属同一口径
node scripts/verify-relay.js --endpoint <id> --fp-protocol responses --concurrency 2

# 只采待验侧的独立指认；control 仍用于离线选格与尺度，不发送控制请求
node scripts/verify-relay.js --endpoint <id> --subject gpt-6-astra \
  --control gpt-5.6-sol --fp-protocol responses-low-32 --no-control --concurrency 1
```

L1 是日常变化信号，不能命名型号；起疑或换供应商时用 L2。活格 ×15 为每侧计划数，
27 格对应 405，29 格对应 435；带对照翻倍，实际网络尝试还需计重试。
只有独立确认对照供应可信，H 才能解释为外壳差异；不采对照同样能指认，但不得声称已测量外壳。
一次通过只描述那个时段；需研究轮换时跨时段采集，不能靠一次绿灯给整站背书。

profile/screen/verify-relay 等通用 CLI **没有美元硬限额账本**。必须在开始前确认采样量、
并发和费用符合已授权预算。不要把专用 collector 的限额能力套到所有命令。
`quick-check.js` / `calibrate-probes.js` 只保留生成题与 low/high 校准原型；当前无 usable family，
没有六档、统一 reasoning 结果和日常巡检闭环，不作为该流程的必经步骤。

## 新建或刷新参照

```bash
node scripts/refresh-reference.js --endpoint <genuine-id> --model <model> \
  --cells full --fp-protocol responses
```

默认每格 30 次，l1/all/full 分别是所选 3 格、快筛 8 格、全部 40 格；
l1 要求已有同口径 subject/control 参照以便选格。写入要求 >=80% 有效。
脚本按 `(model, protocol)` 寻址，局部刷新不能继承其他口径的格；不要手工复制到旧根目录路径。
刷新 low/32 参照后现有 SHA 验证会失效，必须重新做对应验证才能保留“已认回”的声明。
已公开参照应脱敏，日期备份不作为额外候选参与排名。

## 限额扩库与恢复

以下两套 collector 是已有实验的专用程序，参数、价格、输入证据和预算已固定：

```bash
# 无网络、无密钥，临时目录演练并清理
node scripts/collect-astra-map.js --endpoint official --profile low32 --dry-run
node scripts/collect-low-map.js --endpoint official --dry-run
```

真实命令、账本名与历史预算分别见 [初始实验](experiments/2026-09-07-astra-map.md)
和 [扩库实验](experiments/2026-09-07-low-map-expansion.md)。这两轮已完成，文档不是再次采集指令。
原 Astra/Sol collector 在扩库后拒绝覆盖完整候选验证。恢复只用原账本和兼容配置，
不删除锁/账本来绕过守卫，不重发已完成的逻辑样本。

预算在发送前预留最坏尝试费用，共享并发账本；成功后按 usage 结算，未知用量、前序重试与
中断预留保留保守费用。账本估算不能当作账户余额或服务商实际扣费。
真实失败留在固定计划分母内，不追加成功样本替换它们。

## 网页开发与发布

```bash
npm --prefix ui install
npm --prefix ui run data
npm --prefix ui run dev
npm --prefix ui test
npm --prefix ui run build

# 用本地假中转验证接线，不消耗真实 API 额度
node ui/scripts/stub-relay.js --serves 'gpt-5.6-sol=gpt-5.6-luna' --port 8791 --oneapi
```

data 生成 ui/public/data/*.json，并逐位验证瘦身参照的完整候选计算无损；build 包含这一步。
dev 使用同一 Worker 的本地 workerd；不要把 compatibility_date 任意改为当前日期。
关闭页面会中断任务，已有样本保留，但 UI 没有按格续跑。实时检测只用 none/16 库，
low/32 地图展示不代表已接入实时检测。

`llmfingerprint.z0y0h.com` 在德国独立站。Cloudflare 仅解析 DNS，不能用 Wrangler 绑定此域名。
生产发布用 `npm --prefix ui run build` 的 `ui/dist/client`，排除 source map、`.assetsignore` 及本地配置。
发布前校验文件清单和同源代理，切换后保留上一版哈希资源以兼容已打开的页面。回退时恢复上一版静态目录。
旧站的 IndexedDB 不会自动迁移，切换浏览器站点前先在旧站导出需要的样本。
commit/push 本身不是部署。验证已有本地服务时复用服务，不擅自重启用户运行中的进程。

## 验证、提交与私有数据

- 统计改动跑相应 golden 与判定测试；参照/瘦身改动跑全库 build-data 自证；普通文档改动检查链接、
  CLI 用法、数值、匿名边界和 git diff --check，不需要发真实 API 请求。
- 项目按 task commit 后由 Codex review，修复并复审到 APPROVED 后交付。
- var/collections、var/runs、baselines、realtest 是测量证据，不能作为清理临时文件删除。
  只删本次不再使用的草稿、临时演练输出；不要强行 add 被忽略的真实端点或账本。
- 公共资料沿用 relay-A…relay-E 代号。发布结论给出采样日期、口径、固定分母、失败、
  参照版本和限制，不公开站名/host/auth_env/真实文件路径或 key。
