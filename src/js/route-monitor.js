import supabase from './supabase.js?v=5';

const panel = document.getElementById('planning-route-monitor');
if (panel) {
    const get = id => document.getElementById(id);
    const form = get('route-monitor-filters');
    const fields = form.querySelector('fieldset');
    const note = get('route-monitor-filter-status');
    const body = get('route-monitor-blacklist-rows');
    const pager = get('route-monitor-pager');
    const prev = get('route-monitor-prev');
    const next = get('route-monitor-next');
    const count = get('route-monitor-count');
    const refresh = get('route-monitor-refresh');
    const routeButton = document.querySelector('#planning-subnav button[aria-controls="planning-route-monitor"]');
    const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
    const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const formatDate = iso => iso.split('-').reverse().join('/');
    let rows = [], page = 0, seq = 0, controller;
    const size = 40, filters = form.elements;
    const empty = message => {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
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
        const matches = rows.filter(r => (!filial.value || r.branches.includes(filial.value)) &&
            (!cidade.value || fold(r.city) === cidade.value) && (!supervisor.value || r.supervisorCode === supervisor.value) &&
            (!vendedor.value || r.sellerCode === vendedor.value) && (!term || fold(r.code + ' ' + r.name).includes(term)));
        if (!matches.length) return empty('Nenhum cliente encontrado com esses filtros.');
        page = Math.min(page, Math.floor((matches.length - 1) / size));
        const start = page * size;
        const fragment = document.createDocumentFragment();
        for (const r of matches.slice(start, start + size)) {
            const tr = document.createElement('tr');
            tr.className = 'border-b border-slate-800';
            for (const value of [r.code,r.name,r.city,r.seller,r.attended ? 'Sim' : 'Não']) {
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
        count.textContent = (start+1) + '–' + Math.min(start+size,matches.length) + ' de ' + matches.length.toLocaleString('pt-BR') + ' clientes';
        prev.disabled = !page;
        next.disabled = start+size >= matches.length;
    };
    const load = async () => {
        const request = ++seq;
        controller?.abort();
        controller = new AbortController();
        refresh.disabled = fields.disabled = true;
        note.textContent = 'Carregando a Lista negra do Farol…';
        empty('Carregando…');
        try {
            const {data,error} = await supabase.rpc('get_planning_route_blacklist_v1').abortSignal(controller.signal);
            if (request !== seq) return;
            if (error) throw error;
            if (!data?.ready) {
                note.textContent = 'Ainda não há uma leitura confirmada da Lista negra do Farol para hoje.';
                return empty('Aguardando a atualização dos dados.');
            }
            rows = data.rows;
            page = 0;
            fill('filial', rows.flatMap(r => r.branches.map(b => [b,'Filial '+b])));
            fill('cidade', rows.filter(r=>r.city).map(r=>[fold(r.city),r.city]));
            fill('supervisor', rows.map(r=>[r.supervisorCode,r.supervisor]));
            fill('vendedor', rows.map(r=>[r.sellerCode,r.seller]));
            note.textContent = 'Fonte: Farol • Visitas planejadas de ' + formatDate(data.date) + '. “Atendido” segue a venda do dia no Farol.';
            fields.disabled = false;
            render();
        } catch (error) {
            if (request !== seq) return;
            note.textContent = 'Não foi possível carregar a Lista negra.';
            empty('Use Atualizar para tentar novamente.');
        } finally {
            if (request === seq) refresh.disabled = false;
        }
    };
    routeButton.addEventListener('click', load);
    document.getElementById('nav-planning-btn')?.addEventListener('click', () => {
        if (routeButton.getAttribute('aria-pressed') === 'true') load();
    });
    refresh.addEventListener('click',load);
    form.addEventListener('submit',e=>e.preventDefault());
    form.addEventListener('input',()=>{page=0;render()});
    prev.addEventListener('click',()=>{if(page>0){page--;render()}});
    next.addEventListener('click',()=>{page++;render()});
    supabase.auth.onAuthStateChange((event)=>{
        if(event !== 'SIGNED_OUT') return;
        ++seq; controller?.abort(); rows=[]; page=0;
        for(const key of ['filial','cidade','supervisor','vendedor']) fill(key,[]);
        filters.cliente.value='';
        fields.disabled=true; refresh.disabled=false;
        note.textContent='';
        empty('Entre no Evolução para carregar os dados.');
    });
}
