# 交易监控改造验收记录

基线为 `94bb23e`，验证日期为 2026-12-19。以下结果来自本机隔离数据库与模拟策略。没有对生产环境、真实交易账户或外部消息渠道进行操作。

## 原有问题和取舍

- 首页主要展示单策略权益。多策略共用账户时，直接求和会重复计算。新版使用明确的账户身份、环境、币种与唯一主来源，缺失、冲突及过期数据保留原因并排除。只有原始策略报告时，首页仍可查看单策略数据。
- 普通指标历史有保留期限，难以长期追踪成交更正。交易事件现在独立持久化，关联记录使用显式 ID。订单状态、成交和指令回执可分别核对。
- 旧资源集合整体版本前进时，个别项目仍可能收到较早数据。已补充时间校验。前端去掉了按策略逐个拉取首页完整遥测的请求。
- 清除了应用层强制直角和后台独立圆角，移除 Remix 图标、Outfit 和 Oxanium 依赖，更新内置静态资源、插件包和字体许可。没有删除正在使用的命令状态机、认证、Sandbox、主题隔离、历史报告协议或交易审计。没有另建兼容服务。
- 沿用项目的 Go 单体、Chi、双 SQLite WAL、受限事务、长轮询、SSE、React、Vite 和 Recharts。新增的 Inter 与 Lucide 对应用户指定的 shadcn 预设。Python 客户端无运行时第三方依赖。

## 参考和实现位置

[参考项目审查](ARCHITECTURE.md#trading-monitor-review--baseline-94bb23e)记录了基线和复用范围。QuantDinger 仅用于设计研究。以下源码固定在 `0ccd08856802aa7c71bd8f505dfa2d568ebe78a6`。

| 上游源码 | 采用的设计 | QuantBot 实现 |
| --- | --- | --- |
| [account_snapshot.py](https://github.com/OpenByteInc/QuantDinger/blob/0ccd08856802aa7c71bd8f505dfa2d568ebe78a6/backend_api_python/app/services/live_trading/account_snapshot.py) | 区分账户与策略分配 | [账户汇总](../internal/telemetry/trading.go)、[共同收盘值](../internal/telemetry/curve.go) |
| [position_ownership.py](https://github.com/OpenByteInc/QuantDinger/blob/0ccd08856802aa7c71bd8f505dfa2d568ebe78a6/backend_api_python/app/services/live_trading/position_ownership.py) | 分开展示归属、差异与限制 | [交易对象](../internal/control/trading.json)、[账户与持仓](../web/src/app/trading.tsx) |
| [fill_evidence.py](https://github.com/OpenByteInc/QuantDinger/blob/0ccd08856802aa7c71bd8f505dfa2d568ebe78a6/backend_api_python/app/services/live_trading/fill_evidence.py) | 订单和成交分开记录，费用可更正 | [交易证据](../internal/telemetry/evidence.go)、[查询和活动](../web/src/app/orders.tsx) |
| [dry_run_deviation.py](https://github.com/OpenByteInc/QuantDinger/blob/0ccd08856802aa7c71bd8f505dfa2d568ebe78a6/backend_api_python/app/services/dry_run_deviation.py) | 方向一致的滑点和显式参考价 | [执行质量](../internal/telemetry/quality.go)、[分布图](../web/src/components/execution-quality.tsx) |

## 变更与验收

| 本地提交 | 范围和验收 |
| --- | --- |
| `983990c` | 审查原有实现、参考项目和许可，明确交易执行留在外部进程。 |
| `aae3b95` `c6fad7a` `405f6c6` | [交易协议 v1](TRADING.md) 与 [数据库变更](DATABASE.md#trading-profile-storage)。测试非法值、固定高风险范围、成交重放与更正、关联 ID 和迟到快照。 |
| `0a5fd66` `3822b3a` | 共享账户、同源历史、缺口与回撤。测试模拟和实盘隔离、币种、主来源冲突、精确小数和缺失值。 |
| `62edb8c` `f33bea1` `aff7ce8` `3b90e7d` | 首页、账户、策略、订单与成交、控制中心。浏览器验证交易筛选、持仓、时间线、详情、审计和确认范围。 |
| `0c75595` `a4064c4` | 执行质量、状态监测、告警冷却和恢复。验证滑点、延迟、分位数和对外通知队列。 |
| `ff988a8` `697115b` | 监控摘要与局部刷新。验证最新状态、最近活动、SSE 和页面交互。 |
| `9eabef2` `5305aa4` `a18dcc7` | Agent 模式、资源版本和 [Python SDK](../sdk/python/quantbot_agent/client.py)。验证续期、队列、许可目标、被改动的参数、丢失回执、到期与待核对状态。 |
| `79ad278` `3955133` `3c3175f` | [模拟策略](../examples/v3/paper_monitor.py) 与 [LumiBot 观测示例](../examples/v3/lumibot_monitor.py)。验证暂停、恢复、调参、确认平仓、撤销未成交部分和重启补报。 |
| `21ae161` `4b3db5a` | [Rhea 预设](SHADCN_UI.md) 与账户表。浏览器实测卡片和弹窗 24px，导航和表单控件 18px。验证明暗模式、五种宽度及账户表宽度。Lyra 2.0.2 单独打包。 |
| `4709547` | 修复主机容量接口误拒以短横线或下划线开头的策略 ID。增加固定样例，专项测试连续通过 12 次。 |
| `9acc736` `196936d` | 补齐容器诊断编译依赖。混合压测使用真实可安装的 Lyra 和 Classical。验证两个架构的容器及混合工作负载。 |
| `b09c575` `266a544` | 接入协议、OpenAPI、回退步骤和[性能报告](BENCHMARK.md#trading-monitor-comparison)。实际发送文档示例、校验响应结构，对照 17 组压测原始记录。 |

## 验证结果

- `go vet ./...`、`go test -count=1 ./...` 和 `go test -count=1 -race ./...` 均通过。Go 模块列表和核心源码未发现对指定券商和策略框架的直接依赖。保留认证、CSRF、来源检查、凭据撤销、命令许可唯一性和 iframe 隔离测试。
- 使用 `go build -o /tmp/quantbot ./cmd/quantbot` 构建后，`PYTHONPATH=sdk/python QB_TEST_BINARY=/tmp/quantbot python3 -m unittest discover -s sdk/python/tests` 通过 9 项。服务停止后模拟策略独立完成两笔买入和一笔卖出，客户端和服务重启后按同一追踪 ID 查到三笔独立成交。另将会话有效期设为 8 秒，在第 10 秒以后发送模拟刷新，原有 Python、Node.js、Go 和 Shell 客户端均成功并重复提交同一回执。
- `npm ci`、类型检查、5 项单元测试和 Vite 构建通过。重建后 `web/dist` 无差异。使用 `QB_BROWSER_CHANNEL=chrome npm run test:e2e` 通过 7 项 Playwright 测试。覆盖 390、430、768、1280、1600px 和明暗模式，共生成 140 张测试截图，抽查了工作台、账户、成交和后台等页面。测试中发现并修复了下拉框默认箭头混入选项文本及桌面账户表时间列溢出。
- [OpenAPI](openapi.json) 通过 openapi-spec-validator。临时服务验证账户、成交、净值示例与响应结构。仅使用 Agent 会话访问五个新增浏览器接口均返回 401，缺少幂等键的浏览器命令返回 400。SDK 在领取许可后重新校验不可变字段。该检查无法替代外部程序对持仓归属和交易风险的判断。
- `shellcheck install.sh deploy/smoke.sh` 与 `docker compose config --quiet` 通过。Docker Desktop 本机分别构建 linux/amd64 和 linux/arm64，运行 [smoke.sh](../deploy/smoke.sh) 验证健康、非 root、首次初始化、doctor、备份、独立卷恢复和重启登录。使用旧二进制建立账户与策略，备份后升级到新二进制，再用旧程序恢复到空目录。三个阶段均可登录、找到策略并通过 control.db 的 SQLite quick_check。
- 100 个 Agent 持续写入中位数约为每秒 2308 → 2314 条。短测约为 2551 → 2125 条。详情见[性能记录](BENCHMARK.md#trading-monitor-comparison)。比较没有显示稳定的吞吐提升。

## 接入、升级和限制

1. 从当前源码运行 `go run ./cmd/quantbot serve` 或使用[本地 Docker 构建](DEPLOYMENT.md#run-this-checkout)。默认 Compose 取远端已发布镜像。升级已有 Go 实例前停止上报、核对待处理命令、停服并备份。回退时恢复到空目录，保留升级后产生的回执供人工核对。
2. 在后台创建模拟策略，在私有工作目录保存 quantbot.json，按[接入指南](TRADING.md#try-the-paper-replay)运行模拟程序。现有系统没有足够证据推断历史账户归属，需要主动声明交易能力并重新上报快照。安装过的 Lyra 需另行上传新版 ZIP。
3. 同一账户的主来源由可信 Agent 声明。成交版本按策略和账户去重，不提供跨策略券商总账核销。当前主来源变化会影响历史曲线。权益变动包含出入金。执行质量分布只统计当前页可用样本。单次来源上限 2000，曲线每组最多 64 个账户，交易查询每页最多 200 条，关联记录最多 50 条。
4. 高风险动作限定固定作用范围，实际风控与执行留给 Agent。旧进程的未决命令需要人工核对。本地日志使用 POSIX 权限，没有在 Windows 验证。普通观察值允许合并。交易事件没有自动过期，需规划磁盘和备份。
5. 没有连接真实 LumiBot、Alpaca、Schwab、Telegram 或外部 Webhook。未在独立 2 核 2GB VPS、真实手机或原生双架构服务器上复测。浏览器使用本机 Chrome。可选 Lyra 构建仍提示单个 JS 文件大于 500 kB。没有发布镜像、推送提交或部署生产环境。
