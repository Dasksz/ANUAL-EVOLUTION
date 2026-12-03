import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { rankClosingVendors } from "../src/js/presentation-top-ranking.mjs";

const a = { codusur: "001", vendedor: "Ana", supervisor_nome: "A", fat_atual: 170, fat_atual_salty: 90, fat_atual_foods: 80, ton_atual_salty: 30 };
const b = { codusur: 2, vendedor: "Bia", supervisor_nome: "A", fat_atual: 110, fat_atual_salty: 10, fat_atual_foods: 100, ton_atual_salty: 20 };
const c = { codusur: "3", vendedor: "Caio", supervisor_nome: "B", fat_atual: 240 };
const targets = new Map([
  ["1", { Geral: { fat: 200 }, Salty: { fat: 60 }, Foods: { fat: 140 } }],
  ["2", { Geral: { fat: 100 }, Salty: { fat: 0 }, Foods: { fat: 100 } }],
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

test("a ordenação acontece antes do corte das dez posições e não afeta tonelada", () => {
  const leaders = Array.from({ length: 12 }, (_, idx) => ({ codusur: 40 + idx, fat_atual: 500 - idx }));
  assert.deepEqual(rank("fat_geral", "ALL", "target", [...leaders, a, b]).map(x => x.row), [b, a]);
  assert.equal(rank("fat_geral", "ALL", "actual", [...leaders, a, b]).length, 10);
  assert.deepEqual(rank("ton_salty", "A", "target").map(x => x.row), [a, b]);
});

test("o slide 5 oferece o seletor e coloca o percentual imediatamente após Fat. Atual", () => {
  const html = readFileSync(new URL("../presentation.html", import.meta.url), "utf8");
  assert.match(html, /id="top-vendedores-order"[\s\S]*?<option value="actual">Faturamento atual<\/option>[\s\S]*?<option value="target">% de atingimento da meta<\/option>/);
  assert.match(html, /id="th-atual"[^>]*>Fat\. Atual<\/th>\s*<th id="top-vendedores-th-meta"[^>]*>% Meta<\/th>/);
});
