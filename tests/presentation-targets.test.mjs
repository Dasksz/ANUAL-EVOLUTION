import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  buildClosingTargets, buildClosingBranchTargets, closingAttainment, closingEntityCode,
  closingSupervisorBranch, kilogramsToTonnes,
} from '../src/js/presentation-targets.mjs';

const officialRows = (level, code) => [
  ['FAT','pepsico_all',1000], ['POS','pepsico_all',22], ['VOL','pepsico_all',4700],
  ['FAT','total_elma',800], ['POS','total_elma',19], ['VOL','tonelada_elma',3000],
  ['FAT','total_foods',200], ['POS','total_foods',11], ['VOL','tonelada_foods',1700],
].map(([metrica,categoria,valor]) => ({nivel:level,codigo_entidade:code,metrica,categoria,valor}));

test('resolves imported authoritative segment and unique general targets, in tonnes', () => {
  const groups = buildClosingTargets(officialRows('empresa','GV'), officialRows('vendedor','00284'));
  assert.deepEqual(groups.company,
    {Geral:{fat:1000,ton:4.7,pos:22},Salty:{fat:800,ton:3,pos:19},Foods:{fat:200,ton:1.7,pos:11}});
  assert.deepEqual(groups.sellerTargets.get(closingEntityCode(284)), groups.company);
  const branch = buildClosingBranchTargets({branch:officialRows('empresa','GV'),supervisors:officialRows('supervisor','021')});
  assert.deepEqual(branch.supervisors.get('21'),branch.branch);
  assert.equal(closingSupervisorBranch({dimension:'08 - SV Águia'}), '08');
  assert.equal(closingAttainment(4.7, 4.7),100);
  assert.equal(closingAttainment(0, 4.7),0);
  assert.equal(closingAttainment(10, 0),null);
  assert.equal(closingAttainment(10, null),null);
  assert.equal(closingAttainment(null, 10),null);
});

test('seller legacy fallback sums full revenue group only and never sums distinct-client goals', () => {
  const rows = ['707','708','752','1119_TODDY','1119_TODDYNHO','1119_QUAKER_KEROCOCO']
    .map((categoria,index)=>({codusur:"1001",metrica:"FAT",categoria,valor_ajuste:index*10}));
  const meta = buildClosingTargets([],rows).sellerTargets.get("1001");
  assert.deepEqual(meta,
    {Geral:{fat:150,ton:null,pos:null},Salty:{fat:30,ton:null,pos:null},Foods:{fat:120,ton:null,pos:null}});
  rows.pop();
  assert.equal(buildClosingTargets([],rows).sellerTargets.get("1001").Foods.fat,null);
});

test('slide cards and supplier segment use exact-scoped goals; stale filial responses cannot overwrite current filial', async () => {
  const s = readFileSync(new URL('../src/js/presentation.js', import.meta.url),'utf8');
  const slice = (from,to)=>s.slice(s.indexOf(from),s.indexOf(to,s.indexOf(from)));
  const local = slice('  function buildCard(', '  function renderEvolutionChart(')
    + slice('  function setupFilial(', '  function renderRede(')
    + slice('  function formatCurrency(', '  // --- AI LOGIC ---');
  const ids = ['presentation-geral-cards-top','presentation-geral-cards-middle','presentation-filial-cards',
    'presentation-filial-select','presentation-supervisor-tbody','presentation-cat-salty','presentation-cat-foods'];
  const els = Object.fromEntries(ids.map(id=>[id,{innerHTML:'',listeners:{},addEventListener(k,fn){this.listeners[k]=fn;}}]));
  const requests=[];
  const ctx = {
    document:{getElementById:id=>els[id]},
    window:{currentPresentationData:{meta:{curr:{ano:2026,mes:11}}}},
    supabase:{rpc(name,args){return new Promise(resolve=>requests.push({name,args,resolve}));}},
    console, closingAttainment, closingEntityCode, kilogramsToTonnes, closingSupervisorBranch, buildClosingBranchTargets,
    closingTargets: buildClosingTargets(officialRows('empresa','GV'),[]),
    currentGeralFilter:'Geral', currentFilialFilter:'Geral', currentFilialSelected:null, globalFilialData:[], globalGeralData:[],
  };
  vm.runInNewContext(local,ctx);
  const row = (dimension,group_name,fat_atual,ton_atual,pos_atual,extra={})=>({dimension,group_name,fat_atual,ton_atual,pos_atual,...extra});
  const groups = [row("Global","Geral",800,2350,22),row("Global","Salty",400,1500,19),row("Global","Foods",100,850,11)];
  ctx.renderGeral(groups);
  assert.match(els['presentation-geral-cards-top'].innerHTML,/2,35 t/);
  assert.match(els['presentation-geral-cards-top'].innerHTML,/4,7 t/);
  assert.match(els['presentation-geral-cards-top'].innerHTML,/80% atingido/);
  ctx.currentGeralFilter='Foods';ctx.renderGeral(groups);
  assert.match(els['presentation-geral-cards-top'].innerHTML,/200,00/);
  assert.match(els['presentation-geral-cards-top'].innerHTML,/1,7 t/);

  ctx.setupFilial([row("05","Geral",555,1000,10),row("08","Geral",666,1500,16),row("08","Foods",100,850,8)],
    [row("05 - SV Antigo","Geral",555,1000,10,{codsupervisor:'21'}),
     row("08 - SV Atual","Geral",666,1500,16,{codsupervisor:'12'}),row("08 - SV Atual","Foods",100,850,8,{codsupervisor:'12'})]);
  assert.equal(requests[0].args.p_filial,'05');
  ctx.currentFilialFilter='Foods';
  const select = els['presentation-filial-select'];
  select.listeners.change({target:{value:'08'}});
  assert.equal(requests[1].args.p_filial,'08');
  const filialCards = els['presentation-filial-cards'];
  const table = els['presentation-supervisor-tbody'];
  assert.match(filialCards.innerHTML,/100,00/);
  assert.match(filialCards.innerHTML,/Carregando meta/);
  requests[1].resolve({data:{branch:officialRows('empresa','GV'),supervisors:officialRows('supervisor','12')}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(filialCards.innerHTML,/50% atingido/);
  assert.match(table.innerHTML,/SV Atual/);
  assert.match(table.innerHTML,/1,7 t/);
  requests[0].resolve({data:{branch:[],supervisors:[]}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(filialCards.innerHTML,/50% atingido/);
  assert.doesNotMatch(table.innerHTML,/SV Antigo/);
});
