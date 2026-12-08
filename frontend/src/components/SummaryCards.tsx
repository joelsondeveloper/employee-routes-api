import type {OptimizationSummary} from "../types/api";

/** One strip instead of five cards: the whole run reads in a single line, at any width. */
export function SummaryCards({summary, issueCount}: {summary: OptimizationSummary; issueCount: number}) {
  const items = [
    {label: "funcionários", value: summary.totalEmployees, tone: ""},
    {label: "carros", value: summary.totalGroups, tone: ""},
    {label: "rotas válidas", value: summary.acceptableGroups, tone: "success"},
    {label: "requer atenção", value: summary.rejectedGroups, tone: summary.rejectedGroups > 0 ? "warning" : ""},
    {label: issueCount === 1 ? "problema" : "problemas", value: issueCount, tone: issueCount > 0 ? "issue" : ""},
  ];
  return <dl className="summary-strip" aria-label="Resumo da otimização">{items.map(({label, value, tone}) =>
    <div className={`summary-item ${tone}`} key={label}><dt className="summary-label">{label}</dt><dd className="summary-value">{value}</dd></div>)}
  </dl>;
}
