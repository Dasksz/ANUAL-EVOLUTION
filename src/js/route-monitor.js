import supabase from './supabase.js?v=5';

const panel = document.getElementById('planning-route-monitor');
if (panel) {
    const get = id => document.getElementById(id);
    const form = get('route-monitor-filters');
    const fields = form.querySelector('fieldset');
    const monthInput = get('route-monitor-mes');
    const historyDayHeading = get('route-monitor-history-day');
    const historyNote = get('route-monitor-history-coverage');
    let historical = false;
    let closedPeriods = [];
    const note = get('route-monitor-filter-status');
    const setLoadTime = stamp => {
        const el = get('route-monitor-load-value');
        if (!el) return;
        const date = stamp ? new Date(stamp) : null;
        if (!date || !Number.isFinite(date.getTime())) {
            el.removeAttribute('datetime');
            el.textContent = 'Não disponível';
            return;
        }
        const formatter = new Intl.DateTimeFormat('pt-BR', {
            timeZone:'America/Bahia', day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
        });
        el.dateTime = date.toISOString();
        el.textContent = formatter.format(date).replace(', ', ' às ');
    };
    const body = get('route-monitor-blacklist-rows');
    const pager = get('route-monitor-pager');
    const prev = get('route-monitor-prev');
    const next = get('route-monitor-next');
    const count = get('route-monitor-count');
    const refresh = get('route-monitor-refresh');
    const attendedOnly = get('route-monitor-attended-only');
    const routeButton = document.querySelector('#planning-subnav button[aria-controls="planning-route-monitor"]');
    const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
    const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const formatDate = iso => iso.split('-').reverse().join('/');
    const formatMonth = month => {
        const [year,num]=month.split('-').map(Number);
        return new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,num-1,1)));
    };
    const syncMonthOptions = periods => {
        if (!monthInput) return;
        const selected = monthInput.value;
        closedPeriods = (periods ?? []).filter(p=>/^\d{4}-(0[1-9]|1[0-2])$/.test(p));
        monthInput.replaceChildren(new Option('Mês aberto (hoje)',''), ...closedPeriods.map(m=>new Option(formatMonth(m),m)));
        monthInput.value = closedPeriods.includes(selected) ? selected : '';
    };
    let rows = [], monitor = null, listReady = false, page = 0, seq = 0, controller;
    const size = 40, filters = form.elements;
    const empty = message => {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = historical ? 6 : 5;
        td.className = 'px-4 py-5 text-slate-300';
        td.textContent = message;
        tr.append(td);
        body.replaceChildren(tr);
        pager.hidden = true;
    };
    const fill = (key, pairs) => {
        const select = filters.namedItem(key), value = select.value;
        const options = [...new Map(pairs)].sort((a,b) => collator.compare(a[1],b[1]));
        select.replaceChildren(select.options[0], ...options.map(([v,label]) => new Option(label,v)));
        select.value = options.some(([v]) => v === value) ? value : '';
    };
    const render = () => {
        const {filial,cidade,supervisor,vendedor,cliente} = filters;
        const term = fold(cliente.value);
        const inScope = r => (!filial.value || r.branches.includes(filial.value)) &&
            (!cidade.value || fold(r.city) === cidade.value) && (!supervisor.value || r.supervisorCode === supervisor.value) &&
            (!vendedor.value || r.sellerCode === vendedor.value) && (!term || fold(r.code + ' ' + (r.name ?? '')).includes(term));
        renderKpis(inScope);
        if (!listReady) return empty(historical ? 'Sem Lista negra arquivada para este mês.' : 'Aguardando a Lista negra do Farol.');
        const matches = rows.filter(r => inScope(r) && (!attendedOnly?.checked || r.attended));
        if (!matches.length) return empty('Nenhum cliente encontrado com esses filtros.');
        page = Math.min(page, Math.floor((matches.length - 1) / size));
        const start = page * size;
        const fragment = document.createDocumentFragment();
        for (const r of matches.slice(start, start + size)) {
            const tr = document.createElement('tr');
            tr.className = 'border-b border-slate-800';
            const fields = [r.code,r.name,r.city,r.seller,r.attended ? 'Atendido' : 'Pendente'];
            if (historical) fields.unshift(r.day ? formatDate(r.day) : '');
            for (const value of fields) {
                const td = document.createElement('td');
                td.className = 'px-4 py-3';
                td.textContent = value || '—';
                tr.append(td);
            }
            const label = { 'off-route':'Fora de Rota', unregistered:'Sem rota cadastrada' }[r.route];
            if (label) {
                const badge = document.createElement('span');
                badge.className = 'ml-2 inline-block rounded border border-red-400/40 px-2 py-1 text-xs text-red-200';
                badge.textContent = label;
                tr.lastElementChild.append(' ', badge);
            }
            fragment.append(tr);
        }
        body.replaceChildren(fragment);
        pager.hidden = false;
        count.textContent = (start+1) + '–' + Math.min(start+size,matches.length) + ' de ' + matches.length.toLocaleString('pt-BR') + (historical ? ' visitas planejadas' : ' clientes');
        prev.disabled = !page;
        next.disabled = start+size >= matches.length;
    };
    const saleLabel = n => n.toLocaleString('pt-BR') + (n===1 ? ' venda' : ' vendas');
    const noRouteLabel = n => n.toLocaleString('pt-BR') + (n===1 ? ' sem rota cadastrada' : ' sem rota cadastrada');
    const renderUnregistered = entries => {
        const detail = get('route-kpi-unregistered');
        detail.replaceChildren();
        detail.hidden = !entries.length;
        if (!entries.length) return;
        const header = el('div','flex flex-wrap items-center justify-between gap-2');
        header.append(el('h3','text-sm font-semibold text-amber-200','Vendas sem rota cadastrada'),
            el('span','rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-semibold text-amber-200',saleLabel(entries.length)));
        const list = el('ul','mt-3 max-h-64 divide-y divide-slate-700/60 overflow-y-auto');
        list.setAttribute('aria-label','Clientes com vendas sem rota cadastrada');
        const sorted = [...entries].sort((a,b) => collator.compare(a.seller,b.seller) ||
            collator.compare(a.name,b.name) || collator.compare(a.day??'',b.day??''));
        for (const r of sorted) {
            const item = el('li','grid min-w-0 gap-2 py-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:items-center');
            const client = el('div','min-w-0');
            client.append(el('p','break-words text-sm font-semibold text-slate-100',[r.code,r.name].filter(Boolean).join(' · ')),
                el('p','text-xs text-slate-400',[r.city,r.branches?.length ? 'Filial '+r.branches.join(' / ') : '',historical&&r.day ? formatDate(r.day) : ''].filter(Boolean).join(' · ')));
            const owner = el('div','min-w-0 sm:text-right');
            owner.append(el('p','break-words text-sm font-medium text-slate-200',r.seller||'Vendedor não identificado'),
                el('p','text-xs text-slate-400',r.supervisor ? 'SV '+r.supervisor : 'Supervisor não identificado'));
            item.append(client,owner);
            list.append(item);
        }
        detail.append(header,list);
    };
    const renderKpis = (inScope = () => true, loading = false) => {
        const source = monitor?.rows ?? [];
        const filtered = source.filter(inScope).filter(r => r.route==='off-route' || r.route==='unregistered');
        const noRoute = filtered.filter(r => r.route==='unregistered');
        if (historyNote) {
            const n = monitor?.unknownOrders ?? 0;
            historyNote.textContent = historical && monitor?.ready && n
              ? n.toLocaleString('pt-BR') + ' pedido(s) sem rota histórica verificável ficaram de fora da apuração.'
              : '';
            historyNote.hidden = !historyNote.textContent;
        }
        renderUnregistered(!loading && monitor?.ready && monitor.hasSales ? noRoute : []);
        for (const key of ['supervisor','seller']) {
            const name = get('route-kpi-' + key), value = get('route-kpi-' + key + '-value');
            value.textContent = '';
            if (loading || !monitor?.ready || !monitor.hasSales) {
                name.textContent = loading ? 'Carregando…' : !monitor?.ready ? 'Aguardando dados de rota' : historical ? 'Sem dados suficientes no mês' : 'Aguardando vendas do dia no Farol';
                continue;
            }
            const groups = new Map();
            for (const r of filtered) {
                const id = r[key + 'Code'];
                const item = groups.get(id) ?? { name:r[key], n:0, unregistered:0 };
                item.n++;
                if(r.route==='unregistered') item.unregistered++;
                groups.set(id,item);
            }
            const max = Math.max(0, ...[...groups.values()].map(x=>x.n));
            const leaders = [...groups.values()].filter(x=>x.n===max).sort((a,b)=>collator.compare(a.name,b.name));
            name.textContent = leaders.length ? leaders.map(x=>x.name).join(' · ') : 'Nenhuma venda fora de rota';
            if (max) {
                value.textContent = saleLabel(max);
                const affected = leaders.filter(x=>x.unregistered>0);
                if (affected.length) {
                    const label=leaders.length===1 ? 'Inclui '+noRouteLabel(affected[0].unregistered) :
                        affected.map(x=>x.name+': '+noRouteLabel(x.unregistered)).join(' · ');
                    value.append(el('span','mt-1 block text-xs font-normal text-amber-200',label));
                }
            }
        }
    };

    const monthBox = get('route-monthly-body');
    const monthInfo = get('route-monthly-info');
    let metricSeq=0, metricTimer, metricAbort;
    const number = n => Number(n).toLocaleString('pt-BR');
    const percent = (n,d) => d ? (100*n/d).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%' : '—';
    const el = (tag, cls, content) => {
        const n=document.createElement(tag);
        if(cls) n.className=cls;
        if(content!==undefined) n.textContent=content;
        return n;
    };
    const metricCard = title => {
        const card=el('article','route-index-box');
        card.append(el('h3','route-index-title',title));
        return card;
    };
    const addBar = (card,label,off,total) => {
        const row=el('div','route-index-row'), head=el('div','route-index-label');
        const fill=el('div','route-index-track'), meter=el('span','route-index-fill');
        head.append(el('span','',label),el('strong','',percent(off,total)));
        meter.style.width=(total ? 100*off/total : 0)+'%';
        fill.setAttribute('aria-hidden','true'); fill.append(meter);
        row.append(head,fill,el('p','route-index-detail',total ? number(off)+' de '+number(total)+' vendas' : 'Sem vendas na apuração'));
        card.append(row);
    };

    let sellersByCount = false;
    const sellerColumns=(name,data,byCount,max)=>{
        const card=metricCard((byCount ? 'Quantidade por vendedor · ' : 'Índice por vendedor · ')+name);
        if(!data.length){
            card.append(el('p','route-index-detail','Sem vendas com esses filtros.'));
            return card;
        }
        const chart=el('div','route-col-chart');
        const scale=el('div','route-col-scale');
        scale.setAttribute('aria-hidden','true');
        for(const fraction of [1,.75,.5,.25,0]) {
            const level=fraction*max;
            scale.append(el('span','',byCount ? number(level) : level+'%'));
        }
        const viewport=el('div','route-col-scroll');
        viewport.tabIndex=0;
        viewport.setAttribute('role','region');
        viewport.setAttribute('aria-label',(byCount ? 'Quantidade' : 'Índice')+' de vendas fora de rota da equipe de '+name);
        const plots=el('ol','route-col-plots');
        for(const {name:seller,off,total} of data){
            const item=el('li','route-col-item');
            const plot=el('div','route-col-plot');
            const stat=el('div','route-col-stat');
            stat.style.setProperty('--pct',(byCount ? 100*off/max : 100*off/total)+'%');
            const bar=el('span','route-col-bar');
            bar.setAttribute('aria-hidden','true');
            stat.append(bar,el('strong','route-col-pct',byCount ? number(off) : percent(off,total)));
            plot.append(stat);
            item.title=seller+': '+number(off)+' de '+number(total)+' vendas fora de rota';
            item.append(plot,el('span','route-col-name',seller));
            plots.append(item);
        }
        viewport.append(plots);
        chart.append(scale,viewport);
        card.append(chart);
        return card;
    };

    const sellerSection = (groups, teams) => {
        const section=el('section','grid gap-3');
        section.setAttribute('aria-labelledby','route-seller-mode-title');
        const toolbar=el('header','flex flex-wrap items-center justify-between gap-2');
        const title=el('h3','text-sm font-semibold text-slate-200','Vendas fora de rota por vendedor');
        title.id='route-seller-mode-title';
        const toggle=el('button','route-seller-mode','Por quantidade');
        toggle.type='button';
        toggle.setAttribute('aria-controls','route-seller-team-charts');
        const charts=el('div','grid gap-3');
        charts.id='route-seller-team-charts';
        const series=teams.map(([code,name])=>[name,groups
            .filter(g=>g.supervisor===code&&Number(g.total)>0)
            .map(g=>({name:g.seller_name,off:Number(g.fora),total:Number(g.total)}))]);
        const countMax=4*Math.max(1,Math.ceil(Math.max(0,...series.flatMap(([,sellers])=>sellers.map(({off})=>off)))/4));
        const draw=()=>{
            toggle.setAttribute('aria-pressed',String(sellersByCount));
            const compare=(a,b)=>(sellersByCount ? b.off-a.off : b.off/b.total-a.off/a.total)
                || collator.compare(a.name,b.name);
            charts.replaceChildren(...series.map(([name,sellers])=>
                sellerColumns(name,[...sellers].sort(compare),sellersByCount,sellersByCount ? countMax : 100)));
        };
        toggle.addEventListener('click',()=>{sellersByCount=!sellersByCount; draw()});
        toolbar.append(title,toggle);
        section.append(toolbar,charts);
        draw();
        return section;
    };

    const renderMonthly = data => {
        const groups=Array.isArray(data.groups)?data.groups:[];
        const counts=(rows)=>rows.reduce((a,g)=>({off:a.off+Number(g.fora),total:a.total+Number(g.total),unknown:a.unknown+Number(g.unknown)}),{off:0,total:0,unknown:0});
        const {unknown}=counts(groups);
        monthInfo.textContent=(data.lastDay ? formatMonth(data.month)+' · '+formatDate(data.firstDay)+' a '+formatDate(data.lastDay) : 'Não há carga classificável para o mês selecionado.')
          +(unknown ? ' · '+number(unknown)+(unknown===1 ? ' venda' : ' vendas')+' sem histórico suficiente, fora do cálculo.' : '');
        const teams=[['GOMES','Gomes'],['RÔMULO','Rômulo']];
        const supervisors=teams.map(([code,name])=>[name,counts(groups.filter(g=>g.supervisor===code))]);
        const totalGrid=el('div','route-index-grid'), gauges=el('div','route-index-grid');
        for(const [name,{off,total}] of supervisors) {
            const kpi=metricCard(name+' · Fora de rota no mês');
            kpi.append(el('strong','route-index-value',total ? number(off) : '—'), el('p','route-index-detail',total ? 'Vendas fora de rota' : 'Sem vendas na apuração'));
            totalGrid.append(kpi);
            const gauge=metricCard('Índice do mês · '+name);
            addBar(gauge,'Fora de rota',off,total);
            gauges.append(gauge);
        }
        const byMonth=metricCard('Índice por mês');
        const trend=(data.trend??[]).filter(x=>Number(x.total)>0);
        if(!trend.length) byMonth.append(el('p','route-index-detail','Sem meses com dados para esses filtros.'));
        if(trend.length===1) byMonth.append(el('p','route-index-detail','Só há um mês com dados para estes filtros.'));
        for(const x of trend) addBar(byMonth,formatMonth(x.period),Number(x.fora),Number(x.total));
        monthBox.replaceChildren(totalGrid,gauges,sellerSection(groups,teams),byMonth);
    };
    const monthlyOptions = options => {
        const items=[...rows, ...(monitor?.rows??[]), ...options.map(x=>({branches:x.branch?[String(x.branch).padStart(2,'0')]:[],city:x.city,supervisorCode:x.supervisor,supervisor:x.supervisor==='GOMES'?'Gomes':'Rômulo',sellerCode:x.seller,seller:x.seller_name}))];
        fill('filial', items.flatMap(r=>r.branches.map(b=>[b,'Filial '+b])));
        fill('cidade', items.filter(r=>r.city).map(r=>[fold(r.city),r.city]));
        fill('supervisor', items.map(r=>[r.supervisorCode,r.supervisor]));
        fill('vendedor', items.map(r=>[r.sellerCode,r.seller]));
    };
    const monthlyFilter = () => Object.fromEntries(['filial','cidade','supervisor','vendedor','cliente'].map(k=>[k,k==='cliente'?fold(filters[k].value):filters[k].value]));
    const fetchMonthly = async ({updateOptions=false}={}) => {
        const run=++metricSeq;
        metricAbort?.abort(); metricAbort=new AbortController();
        const selected=monthInput.value, filter=monthlyFilter();
        monthBox.setAttribute('aria-busy','true');
        try {
            const {data,error}=await supabase.rpc('get_evolution_route_index_v1',{p_month:selected?selected+'-01':null,p_filters:filter}).abortSignal(metricAbort.signal);
            if(run!==metricSeq) return;
            if(error || !data) throw error || new Error('Sem retorno');
            if(updateOptions) {
                monthlyOptions(data.options??[]);
                if(JSON.stringify(filter)!==JSON.stringify(monthlyFilter())) { render(); return fetchMonthly(); }
            }
            renderMonthly(data);
        } catch(_) {
            if(run!==metricSeq) return;
            monthInfo.textContent='Não foi possível carregar os índices do mês. Use Atualizar para tentar de novo.';
            monthBox.replaceChildren();
        } finally { if(run===metricSeq) monthBox.removeAttribute('aria-busy'); }
    };

    const load = async () => {
        clearTimeout(metricTimer); ++metricSeq; metricAbort?.abort();
        monthInfo.textContent='Carregando os índices…'; monthBox.replaceChildren();
        const request = ++seq;
        const selected = monthInput?.value || '';
        historical = Boolean(selected);
        if (historyDayHeading) historyDayHeading.hidden = !historical;
        controller?.abort();
        controller = new AbortController();
        refresh.disabled = fields.disabled = true;
        note.textContent = 'Carregando a Lista negra do Farol…';
        empty('Carregando…');
        monitor = null;
        renderKpis(undefined,true);
        try {
            const periodRequest = supabase.rpc('get_evolution_route_history_periods_v1').abortSignal(controller.signal);
            const liveRequest = supabase.rpc('get_planning_route_blacklist_v1').abortSignal(controller.signal);
            const dataRequest = selected
                ? supabase.rpc('get_evolution_route_history_v1',{p_month:selected+'-01'}).abortSignal(controller.signal)
                : supabase.rpc('get_planning_daily_route_deviations_v1').abortSignal(controller.signal);
            const [black,daily,periods] = await Promise.allSettled([liveRequest,dataRequest,periodRequest]);
            if (request !== seq) return;
            const data = black.value?.data;
            const historyData = historical ? daily.value?.data : null;
            setLoadTime(data?.syncedAt);
            monitor = daily.value?.data ?? null;
            if (!periods.value?.error && Array.isArray(periods.value?.data)) syncMonthOptions(periods.value.data);
            listReady = historical ? Boolean(historyData?.blacklistDays) : !!data?.ready;
            rows = !listReady ? [] : historical ? historyData.blacklistRows : data.rows;
            page = 0;

            note.textContent = listReady || historical ? '' : 'Ainda não há uma leitura confirmada da Lista negra do Farol para hoje.';
            fields.disabled = false;
            render();
            void fetchMonthly({updateOptions:true});
        } catch (error) {
            if (request !== seq) return;
            note.textContent = 'Não foi possível carregar a Lista negra.';
            empty('Use Atualizar para tentar novamente.');
            renderKpis();
        } finally {
            if (request === seq) refresh.disabled = false;
        }
    };
    routeButton.addEventListener('click', load);
    document.getElementById('nav-planning-btn')?.addEventListener('click', () => {
        if (routeButton.getAttribute('aria-pressed') === 'true') load();
    });
    refresh.addEventListener('click',load);
    attendedOnly?.addEventListener('change',()=>{page=0;render()});
    form.addEventListener('submit',e=>e.preventDefault());
    monthInput?.addEventListener('change',load);
    const applyFilters = () => {
        page=0;
        render();
        clearTimeout(metricTimer);
        ++metricSeq;
        metricAbort?.abort();
        monthBox.setAttribute('aria-busy','true');
        metricTimer=setTimeout(()=>void fetchMonthly({updateOptions:true}),220);
    };
    form.addEventListener('input',e=>{if(e.target!==monthInput) applyFilters()});
    get('route-monitor-clear')?.addEventListener('click',()=>{
        const changedMonth=Boolean(monthInput.value);
        monthInput.value='';
        for(const key of ['filial','cidade','supervisor','vendedor','cliente']) filters[key].value='';
        if(attendedOnly) attendedOnly.checked=false;
        page=0;
        if(changedMonth) void load();
        else applyFilters();
    });

    prev.addEventListener('click',()=>{if(page>0){page--;render()}});
    next.addEventListener('click',()=>{page++;render()});
    supabase.auth.onAuthStateChange((event)=>{
        if(event !== 'SIGNED_OUT') return;
        if (attendedOnly) attendedOnly.checked = false;
        syncMonthOptions([]);
        historical=false;
        if (historyDayHeading) historyDayHeading.hidden=true;
        clearTimeout(metricTimer); ++metricSeq; metricAbort?.abort(); monthBox.replaceChildren(); monthBox.removeAttribute('aria-busy'); monthInfo.textContent='';
        ++seq; controller?.abort(); rows=[]; monitor=null; listReady=false; page=0;
        renderKpis();
        for(const key of ['filial','cidade','supervisor','vendedor']) fill(key,[]);
        filters.cliente.value='';
        fields.disabled=true; refresh.disabled=false;
        note.textContent='';
        setLoadTime(null);
        empty('Entre no Evolução para carregar os dados.');
    });
}
