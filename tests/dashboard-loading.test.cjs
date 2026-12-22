const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/js/app.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const fetchCode = section('async function fetchDashboardData(', '    async function loadMainDashboardData(');
const keyCode = section('    function generateCacheKey(', '    let checkProfileLock');
const log = { log() {}, warn() {}, error() {} };

async function run() {
  const calls = [], saved = [];
  const consolidated = { kpi_clients_base: 2739, monthly_data_current: [
    { month_index: 8, faturamento: 13397.58, mix_pdv: 17.8158047646717 }
  ] };
  let response = { data: consolidated, error: null };
  const ctx = vm.createContext({ AppLog: log, Date, Error,
    getFromCache: async () => null,
    saveToCache: async (...args) => saved.push(args),
    supabase: { rpc: async (...args) => { calls.push(args); return response; } },
    // Available options intentionally incomplete: they must never narrow Todas.
    availableFiltersState: { filiais: ['05'] },
  });
  vm.runInContext(keyCode + fetchCode, ctx);
  for (const filial of [[], null, ['05','08']]) {
    const result = await ctx.fetchDashboardData({ p_filial: filial }, false, true);
    assert.equal(result.data, consolidated);
    assert.deepEqual(calls.at(-1), ['get_main_dashboard_data', { p_filial: filial }]);
  }
  assert.equal(calls.length, 3);
  assert.equal(saved.length, 3);
  response = { data: { partial: true }, error: { message: 'timeout' } };
  const failure = await ctx.fetchDashboardData({ p_filial: [] }, false, true);
  assert.equal(failure.data, null);
  assert.equal(saved.length, 3, 'failed response must not be cached');
  assert.match(ctx.generateCacheKey('dashboard_data', {}), /^dashboard_data_v6_/);
  assert.match(ctx.generateCacheKey('dashboard_filters', {}), /^dashboard_filters_v4_/);
  assert.equal(ctx.generateCacheKey('dashboard_data', {p_filial:['08','05']}), ctx.generateCacheKey('dashboard_data', {p_filial:['05','08']}));

  const pending = [], rendered = [];
  const race = vm.createContext({ AppLog: log, Date, Promise,
    mainDashboardRequest: 0, lastDashboardData: null,
    cityPopulationTable: null, createCityPopulationTable: () => ({setFilters() {}}),
    document: {getElementById: () => null},
    checkDataVersion: async () => {},
    getCurrentFilters: () => ({p_filial:[]}), generateCacheKey: () => 'test',
    getFromCache: async () => null,
    fetchDashboardData: () => new Promise(resolve => pending.push(resolve)),
    fetchMainDashboardGoals: async () => undefined, fetchLastSalesDate: async () => {}, loadFrequencyTable: async () => {}, prefetchViews: () => {},
    renderDashboard: value => rendered.push(value),
    window: {showDashboardLoading() {}, hideDashboardLoading() {}, showToast() {}},
  });
  vm.runInContext(section('    async function loadMainDashboardData(', '    // Prefetch Background Logic'), race);
  const first = race.loadMainDashboardData(true);
  await new Promise(setImmediate);
  const second = race.loadMainDashboardData(true);
  await new Promise(setImmediate);
  pending[1]({data:{version:'new'}}); await second;
  pending[0]({data:{version:'old'}}); await first;
  assert.equal(rendered.length, 2); assert.ok(rendered.every(r=>r.version === 'new'));
  let resolveGoals, hidden=0;
  rendered.length=0;
  race.fetchDashboardData=async()=>({data:{version:'fast-sales'}});
  race.fetchMainDashboardGoals=()=>new Promise(resolve=>{resolveGoals=resolve});
  race.window.hideDashboardLoading=()=>{hidden++};
  race.loadFrequencyTable=()=>new Promise(()=>{});
  const progressive=race.loadMainDashboardData(true);
  await new Promise(setImmediate);
  assert.equal(rendered[0].version,'fast-sales');
  assert.equal(rendered[0].dashboard_goals.loading,true);
  assert.ok(hidden>0,'slow goals must not keep the sales dashboard blocked');
  resolveGoals({chart_data:[]});await progressive;
  assert.equal(rendered.length,2,'slow complementary charts must not block completion');
  const timers=[];
  race.setTimeout=fn=>timers.push(fn);
  race.fetchMainDashboardGoals=async(filters,full)=>({chart_data:[{origem:full?'estimativa':'sem_meta'}]});
  await race.loadMainDashboardData(true);
  assert.equal(timers.length,1);
  assert.equal(rendered.at(-1).dashboard_goals.chart_data[0].origem,'sem_meta');
  await timers[0]();
  assert.equal(rendered.at(-1).dashboard_goals.chart_data[0].origem,'estimativa');
  await race.loadMainDashboardData(true);
  const abandoned=timers.at(-1);await race.loadMainDashboardData(true);
  const count=rendered.length;await abandoned();assert.equal(rendered.length,count,'old estimates cannot replace new filter');
  console.log('PASS: consolidated RPC, complete cache, cache revisions, stale-response protection');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
