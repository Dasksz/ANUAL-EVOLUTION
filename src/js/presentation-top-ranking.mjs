import { closingAttainment, kilogramsToTonnes } from "./presentation-targets.mjs?v=20261203";

const numberOrZero = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const normalizeCode = (value) => String(value ?? "").trim().replace(/^0+(?=\d)/, "");

export function rankClosingVendors(rows, tab, supervisor, mode, sellerTargets) {
  const [metric, segment] = tab.split("_");
  const key = `${metric}_atual${segment === "geral" ? "" : "_" + segment}`;
  const targetSegment = { geral: "Geral", salty: "Salty", foods: "Foods" }[segment];
  return rows
    .filter((row) => supervisor === "ALL" || row.supervisor_nome === supervisor)
    .map((row) => {
      const target = sellerTargets?.get(normalizeCode(row.codusur))?.[targetSegment]?.[metric];
      const actual = numberOrZero(row[key]);
      // The closing RPC returns raw kilograms; sellerTargets stores tonnes.
      const comparableActual = metric === "ton" ? kilogramsToTonnes(actual) : actual;
      const ratio = closingAttainment(comparableActual, target);
      const pct = Number.isFinite(ratio) ? ratio : null;
      return { row, key, actual, pct };
    })
    .filter((item) => mode !== "target" || item.pct !== null)
    .sort((a, b) => {
      if (mode === "target" && a.pct !== b.pct) return b.pct - a.pct;
      return b.actual - a.actual
        || String(a.row.vendedor ?? "").localeCompare(String(b.row.vendedor ?? ""), "pt-BR")
        || normalizeCode(a.row.codusur).localeCompare(normalizeCode(b.row.codusur));
    })
    .slice(0, 10);
}
