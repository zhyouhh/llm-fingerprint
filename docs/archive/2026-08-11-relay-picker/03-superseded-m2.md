# 2026-08-11 方案归档：已被替代的 M2 方案

> 历史设计记录，2026-09-08 分卷归档。原复选框、行号、路径与外部资料均保留当时语境，
> 不作为当前待办或接口约束；原章节之间的引用按 [归档索引](../../plans/README.md) 查阅。
> 当前实现以 [架构](../../architecture.md)、[方法](../../methodology.md) 和代码为准。
> 原 M2 的 SQLite/VPS/Docker/cron 方案已由浏览器计算 + 无状态 Worker 取代。

## 任务分解 · 里程碑 2（持久化 + 网页 + 远端部署 + 监控）

> **前提：里程碑 1 已达成**（真的用它选过一次型）。在那之前不开工——
> 这一段的跨模块约定正是里程碑 1 缩小范围要避开的那批，等有了真实使用经验再定更靠谱。
> 下面只给骨架与要解决的问题，**不写到可直接实施的粒度**（写细了就是重蹈第 2–5 轮的覆辙）。

- **持久化**：把 `var/runs/*.json` 导入 `node:sqlite`。表结构与迁移在那时按实际产出的 JSON 定，
  不预先设计。要解决的问题：指纹样本与非指纹样本的维度不同（前者有 role/cell/rep，后者没有）。
- **Web UI**：`node:http` + 单页静态 HTML + JSON API。三视图：横评表 / 端点详情 / 历史趋势。
  必须显示：置信区间、本次逻辑探针数与网络尝试数、低置信角标、参照 `collected_utc` 超 90 天标黄、失败 run 横幅、
  以及页脚的 CC-BY 署名与失效区声明（见「复用」与「风险」两节）。
- **远端部署**：VPS + Docker + Cloudflare Tunnel + Access（免费 50 席位）。
  已知要点：容器内服务须绑 `0.0.0.0`（cloudflared 是另一个容器），公网隔离靠 compose 的
  `127.0.0.1:8787:8787` 端口映射；基础镜像 **`node:24`**，`node:22` 的 `node:sqlite` 需要 flag。
- **定时监控**：每周重跑 L1 + reasoning 巡检，与历史基线比，异常出横幅。

### M2-A：数据层（SQLite）

- [ ] 新建 `src/lib/db.js`：`openDb(path)` 建表——🔴 **表结构按里程碑 1 实际产出的 `var/runs/*.json` 现定**
      （本 plan 不预设 DDL，理由见「数据存哪」；那一节的三条约束是设计输入，不是表结构）、`schema_version` 迁移、
      以及 `insertRun` / `insertSamples`（批量事务）/ `saveVerdict` / `saveProfile` / `savePerf` /
      各查询函数。
      **验收**：`test/db.test.js` 用临时文件库跑一遍写入-读出往返，**逐字段断言下列易漏项能存能取**：
      `samples.raw` / `finish_reason` / `model_reported` / `usage_json` / `error_json`；
      **`probe_events` 的一条 L0b 记录与一条 reasoning_item 记录**（不许塞进 `samples`）；
      `verdicts.s_screen` / `t_pass` / `t_fail`（L1 产出，与 L2 的 `s` 分列）、`verdicts.low_confidence`；
      🔴 **里程碑 1 新增的必须一并往返**：每条样本的种类、尝试次数与状态
      （状态集随种类而变，以**契约代码**为准）、
      `meta.probes` 与 `meta.http_attempts`**两个分开的计数列**（**不许退回单个 `requests_sent`**——
      里程碑 1 已经证明合成一列在有重试时必然有一边是错的）；
      L2 的 `subject_valid_rate` / `control_valid_rate` **两侧分列**，不合并；
      `perf.latency_p50/p95`；`reasoning_checks` 一整行；
      `endpoints.auth_env` / `subject_model` / `control_model`；重复 `openDb` 幂等不重复建表。
- [ ] 从 `config/endpoints.json` 同步端点到 `endpoints` 表（`upsert`），**字段全同步**：
      `id / name / base_url / protocol / auth_env / subject_model / control_model / notes`。
      🔴 **`auth_env` 只存变量名，绝不存变量的值。**
      **验收**：改一次 `name` 再同步，表内值更新而 `id` 不变；且表内 8 个字段与 JSON 逐项一致
      （不是只同步一半）。
- [ ] **密钥不进产物的可执行验证**（里程碑 2 的 db 版本；里程碑 1 的对应验收见「测试与验收」场景 8）：在 `src/lib/db.js` 的写入路径上确保 key 不进入任何列，
      并写一条测试——用一个形如 `sk-CANARY-<随机>` 的假 key 跑一遍完整写入路径（stub adapter，
      不发真实请求），然后 `grep` 整个数据库文件与进程 stdout/stderr，**断言 canary 一次都不出现**。
      **这条规则此前只写在「配置与密钥」一节，没有任何验证工序。**
      **验收**：`test/db.test.js` 中该用例通过；故意把 key 写进 `runs.note` 时该用例失败。
- [ ] **M2-A 完成**：`npm test` 退出码 `0`；`test/db.test.js` 全部通过（含密钥 canary 用例）；
      `npm run test:golden` 仍是 `pass 13 / fail 0`。**离线可验**。

### M2-B：Web UI

- [ ] 新建 `ui/server.js`：`node:http`，实现「HTTP API」表中全部路由 + 静态文件服务
      （只服务 `ui/public/` 下的 `.html/.js/.css`，路径穿越必须拒绝）。
      **监听地址读环境变量 `HOST`，默认 `127.0.0.1`**（容器内由 compose 设为 `0.0.0.0`）。
      `POST /api/run` 异步执行，立即返回 `run_id`，进度写 `runs.status`。
      **验收**：`test/server.test.js` 起服务后断言——`GET /api/endpoints` 返回 200 JSON；
      `GET /../../etc/passwd` 返回 403 或 404 而非文件内容。
- [ ] 新建 `ui/public/index.html` + `app.js` + `app.css`：三个视图——
      ① 横评表（列同 CLI，表头可点击换排序键）；② 端点详情（画像 + 历史 run 列表 + 判定详情）；
      ③ 趋势图（`S_screen` 随时间，用内联 SVG 画，不引图表库）。
      每个判定旁边显示**置信区间**、**本次逻辑探针数与网络尝试数**，以及 `low_confidence` 为真时的
      **低置信角标**（鼠标悬停给出原因：有效补全率落在 20–80% 区间）。
      **验收**：三个视图都能打开且数据与对应 API 返回一致；表头点击后排序真的变化；
      手工把某条 `verdicts.low_confidence` 置 1，刷新后该判定旁出现角标。
- [ ] **参照时效标黄**：判定结果旁显示所用参照的 `collected_utc`；**超过 90 天时标黄并提示重采**。
      （风险表「参照过期」那一行的唯一实现工序。）
      **验收**：把 `reference/genuine-gpt-5.6-sol.json` 的 `collected_utc` 临时改成 100 天前，
      刷新页面该字段显示为黄色警告；改回后恢复正常。
- [ ] **失败 run 横幅**：首页顶部对 `runs.status='failed'` 的记录显示横幅，列出端点与时间。
      （「部署与运维 · 监控」那一条的唯一实现工序。）
      **验收**：手工往 `runs` 插一条 `status='failed'`，刷新首页出现横幅；删掉后横幅消失。
- [ ] 页脚固定显示两条声明：
      ① `参考指纹库 © Tomáš Bruckner, CC BY 4.0 · DOI 10.5281/zenodo.21278557 · 本项目对原始数据做了子集化与重排`；
      ② 失效区：`本工具对「中转仅把 ≤20% 请求路由到替换模型」的低比例掺假不具备可靠检出能力（见 plan 风险表）`。
      **验收**：两条在所有三个视图上都可见（页脚而非首页专属）。
- [ ] 往 `package.json` 加 `"serve": "node ui/server.js"`（阶段 0 特意没加，到这里才需要）。
- [ ] **M2-B 验收**：`npm run serve` 打印 `listening on http://127.0.0.1:8787`（未设 `HOST` 时）；
      浏览器打开能看到横评表且数据与 CLI 输出一致；点击表头能改排序；页脚两条声明可见。

### M2-C：VPS 部署

- [ ] 新建 `deploy/Dockerfile`：基于 `node:24-bookworm-slim`；`COPY` 源码；
      **不执行 `npm install`**（无依赖）；`CMD ["node","ui/server.js"]`；非 root 用户运行。
      **验收**：`docker build -t llmfp -f deploy/Dockerfile .` 成功，**并且**
      `docker run --rm llmfp node -e "require('node:sqlite');console.log('ok')"` 打印 `ok`。
      🔴 **第二条不能省**：`docker build` 不执行应用代码，基础镜像选错（例如 `node:22`）
      要到容器起来才崩，而那时已经在部署现场了。
- [ ] 新建 `deploy/docker-compose.yml`：服务 `app`（`restart: unless-stopped`、
      `env_file: .env`、**`environment: HOST=0.0.0.0`**、挂载 `./var:/app/var`、
      端口映射写死 `"127.0.0.1:8787:8787"`）+ 服务 `cloudflared`
      （`restart: unless-stopped`，token 模式连 Tunnel，指向 `http://app:8787`）。
      🔴 **`HOST=0.0.0.0` 不能省**：容器里的 `127.0.0.1` 是该容器自己的 loopback，
      cloudflared 在另一个容器里，连 `app:8787` 会被拒——M2-C 的部署验收会卡死在这。
      公网隔离靠端口映射的 `127.0.0.1:` 前缀，不靠进程监听地址。
      **验收**：`docker compose config` 无错误；`docker compose up -d` 后
      `docker compose exec cloudflared wget -qO- http://app:8787/api/endpoints` 能拿到 JSON。
- [ ] 新建 `deploy/cloudflared-config.example.yml` 与部署步骤文档（写进 `README.md` 的「部署」节）：
      创建 Tunnel → 指向 `http://app:8787` → 在 Cloudflare Zero Trust 建一个 Access Application，
      策略为「允许指定邮箱」→ 免费额度 50 席位。
      **验收**：文档里的步骤能被一个没参与过本项目的人照着走完，不需要回来问；
      `deploy/cloudflared-config.example.yml` 不含任何真实 token 或域名（用占位符）。
- [ ] VPS 上 `.env` 权限 `600`；`var/` 目录加 cron 备份（`sqlite3 .backup` 每日一次，保留 7 份）。
      **验收**：`ls -l .env` 显示 `-rw-------`；手动跑一次备份脚本产出文件。
- [ ] **M2-C 验收**：从**另一台设备**打开 Tunnel 域名，经 Access 邮箱验证后看到横评表；
      直接访问 VPS 公网 IP:8787 **连接被拒绝**（未开放端口）。



## 部署与运维

**里程碑 1 没有部署**——它是一组本机 CLI，产物是 `var/runs/` 下的 JSON 文件。
唯一的运维事项：

- `var/` 已在 `.gitignore` 里；结果文件含端点 URL **但不含 key**（验收场景 8 卡这一条）。
- **每季度检查 `reference/` 是否需要重采**（模型版本更新后旧参照失效）；
  结果输出里会显示参照的 `collected_utc`，超 90 天时打印一行提醒。
- 磁盘：每次 l2 约 180 条样本、单文件几百 KB，可忽略。

**里程碑 2 才有的**（发布 / 回滚 / 备份 / 告警）在那时定，见「任务分解 · 里程碑 2」。

---
