# low / 32 地图扩库（2026-09-07）

用户在完成 Astra/Sol 后充值 $5，授权补完剩余型号。根据其先前报告的 $0.70 余额，
本轮新增采样硬上限设为 **$5.60**；这不是账户余额查询。原 Astra/Sol 账本和样本不重置。

## 固定方案

- 官方 `https://api.openai.com/v1/responses`，`reasoning.effort: low`、`max_output_tokens: 32`、`store: false`。
- 新增 9 型号：GPT-5.1、5.2、5.3-Codex、5.4、5.4 Mini、5.4 Nano、5.5、5.6 Luna、5.6 Terra。
- 沿用原 40 格电池：每型号 20 次/格参照 + 15 次/格独立复测，共 1,400 次；全部通过时新增 12,600 次。
- 每型号先采 3 次/格预检，包含在参照的 20 次中；有效率低于 80% 不继续正式采样。
  正式参照仍要求至少 80% 有效；失败型号保留预检或采集证据，不能混进候选库。
- 原 Astra/Sol 的 1,200 条独立复测样本在扩展后的全部候选中重新判定，不沿用两候选的旧结论。
- 统计、归一化、命名门槛均复用现有实现，不根据结果调整。额外 Sol none 对照不属于本轮范围。

价格来自 [OpenAI Docs 官方价格表](https://developers.openai.com/api/docs/pricing)，
各型号允许的返回快照也按官方模型页固定在脚本中。按每次 49 输入、14 输出 token 场景，
预计新增 $3.05466；不同型号的实际推理用量尚待预检，不能当成保证费用。

## 运行与审计

```bash
# 零网络、零密钥，临时目录中完整演练；退出后清理
node scripts/collect-low-map.js --endpoint official --dry-run

# 仅预检；随后去掉该选项即可从同一账本续采
node scripts/collect-low-map.js --endpoint official --preflight-only
node scripts/collect-low-map.js --endpoint official

# 离线查看地图
node scripts/model-matrix.js --fp-protocol responses-low-32
```

持久账本 `var/collections/low-32-expansion.jsonl` 不得删除来重试。
配置绑定原参照与复测证据 SHA256、旧账本 SHA256、电池、归一化配置、价格与样本数。
每个请求先预留三次传输尝试、2,048 输入 token 与 32 输出 token 的最坏费用；
成功后按返回 usage 结算，未知用量/重试/崩溃残留保留保守费用，整轮不超过 $5.60。

与原采集脚本共用锁，防止两轮并发花费；原命令在扩库后拒绝覆盖新的完整候选验证。
所有新参照与复测完成后才发布，原 Astra/Sol 文件保持逐字不变。复测摘要继续绑定完整候选库 SHA256。

## 执行状态

12,600 次零成本演练完成，参照与独立复测完整落盘后自动清理临时目录；主项目 256 项测试通过。
采样程序正在审查；尚未开始真实新增采样。
