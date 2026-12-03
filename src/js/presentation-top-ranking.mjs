const numberOrZero = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const normalizeCode = (value) => String(value ?? "").trim().replace(/^0+(?=\d)/, "");

export function rankClosingVendors(rows, tab, supervisor, mode, sellerTargets) {
  const [metric, segment] = tab.split("_");
  const key = `${metric}_atual${segment === "geral" ? "" : "_" + segment}`;
  const targetSegment = { geral: "Geral", salty: "Salty", foods: "Foods" }[segment];
  const revenueTab = metric === "fat";
  return rows
    .filter((row) => supervisor === "ALL" || row.supervisor_nome === supervisor)
    .map((row) => {
      const target = revenueTab
        ? Number(sellerTargets?.get(normalizeCode(row.codusur))?.[targetSegment]?.fat)
        : NaN;
      const actual = numberOrZero(row[key]);
      const ratio = target > 0 && Number.isFinite(target) ? (actual / target) * 100 : NaN;
      const pct = Number.isFinite(ratio) ? ratio : null;
      return { row, key, actual, pct };
    })
    .filter((item) => !revenueTab || mode !== "target" || item.pct !== null)
    .sort((a, b) => {
      if (revenueTab && mode === "target" && a.pct !== b.pct) return b.pct - a.pct;
      return b.actual - a.actual
        || String(a.row.vendedor ?? "").localeCompare(String(b.row.vendedor ?? ""), "pt-BR")
        || normalizeCode(a.row.codusur).localeCompare(normalizeCode(b.row.codusur));
    })
    .slice(0, 10);
}
