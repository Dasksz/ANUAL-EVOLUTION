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
    const renderKpis = (inScope = () => true, loading = false) => {
        const label = get('route-kpi-date');
        const separate = get('route-kpi-unregistered');
        const source = monitor?.rows ?? [];
        const filtered = source.filter(inScope);
        const offRoute = filtered.filter(r => r.route === 'off-route');
        const noRoute = filtered.length - offRoute.length;
        label.textContent = historical && monitor?.month ? '354 + 8095 • ' + formatMonth(monitor.month) :
            monitor?.date ? 'Fonte: Farol • Atendimentos de ' + formatDate(monitor.date) : '';
        if (historyNote) {
            const n = monitor?.unknownOrders ?? 0;
            historyNote.textContent = historical && monitor?.ready
              ? 'Histórico: ' + monitor.archivedDays + ' dia(s) de 354 e ' + monitor.blacklistDays + ' dia(s) de Lista negra arquivados.'
                + (n ? ' ' + n.toLocaleString('pt-BR') + ' pedido(s) sem rota histórica verificável ficaram de fora da apuração.' : '')
              : !historical && !closedPeriods.length && !loading ? 'Ainda não há meses fechados com histórico registrado.' : '';
            historyNote.hidden = !historyNote.textContent;
        }
        separate.textContent = noRoute ? noRoute.toLocaleString('pt-BR') + (noRoute === 1 ? ' cliente atendido sem rota cadastrada' : ' clientes atendidos sem rota cadastrada') : '';
        separate.hidden = !noRoute;
        for (const key of ['supervisor','seller']) {
            const name = get('route-kpi-' + key), value = get('route-kpi-' + key + '-value');
            value.textContent = '';
            if (loading || !monitor?.ready || !monitor.hasSales) {
                name.textContent = loading ? 'Carregando…' : !monitor?.ready ? 'Aguardando dados de rota' : historical ? 'Sem dados suficientes no mês' : 'Aguardando vendas do dia no Farol';
                continue;
            }
            const groups = new Map();
            for (const r of offRoute) {
                const id = r[key + 'Code'];
                const item = groups.get(id) ?? { name:r[key], n:0 };
                item.n++;
                groups.set(id,item);
            }
            const max = Math.max(0, ...[...groups.values()].map(x=>x.n));
            const leaders = [...groups.values()].filter(x=>x.n===max).map(x=>x.name).sort(collator.compare);
            name.textContent = leaders.length ? leaders.join(' · ') : 'Nenhum atendimento fora de rota';
            if (max) value.textContent = max.toLocaleString('pt-BR') + (max===1 ? ' atendimento' : ' atendimentos');
        }
    };
    const load = async () => {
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
            const options = [...rows, ...(monitor?.rows ?? [])];
            fill('filial', options.flatMap(r => r.branches.map(b => [b,'Filial '+b])));
            fill('cidade', options.filter(r=>r.city).map(r=>[fold(r.city),r.city]));
            fill('supervisor', options.map(r=>[r.supervisorCode,r.supervisor]));
            fill('vendedor', options.map(r=>[r.sellerCode,r.seller]));
            note.textContent = listReady || historical ? '' : 'Ainda não há uma leitura confirmada da Lista negra do Farol para hoje.';
            fields.disabled = false;
            render();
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
    form.addEventListener('input',e=>{if(e.target!==monthInput){page=0;render()}});

    prev.addEventListener('click',()=>{if(page>0){page--;render()}});
    next.addEventListener('click',()=>{page++;render()});
    supabase.auth.onAuthStateChange((event)=>{
        if(event !== 'SIGNED_OUT') return;
        if (attendedOnly) attendedOnly.checked = false;
        syncMonthOptions([]);
        historical=false;
        if (historyDayHeading) historyDayHeading.hidden=true;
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
