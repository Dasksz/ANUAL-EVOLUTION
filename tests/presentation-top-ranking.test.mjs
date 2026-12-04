import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildClosingTargets, kilogramsToTonnes } from "../src/js/presentation-targets.mjs";
import { rankClosingVendors } from "../src/js/presentation-top-ranking.mjs";

const a = { codusur: "001", vendedor: "Ana", supervisor_nome: "A", fat_atual: 170, fat_atual_salty: 90, fat_atual_foods: 80, ton_atual_salty: 30000, ton_atual_foods: 2000, pos_atual_salty: 90, pos_atual_foods: 20 };
const b = { codusur: 2, vendedor: "Bia", supervisor_nome: "A", fat_atual: 110, fat_atual_salty: 10, fat_atual_foods: 100, ton_atual_salty: 20000, ton_atual_foods: 8000, pos_atual_salty: 80, pos_atual_foods: 10 };
const c = { codusur: "3", vendedor: "Caio", supervisor_nome: "B", fat_atual: 240, ton_atual_salty: 35000, pos_atual_salty: 120 };
const goalRows = (code, [fat, vol, pos]) => [
  ["FAT", "pepsico_all", fat[0]], ["FAT", "total_elma", fat[1]], ["FAT", "total_foods", fat[2]],
  ["VOL", "tonelada_elma", vol[0]], ["VOL", "tonelada_foods", vol[1]],
  ["POS", "total_elma", pos[0]], ["POS", "total_foods", pos[1]],
].map(([metrica, categoria, valor]) => ({ codigo_entidade: code, metrica, categoria, valor }));
const { sellerTargets: targets } = buildClosingTargets([], [
  ...goalRows("001", [[200, 60, 140], [40000, 1000], [100, 40]]),
  ...goalRows("2", [[100, 0, 100], [10000, 8000], [50, 0]]),
]);
const rows = [a, b, c];
const rank = (tab, sup, mode, source = rows) => rankClosingVendors(source, tab, sup, mode, targets);

test("Faturamento Geral alterna entre valor e atingimento sem reordenar a fonte", () => {
  assert.deepEqual(rank("fat_geral", "ALL", "actual").map(x => x.row), [c, a, b]);
  assert.deepEqual(rank("fat_geral", "ALL", "target").map(x => x.row), [b, a]);
  assert.deepEqual(rank("fat_geral", "ALL", "actual").map(x => x.pct === null ? null : Math.round(x.pct)), [null, 85, 110]);
  assert.deepEqual(rows, [a, b, c]);
});

test("metas respeitam Salty, Foods e supervisor e um filtro não empresta meta de outro", () => {
  assert.deepEqual(rank("fat_salty", "A", "target").map(x => x.pct), [150]);
  assert.deepEqual(rank("fat_foods", "A", "target").map(x => x.row), [b, a]);
  assert.deepEqual(rank("fat_geral", "B", "target"), []);
  assert.equal(rank("fat_salty", "A", "actual")[1].pct, null);
});

test("a ordenação acontece antes do corte das dez posições", () => {
  const leaders = Array.from({ length: 12 }, (_, idx) => ({ codusur: 40 + idx, fat_atual: 500 - idx }));
  assert.deepEqual(rank("fat_geral", "ALL", "target", [...leaders, a, b]).map(x => x.row), [b, a]);
  assert.equal(rank("fat_geral", "ALL", "actual", [...leaders, a, b]).length, 10);
});

test("o slide 5 oferece o seletor e coloca o percentual imediatamente após Fat. Atual", () => {
  const html = readFileSync(new URL("../presentation.html", import.meta.url), "utf8");
  assert.match(html, /id="top-vendedores-order"[\s\S]*?<option value="actual">Realizado<\/option>[\s\S]*?<option value="target">% de atingimento da meta<\/option>/);
  assert.match(html, /id="th-atual"[^>]*>Fat\. Atual<\/th>\s*<th id="top-vendedores-th-meta"[^>]*>% Meta<\/th>/);
});

test("peso compara kg com kg equivalentes à meta em toneladas, e usa o segmento certo", () => {
  assert.deepEqual(rank("ton_salty", "ALL", "actual").map(x => x.row), [c, a, b]);
  assert.deepEqual(rank("ton_salty", "ALL", "target").map(x => [x.row, x.pct]), [[b, 200], [a, 75]]);
  assert.deepEqual(rank("ton_foods", "A", "target").map(x => [x.row, x.pct]), [[a, 200], [b, 100]]);
});

test("positivação respeita as metas de PDVs do segmento e exclui meta zero no modo por meta", () => {
  assert.deepEqual(rank("pos_salty", "ALL", "actual").map(x => x.row), [c, a, b]);
  assert.deepEqual(rank("pos_salty", "A", "target").map(x => [x.row, x.pct]), [[b, 160], [a, 90]]);
  assert.deepEqual(rank("pos_foods", "A", "target").map(x => [x.row, x.pct]), [[a, 50]]);
  assert.equal(rank("pos_foods", "A", "actual")[1].pct, null);
});

test("no slide 5, o seletor reordena o peso e a positivação e persiste ao trocar de aba", () => {
  const source = readFileSync(new URL("../src/js/presentation.js", import.meta.url), "utf8");
  const setup = source.slice(source.indexOf("  function setupVendedores("), source.indexOf("  function formatCurrency("));
  const tonFormat = source.slice(source.indexOf("  const tonnesFormat"), source.indexOf("  function formatNumber("));
  const base = () => ({innerHTML: "", classList: {add() {}, remove() {}}, replaceChildren() {}});
  const sup = {...base(), value: "ALL"};
  const order = {...base(), value: "actual"};
  const body = base();
  const tabs = ["fat_geral", "ton_salty", "pos_salty", "pos_foods"].map((tab, i) => {
    const attributes = {"aria-pressed": String(i === 0), "data-tab": tab};
    return {...base(), getAttribute: k => attributes[k], setAttribute: (k,v) => { attributes[k] = v; }};
  });
  const nodes = {
    "top-vendedores-supervisor-filter": sup,
    "top-vendedores-order": order,
    "presentation-vendedores-tbody": body,
    "th-atual": base(), "th-ant": base(), "th-trim": base(),
  };
  const document = {querySelectorAll: () => tabs, getElementById: id => nodes[id]};
  runInNewContext(tonFormat + setup + "setupVendedores(rows, targets);", {
    document, rankClosingVendors, isVendorRankingEligible: () => true, rows, targets,
    Image: class {}, Option: class {}, formatNumber: String, formatCurrency: String,
    renderVarBadge: () => "", kilogramsToTonnes,
  });
  const vendors = () => [...body.innerHTML.matchAll(/title="(Ana|Bia|Caio)"/g)].map(match => match[1]);
  tabs[1].onclick();
  assert.deepEqual(vendors(), ["Caio", "Ana", "Bia"]);
  assert.match(body.innerHTML, />30<\/td>[\s\S]*?75,0%/);
  order.value = "target";
  order.onchange();
  assert.deepEqual(vendors(), ["Bia", "Ana"]);
  tabs[2].onclick();
  assert.deepEqual(vendors(), ["Bia", "Ana"]);
  assert.match(body.innerHTML, /160,0%/);
  tabs[3].onclick();
  assert.deepEqual(vendors(), ["Ana"]);
  order.value = "actual";
  order.onchange();
  assert.deepEqual(vendors(), ["Ana", "Bia", "Caio"]);
});
