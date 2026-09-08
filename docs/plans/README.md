# 阶段状态与历史方案

核对日期：2026-09-08。原方案的复选框已经冻结；现行接口以 [contracts.js](../../src/contracts.js)
为准，当前使用见 [操作手册](../runbook.md)。本表只表示仓库能力，不表示已完成供应商采购或最新代码已部署。

| 项目 | 状态与依据 |
|---|---|
| 原阶段 0–6、8：契约、采集、L0/L1/L2、CLI 横评与验收 | 已交付；后续加入同协议参照、独立指认、重判与预算等修订 |
| 网页 | 已改为浏览器计算 + 无状态 Worker（`19adf1c`），历史站点已上线 |
| 公开发布边界 | `45401aa` 起 relay 代号化，真实端点配置/日志忽略；本次继续保持 |
| Astra 与 low/32 地图 | 10 候选参照与 10 批独立复测完成；见扩库实验，实时检测仍是 none 库 |
| 原阶段 7 reasoning 巡检 | 未完成原型；quick-check/calibrate-probes 存在，但 usable_families 为空，无六档与统一结果闭环 |
| 原 M2 SQLite/VPS/Docker/Access/cron | 已被当前网页架构替代，不再作为待办 |

## 未决，未排期

- **Reasoning 巡检**：当用户要验证降档时重新设计、标定可用题族并补齐持久结果与横评；
  现有 low/high 原型不等于该目标已完成，不能按旧计划直接宣称可用。
- **弃用脚本退役**：compare-baselines.js、calibrated-compare.js 保留但不进推荐流程；
  删除前确认是否仍有外部调用者，并提供迁移到 compare/rejudge 的路径。
- **无 reasoning 参数的采样口径**：若要纳入不接受该参数的模型，须新建协议及同口径参照；
  不能改现有请求体后沿用旧库。当前没有排期或完整兼容性承诺。

## 原方案分卷

原 [2026-08-11 方案路径](2026-08-11-relay-picker-plan.md) 保留为跳转入口。
以下分卷保留原文及修订顺序，旧路径、行号、外部资料与实施命令均属当时语境：

| 分卷 | 原行段 |
|---|---|
| [评审过程](../archive/2026-08-11-relay-picker/00-review-history.md) | 1–192 |
| [背景与决策](../archive/2026-08-11-relay-picker/01-decision-record.md) | 193–503、1670–1741 |
| [契约与 M1 实施](../archive/2026-08-11-relay-picker/02-contract-and-m1-history.md) | 504–1506、1610–1655 |
| [已被替代的 M2](../archive/2026-08-11-relay-picker/03-superseded-m2.md) | 1507–1609、1656–1669 |

历史测量与开发日志另见 [2026 年 7–8 月归档](../archive/2026-08-project-history.md)。
