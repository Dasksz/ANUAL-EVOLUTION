const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/js/app.js'),'utf8');
function section(start,end) {
    const a=source.indexOf(start), b=source.indexOf(end,a);
    assert.ok(a>=0 && b>a);
    return source.slice(a,b);
}
testNavigation().catch(e=>{console.error(e);process.exitCode=1;});
async function testNavigation() {
    const nodes = new Map();
    function node(id) {
        const classes=new Set(['hidden']);
        const el={id, style:{}, classList:{contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c)},appendChild(child){nodes.set(child.id,child);child.parentElement=el;},remove(){nodes.delete(el.id);el.parentElement=null;}};
        nodes.set(id,el); return el;
    }
    const mappings={dashboard:'main-dashboard-view', city:'city-view', boxes:'boxes-view', branch:'branch-view',comparison:'comparison-view',innovations:'innovations-month-view',estrelas:'estrelas-view',agenda:'agenda-view','loja-perfeita':'loja-perfeita-view',jbp:'jbp-view'};
    const views={mainDashboardView:node(mappings.dashboard),cityView:node(mappings.city),boxesView:node(mappings.boxes),branchView:node(mappings.branch),comparisonView:node(mappings.comparison),innovationsMonthView:node(mappings.innovations),estrelasView:node(mappings.estrelas),agendaView:node(mappings.agenda),lojaPerfeitaView:node(mappings['loja-perfeita']),jbpView:node(mappings.jbp)};
    const window={location:{hash:''},userRole:'adm'};
    const context={window,document:{getElementById:id=>nodes.get(id),createElement:()=>{const e=node('');nodes.delete('');e.classList.remove('hidden');return e;}},getComputedStyle:()=>({position:'relative'}),currentActiveView:'dashboard',viewHistory:[],history:{pushState(){}},AppLog:{warn(){}},setActiveNavLink(){},resetViews(){Object.values(views).forEach(v=>v.classList.add('hidden'));},isMainDashboardInitialized:false,...views};
    for(const nav of ['navDashboardBtn','navCityAnalysisBtn','navBoxesBtn','navComparativoBtn','navInnovationsBtn','navEstrelasBtn','navAgendaBtn','navLojaPerfeitaBtn','navBranchBtn','navJbpBtn'])context[nav]={};
    for(const [fn,id] of Object.entries({initDashboard:mappings.dashboard,loadCityView:mappings.city,loadBoxesView:mappings.boxes,loadBranchView:mappings.branch,loadComparisonView:mappings.comparison,renderInnovationsMonthView:mappings.innovations,renderEstrelasView:mappings.estrelas,renderAgendaView:mappings.agenda,renderLojaPerfeitaView:mappings['loja-perfeita'],loadJbpView:mappings.jbp}))context[fn]=()=>window.showDashboardLoading(id);
    const ctx=vm.createContext(context);
    vm.runInContext(section('    // --- Loading Helpers ---','// Modal functions')+section('    async function renderView(','    navDashboardBtn.addEventListener'),ctx);
    const current=()=>nodes.get('dashboard-loading-overlay');
    assert.equal(current(),undefined);
    for(const [view,id] of Object.entries(mappings)) {
        await ctx.renderView(view);
        assert.equal(current().parentElement.id,id,view+' navigation opens curtain');
        assert.equal(current().classList.contains('hidden'),false);
        // A late response from another view must not dismiss this one.
        window.hideDashboardLoading(id==='main-dashboard-view'?'city-view':'main-dashboard-view');
        assert.equal(current().classList.contains('hidden'),false);
        window.hideDashboardLoading(id);
        assert.equal(current().classList.contains('hidden'),true);
        const original=current();
        for(let i=0;i<3;i++)window.showDashboardLoading(id); // filters, debounce, clear filters
        assert.equal(current(),original);
        assert.equal(current().classList.contains('hidden'),true,view+' filters never reopen curtain');
        await ctx.renderView(view);
        assert.equal(current().classList.contains('hidden'),true,'same panel click never reopens');
    }
    ctx.isMainDashboardInitialized=true;
    await ctx.renderView('dashboard');
    assert.equal(current().parentElement.id,'main-dashboard-view');
    assert.equal(current().classList.contains('hidden'),true,'cached dashboard begins its reveal without refetching');
    window.showDashboardLoading();
    assert.equal(current().classList.contains('hidden'),true,'dashboard filters after return stay unobstructed');
    console.log('PASS: initial opening and ten panel navigations; filter refresh and repeated navigation never reopen; late other-panel closes ignored.');
}
