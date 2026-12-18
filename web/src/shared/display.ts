import type { Definition } from "./api";
import { useLanguage } from "./i18n";

type Labels = Record<string, readonly [string, string]>;

const kinds: Labels = {
  status: ["运行状态", "Status"], connection: ["连接", "Connection"],
  portfolio: ["账户组合", "Portfolio"], equity: ["权益", "Equity"],
  position: ["持仓", "Positions"], order: ["订单", "Orders"],
  fill: ["成交", "Fills"], performance: ["绩效", "Performance"],
  metric: ["指标", "Metrics"], ohlcv: ["K 线", "Candles"],
  signal: ["信号", "Signals"], risk: ["风控", "Risk"],
  alert: ["告警", "Alerts"], log: ["日志", "Logs"], command: ["指令", "Commands"],
};
const fields: Labels = {
  unresolved_incident: ["未恢复", "Open incident"],
  opportunities: ["候选机会", "Opportunities"], strategy_status: ["策略状态", "Strategy status"],
  signal_source: ["信号来源", "Signal source"], market_direction: ["市场方向", "Market direction"],
  timeframes: ["分析周期", "Timeframes"], risk_factors: ["风险因素", "Risk factors"],
  data_quality: ["数据质量", "Data quality"], occurred_at: ["发生时间", "Occurred at"],
  first_fill_at: ["首笔成交时间", "First fill"], completed_at: ["完成时间", "Completion"],
  environment: ["环境", "Environment"], display_name: ["显示名称", "Display name"],
  version: ["版本", "Version"], primary: ["主来源", "Primary"], amount: ["金额", "Amount"],
  locked_at: ["锁定时间", "Locked at"], available_quantity: ["可用数量", "Available quantity"],
  opened_at: ["开仓时间", "Opened"], updated_at: ["更新时间", "Updated"],
  config_version: ["配置版本", "Configuration version"], framework: ["框架", "Framework"],
  underlying_id: ["基础标的", "Underlying"], multiplier: ["合约乘数", "Multiplier"],
  return_rate: ["收益率", "Return rate"],
  count: ["样本", "Samples"], mean: ["平均值", "Mean"], median: ["中位数", "Median"],
  bps: ["滑点 (bp)", "Slippage (bp)"], spread: ["买卖价差", "Spread"],
  adverse_cost: ["不利成本", "Adverse cost"], improvement: ["有利价差收益", "Improvement"],
  submission_ms: ["提交延迟 (ms)", "Submission (ms)"], acknowledgement_ms: ["确认延迟 (ms)", "Acknowledgement (ms)"],
  fill_ms: ["成交延迟 (ms)", "Fill latency (ms)"], first_fill_ms: ["首笔成交 (ms)", "First fill (ms)"],
  complete_fill_ms: ["全部成交 (ms)", "Completion (ms)"], fill_rate: ["成交率", "Fill rate"],
  partial_rate: ["部分成交率", "Partial rate"], rejection_rate: ["拒绝率", "Rejection rate"], cancellation_rate: ["取消率", "Cancellation rate"],
  risk: ["风险", "Risk"], instrument: ["标的", "Instrument"],
  instrument_id: ["标的编号", "Instrument id"],
  trace_id: ["追踪编号", "Trace id"],
  position_id: ["持仓编号", "Position id"],
  parent_order_id: ["原订单", "Parent order id"],
  fill_id: ["成交编号", "Fill id"],
  trade_id: ["交易编号", "Trade id"],
  account_snapshot: ["账户快照", "Account snapshot"],
  allocation: ["策略分配", "Allocation"],
  allocated: ["分配资金", "Allocated"],
  strategy_position: ["策略持仓", "Strategy position"],
  account_position: ["账户持仓", "Account position"],
  reconciliation: ["持仓对账", "Reconciliation"],
  analysis: ["策略报告", "Analysis"],
  execution_quality: ["执行质量", "Execution quality"],
  broker_status: ["券商连接", "Broker status"],
  risk_status: ["风险状态", "Risk status"],
  ownership: ["持仓归属", "Ownership"],
  exposure_direction: ["敞口方向", "Exposure direction"],
  market_value: ["市值", "Market value"],
  average_cost: ["平均成本", "Average cost"],
  unrealized_pnl: ["浮动盈亏", "Unrealized pnl"],
  pnl: ["盈亏", "Pnl"],
  available_funds: ["可用资金", "Available funds"],
  buying_power: ["购买力", "Buying power"],
  margin_used: ["保证金占用", "Margin used"],
  daily_pnl: ["当日盈亏", "Daily pnl"],
  order_event: ["订单变动", "Order event"],
  incident: ["异常", "Incident"],
  cash_flow: ["资金变动", "Cash flow"],
  decision: ["决策", "Decision"],
  raw_status: ["原始状态", "Raw status"],
  order_type: ["订单类型", "Order type"],
  requested_quantity: ["委托数量", "Requested quantity"],
  filled_quantity: ["累计成交", "Filled quantity"],
  average_fill_price: ["成交均价", "Average fill price"],
  fill_quantity: ["成交数量", "Fill quantity"],
  quantity_type: ["数量口径", "Quantity type"],
  fill_price: ["成交价格", "Fill price"],
  fees: ["费用", "Fees"],
  fee_status: ["费用状态", "Fee status"],
  fee_currency: ["费用币种", "Fee currency"],
  realized_pnl: ["已实现盈亏", "Realized pnl"],
  reason: ["原因", "Reason"],
  difference: ["数量差异", "Difference"],
  allow_open: ["允许开仓", "Allow open"],
  allow_reduce: ["允许减仓", "Allow reduce"],
  locked: ["安全锁", "Locked"],
  broker_quantity: ["券商数量", "Broker quantity"],
  strategy_quantity: ["策略数量", "Strategy quantity"],
  other_quantity: ["其他策略", "Other quantity"],
  unallocated_quantity: ["未分配", "Unallocated quantity"],
  current: ["有效", "Current"],
  stale: ["已过期", "Stale"],
  no_primary: ["未指定主来源", "No primary"],
  source_conflict: ["主来源冲突", "Source conflict"],
  identity_conflict: ["账户身份冲突", "Identity conflict"],
  incomplete: ["数据不完整", "Incomplete"],
  reference_type: ["参考口径", "Reference type"],
  reference_price: ["参考价", "Reference price"],
  signal_at: ["信号时间", "Signal at"],
  submitted_at: ["提交时间", "Submitted at"],
  acknowledged_at: ["确认时间", "Acknowledged at"],
  model_version: ["模型版本", "Model version"],
  strategy_version: ["策略版本", "Strategy version"],
  expected_return: ["预测收益", "Expected return"],
  realized_return: ["实际收益", "Realized return"],
  score: ["评分", "Score"],
  probability: ["概率", "Probability"],
  confidence: ["置信度", "Confidence"],
  utilization: ["资金使用率", "Utilization"],
  synced_at: ["同步时间", "Synced at"],
  asset_type: ["资产类别", "Asset type"],
  broker: ["券商", "Broker"],

  accountId: ["账户", "Account"], account_id: ["账户", "Account"],
  positionId: ["持仓编号", "Position ID"], orderId: ["订单编号", "Order ID"],
  order_id: ["订单编号", "Order ID"], fillId: ["成交编号", "Fill ID"],
  signal_id: ["信号编号", "Signal ID"], decision_id: ["决策编号", "Decision ID"],
  command_id: ["指令编号", "Command ID"], correlation_id: ["关联编号", "Correlation ID"],
  symbol: ["标的", "Symbol"], side: ["方向", "Side"], direction: ["方向", "Direction"],
  currency: ["币种", "Currency"], quantity: ["数量", "Quantity"],
  filledQuantity: ["已成交数量", "Filled quantity"], entryPrice: ["开仓价", "Entry price"],
  markPrice: ["标记价", "Mark price"], price: ["价格", "Price"],
  cash: ["现金", "Cash"], margin: ["保证金", "Margin"], available: ["可用", "Available"],
  dailyPnl: ["当日盈亏", "Daily P&L"], totalPnl: ["累计盈亏", "Total P&L"],
  realizedPnl: ["已实现盈亏", "Realized P&L"], unrealizedPnl: ["浮动盈亏", "Unrealized P&L"],
  equity: ["权益", "Equity"], drawdown: ["回撤", "Drawdown"], value: ["数值", "Value"],
  fee: ["费用", "Fee"], state: ["运行状态", "State"], status: ["状态", "Status"],
  severity: ["级别", "Severity"], source: ["来源", "Source"],
  message: ["说明", "Message"], code: ["代码", "Code"],
  open: ["开盘", "Open"], high: ["最高", "High"], low: ["最低", "Low"],
  close: ["收盘", "Close"], volume: ["成交量", "Volume"],
  "Observed at": ["观测时间", "Observed at"],
  "Related IDs": ["关联编号", "Related IDs"],
  "Resource ID": ["资源编号", "Resource ID"],
};
const severity: Labels = {
  debug: ["调试", "Debug"], info: ["信息", "Info"], warning: ["警告", "Warning"],
  error: ["错误", "Error"], critical: ["严重", "Critical"],
};
const risk: Labels = {
  low: ["低风险", "Low risk"], medium: ["中风险", "Medium risk"],
  high: ["高风险", "High risk"], critical: ["极高风险", "Critical risk"],
};
const side: Labels = {
  buy: ["买入", "Buy"], sell: ["卖出", "Sell"], long: ["多头", "Long"],
  short: ["空头", "Short"], flat: ["空仓", "Flat"], hold: ["持有", "Hold"],
};
const tradeValues: Labels = {
  incremental: ["增量", "Incremental"], cumulative: ["累计", "Cumulative"],
  account: ["账户", "Account"], strategy: ["策略", "Strategy"], unallocated: ["未分配", "Unallocated"], manual: ["人工", "Manual"],
  normal: ["正常", "Normal"], connected: ["已连接", "Connected"], disconnected: ["已断开", "Disconnected"],
  positive: ["正向", "Positive"], negative: ["反向", "Negative"], neutral: ["中性", "Neutral"],
  stale: ["数据过期", "Stale"],
  paper: ["模拟", "Paper"], live: ["实盘", "Live"], unknown: ["未知", "Unknown"],
};
const orderStatus: Labels = {
  normal: ["正常", "Normal"],
  created: ["已创建", "Created"], submitted: ["已提交", "Submitted"], accepted: ["已接受", "Accepted"],
  pending_cancel: ["撤单中", "Pending cancel"], replaced: ["已替换", "Replaced"], unknown: ["未知", "Unknown"],
  mismatch: ["有差异", "Mismatch"], consistent: ["一致", "Consistent"], resolved: ["已恢复", "Resolved"],
  new: ["新建", "New"], open: ["挂单中", "Open"], partially_filled: ["部分成交", "Partially filled"],
  filled: ["已成交", "Filled"], cancelled: ["已取消", "Cancelled"],
  rejected: ["已拒绝", "Rejected"], expired: ["已过期", "Expired"],
};
const runState: Labels = {
  starting: ["启动中", "Starting"], running: ["运行中", "Running"],
  paused: ["已暂停", "Paused"], stopped: ["已停止", "Stopped"], error: ["异常", "Error"],
};
const delivery: Labels = {
  queued: ["待发送", "Queued"], sending: ["发送中", "Sending"], sent: ["已发送", "Sent"],
  failed: ["发送失败", "Failed"], cancelled: ["已取消", "Cancelled"],
};
const scope: Labels = {
  heartbeat: ["心跳", "Heartbeat"], report: ["数据上报", "Reporting"],
  control: ["能力与状态", "Capabilities and state"], command: ["领取与回执", "Command execution"],
};
const reasons: Labels = {
  "confirmation required by policy": ["按策略要求确认", "Confirmation required by policy"],
  "authorized and queued": ["已授权并进入队列", "Authorized and queued"],
  "operator cancelled": ["操作人取消", "Operator cancelled"],
  "claim response requires reconciliation": ["领取结果需要核对", "Claim response requires reconciliation"],
  "executor accepted": ["执行器已领取", "Executor accepted"],
  "one-time execution permit issued": ["已发放一次性执行许可", "One-time execution permit issued"],
  "execution deadline elapsed before receipt": ["执行截止前未收到回执", "Execution deadline elapsed before receipt"],
  "execution receipt recorded": ["已保存执行回执", "Execution receipt recorded"],
  "restored from backup": ["从备份恢复", "Restored from backup"],
};

export function useDisplay() {
  const { t, lang } = useLanguage();
  const locale = lang === "zh" ? "zh-CN" : "en";
  const label = (dictionary: Labels, value: string) =>
    Object.hasOwn(dictionary, value) ? (dictionary[value]?.[lang === "zh" ? 0 : 1] ?? value) : value;
  function value(input: unknown, definition?: Definition): string {
    if (input == null) return "—";
    if (typeof input === "boolean") {
      return definition?.kind === "toggle"
        ? t(input ? "controlOn" : "controlOff")
        : t(input ? "yes" : "no");
    }
    if (typeof input === "string") {
      return definition?.options?.find((option) => option.value === input)?.label ?? input;
    }
    if (Array.isArray(input)) return input.map((item) => value(item, definition)).join(" · ") || "—";
    if (typeof input === "object") return JSON.stringify(input);
    return String(input);
  }
  function tableValue(key: string, input: unknown) {
    if (typeof input === "string") {
      if (["market_connection", "broker_connection", "quantity_type", "broker_status", "risk_status", "ownership", "exposure_direction", "environment"].includes(key)) return label(tradeValues, input);
      if (key === "side" || key === "direction" || key === "decision") return label(side, input);
      if (key === "status") return label(orderStatus, input);
      if (key === "state") return label(runState, input);
      if (key === "severity") return label(severity, input);
    }
    return value(input);
  }
  function series(kind: string, raw: string) {
    try {
      const parts: unknown = JSON.parse(raw);
      if (Array.isArray(parts) && parts.length === 2 && parts.every((part) => typeof part === "string")) {
        if (kind === "ohlcv" && parts[1] !== undefined && /^\d+$/.test(parts[1])) {
          return [parts[0], unit(Number(parts[1]), "second")].filter(Boolean).join(" · ");
        }
        return parts.filter(Boolean).join(" · ");
      }
    } catch {
      // A single, Agent-supplied label is already displayable.
    }
    return raw;
  }
  function unit(input: number, unit: "minute" | "hour" | "day" | "second") {
    return new Intl.NumberFormat(locale, { style: "unit", unit }).format(input);
  }
  return {
    value, tableValue, series, unit,
    kind: (input: string) => label(kinds, input),
    field: (input: string) => label(fields, input),
    severity: (input: string) => label(severity, input),
    risk: (input: string) => label(risk, input),
    reason: (input: string) => label(reasons, input),
    delivery: (input: string) => label(delivery, input),
    scope: (input: string) => label(scope, input),
  };
}
