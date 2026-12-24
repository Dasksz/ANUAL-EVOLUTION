const test = require("node:test");
const assert = require("node:assert/strict");
const { processMetasEstrelas } = require("../src/js/worker.js");
const row = (filial, cod, weight, calibrated, salty = 1.23, foods = 0.45) => ({
  FILIAL: filial, Cod: cod, "Meta Pos Salty": weight,
  "Calibração Pos": calibrated, "Calibração Salty": salty, "Calibração Foods": foods,
});
const total = (filial, pos) => ({ FILIAL: "Total " + filial, "Calibração Pos": pos });
const parse = rows => processMetasEstrelas(rows, 12, 2026);
const sum = rows => rows.reduce((s, r) => s + r.calibracao_pos, 0);

test("ROUNDUP reconciles each branch independently, preserves other measures, and tie-breaks by RCA", () => {
  const data = [
    row(5, 99, 1, 2), row(5, 10, 1, 2), row(5, 12, 1, 2),
    row(5, 100, 0, 0), total(5, 4),
    row("08", 99, 2, 3), row("08", 20, 3, 4), total("08", 6),
  ];
  const result = parse(data);
  assert.equal(sum(result.filter(r => r.filial === 5)), 4);
  assert.equal(sum(result.filter(r => r.filial === 8)), 6);
  assert.deepEqual(result.map(r => r.calibracao_pos), [1, 2, 1, 0, 2, 4]);
  assert.ok(result.every(r => r.calibracao_salty === 1.23 && r.calibracao_foods === 0.45 && r.mes === 12 && r.ano === 2026));
});
test("already balanced deliberate allocations are not rewritten", () => {
  assert.deepEqual(parse([row(5, 1, 50, 2), row(5, 2, 1, 5), total(5, 7)]).map(r => r.calibracao_pos), [2, 5]);
});
test("target zero is preserved when rounding mismatches", () => {
  assert.equal(sum(parse([row(5, 1, 0, 1), total(5, 0)])), 0);
});
test("under-allocation reconciles from unrounded weights too", () => {
  assert.deepEqual(parse([row(5, 1, 1, 0), row(5, 2, 2, 1), total(5, 6)]).map(r => r.calibracao_pos), [2, 4]);
});
test("localized headers and integer thousands separators are handled", () => {
  const rows = [
    {" FILIAL ": "Filial 05", " Cód ": "001", "Meta Pos Salty ": "100,00", "Calibracao Pos ": "1.142", "Calibração Salty": "1,5", "Calibração Foods": "2,5"},
    {" FILIAL ": "Total 05", "Calibração Pos": "1.141"},
  ];
  const [result] = parse(rows);
  assert.equal(result.calibracao_pos, 1141);
  assert.equal(result.calibracao_salty, 1.5);
  assert.equal(result.calibracao_foods, 2.5);
});
test("missing, duplicate, invalid totals and ambiguous allocations fail before payload generation", () => {
  for (const rows of [
    [row(5, 1, 1, 1)],
    [row(5, 1, 1, 1), total(5, 1), total(5, 1)],
    [row(5, 1, 1, 1), total(5, null)],
    [row(5, 1, 1, 1), total(5, 1.5)],
    [row(5, 1, undefined, 2), total(5, 1)],
    [row(5, 1, 0, 0), total(5, 1)],
    [row(5, 1, 1, 1), row(5, 1, 2, 2), total(5, 3)],
    [row(5, 1, 1, 1), total(5, 1), total(8, 1)],
    [],
  ]) assert.throws(() => parse(rows), /Metas Estrelas/);
});
