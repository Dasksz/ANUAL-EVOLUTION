const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const src=readFileSync(join(__dirname,'../src/js/route-monitor.js'),'utf8');
const html=readFileSync(join(__dirname,'../index.html'),'utf8');
const start=src.indexOf('    const applyFilters = () => {');
const end=src.indexOf("    prev.addEventListener('click'",start);
assert.ok(start>=0&&end>start);
const events=src.slice(start,end);
test('route monitor has a non-submit clear button inside the filter form',()=>{
    const form=html.match(/<form id="route-monitor-filters"[^>]*>[\s\S]*?<\/form>/)[0];
    assert.match(form,/<button type="button" id="route-monitor-clear"/);
    assert.match(form,/Limpar filtros/);
});
for(const initialMonth of ['', '2026-11']) {
    test('clear route filters from '+(initialMonth||'open month'),()=>{
        const handlers={},keys=['filial','cidade','supervisor','vendedor','cliente'];
        const counts={render:0,load:0,fetch:0,abort:0,cancel:0};
        const context={
            filters:Object.fromEntries(keys.map(key=>[key,{value:'selected'}])),
            monthInput:{value:initialMonth},attendedOnly:{checked:true},
            page:3,metricTimer:99,metricSeq:0,
            form:{addEventListener:(key,fn)=>handlers[key]=fn},
            get:id=>{assert.equal(id,'route-monitor-clear');return {addEventListener:(key,fn)=>handlers[key]=fn}},
            render:()=>counts.render++,load:()=>counts.load++,
            fetchMonthly:options=>{assert.equal(options.updateOptions,true);counts.fetch++},
            clearTimeout:()=>counts.cancel++,setTimeout:fn=>{fn();return 100},
            metricAbort:{abort:()=>counts.abort++},monthBox:{setAttribute:()=>{}}
        };
        runInNewContext(events,context);
        handlers.click();
        assert.equal(context.monthInput.value,'');
        for(const key of keys) assert.equal(context.filters[key].value,'');
        assert.equal(context.attendedOnly.checked,false);
        assert.equal(context.page,0);
        assert.deepEqual(counts, initialMonth?
            {render:0,load:1,fetch:0,abort:0,cancel:0}:
            {render:1,load:0,fetch:1,abort:1,cancel:1});
    });
}
