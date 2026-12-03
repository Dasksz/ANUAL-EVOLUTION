const integer = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
const percent = new Intl.NumberFormat('pt-BR', {style: 'percent', maximumFractionDigits: 1});
const key = value => String(value ?? '').trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const codeOf = row => String(row['Código promotor'] ?? '').trim();
const pdvOf = row => String(row['Código PDV'] ?? '').trim();
const pair = row => JSON.stringify([codeOf(row), pdvOf(row)]);
const rate = (value, base) => base > 0 ? percent.format(value / base) : '—';
const target = (value, goal) => integer.format(value) + ' / ' + (goal > 0 ? integer.format(goal) : '—');
export const promoterClosingKey = 'evolution:promoter-closing';

export function readPromoterClosing(workbook, xlsx, year, month) {
    const read = name => workbook.Sheets[name]
        ? xlsx.utils.sheet_to_json(workbook.Sheets[name], {defval: '', raw: true}) : [];
    const period = new Intl.DateTimeFormat('pt-BR', {month: 'long', year: 'numeric', timeZone: 'UTC'})
        .format(new Date(Date.UTC(Number(year), Number(month) - 1, 1)));
    const sourcePeriod = read('Índice').find(row => key(row.Item) === 'periodo')?.Descrição;
    if (sourcePeriod && key(sourcePeriod) !== key(period)) {
        throw new Error('O Excel é de ' + sourcePeriod + '. Selecione o arquivo de ' + period + '.');
    }
    if (sourcePeriod && salesSheets.some(name => workbook.Sheets[name])) {
        return readSalesClosing(read, period, year, month);
    }
    const summary = read('Resumo por promotor');
    if (!sourcePeriod || !summary.length || !summary.every(row => codeOf(row) && row.Promotor && 'Meta pesquisas' in row)) {
        throw new Error('Selecione o Excel de fechamento mensal exportado pelo Dash de Promotores.');
    }
    const available = new Set(summary.map(codeOf));
    const scoped = name => read(name).filter(row => available.has(codeOf(row)));
    const portfolio = scoped('Carteira atual');
    const visits = scoped('Visitas');
    const pending = scoped('PDVs sem pesquisa');
    const pendingAvailable = summary.some(row => row['PDVs sem pesquisa'] !== '' && row['PDVs sem pesquisa'] != null);
    const active = new Set(portfolio.filter(row => pdvOf(row) && key(row.Ativo) === 'sim').map(pair));
    const visitedActive = new Set(visits.filter(row => active.has(pair(row))).map(pair));
    const activeVisitedCounts = new Map();
    for (const value of visitedActive) {
        const [code] = JSON.parse(value);
        activeVisitedCounts.set(code, (activeVisitedCounts.get(code) || 0) + 1);
    }

    const rows = summary.map(row => ({
        code: codeOf(row), name: String(row.Promotor), team: String(row.Coordenador || 'Sem coordenação'),
        active: n(row['PDVs ativos']), visited: activeVisitedCounts.get(codeOf(row)) || 0,
        research: n(row.Pesquisas), researchGoal: n(row['Meta pesquisas']),
        perfect: n(row['Auditorias perfeitas']), perfectGoal: n(row['Meta Loja Perfeita']),
        audited: n(row['PDVs pesquisados na carteira']), positive: n(row['PDVs positivados na carteira']),
        revenue: n(row['Faturamento da carteira']),
    })).sort((a, b) => (b.researchGoal > 0 ? b.research / b.researchGoal : -1)
        - (a.researchGoal > 0 ? a.research / a.researchGoal : -1) || b.research - a.research || a.name.localeCompare(b.name, 'pt-BR'));

    const sums = (records, fields) => Object.fromEntries(fields.map(field => [
        field, records.reduce((total, row) => total + row[field], 0),
    ]));
    const totals = sums(rows, ['active', 'visited', 'research', 'researchGoal', 'perfect', 'perfectGoal']);
    const groups = (records, getKey) => {
        const map = new Map();
        for (const row of records) {
            const label = getKey(row);
            if (!map.has(label)) map.set(label, []);
            map.get(label).push(row);
        }
        return map;
    };
    const teams = [...groups(rows, row => row.team)].map(([team, records]) => ({
        team, ...sums(records, ['active', 'visited', 'audited', 'positive', 'revenue']),
    })).sort((a, b) => b.revenue - a.revenue);

    const activePortfolio = portfolio.filter(row => active.has(pair(row)));
    const branches = [...groups(activePortfolio, row => String(row.Filial || 'Sem filial'))].map(([branch, records]) => {
        const keys = new Set(records.map(pair));
        return {branch, active: keys.size, visited: [...keys].filter(value => visitedActive.has(value)).length};
    }).sort((a, b) => a.branch.localeCompare(b.branch, 'pt-BR'));
    const pendingRanking = (getLabel) => [...groups(pending, getLabel)].map(([label, records]) => ({
        label, count: new Set(records.map(pair)).size,
    })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR')).slice(0, 6);
    const pendingCities = pendingRanking(row => String(row.Cidade || 'Sem cidade'));
    const pendingPeople = pendingRanking(row => String(row.Promotor || codeOf(row)));
    const highestCities = new Set(pendingCities.slice(0, 3).map(row => row.label));
    const priorities = pending.filter(row => highestCities.has(String(row.Cidade || 'Sem cidade')))
        .sort((a, b) => String(a.Cidade).localeCompare(String(b.Cidade), 'pt-BR') || pdvOf(a).localeCompare(pdvOf(b)))
        .slice(0, 6).map(row => ({code: pdvOf(row), name: String(row.PDV || row.Fantasia || ''),
            city: String(row.Cidade || 'Sem cidade'), person: String(row.Promotor || codeOf(row))}));

    const visitMap = new Map(visits.map(row => [String(row['ID visita']), row]));
    const photos = [];
    const seenVisits = new Set();
    for (const photo of scoped('Fotos das visitas')) {
        const visitId = String(photo['ID visita']);
        const visit = visitMap.get(visitId);
        if (!visit || codeOf(visit) !== codeOf(photo) || seenVisits.has(visitId)) continue;
        let url;
        try { url = new URL(photo.Foto); } catch { continue; }
        if (url.origin !== 'https://dldsocponbjthqxhmttj.supabase.co' ||
            !/^\/storage\/v1\/object\/(?:public|sign)\/visitas-images\//.test(url.pathname)) continue;
        seenVisits.add(visitId);
        photos.push({url: url.href, title: [visit.Promotor, visit.PDV || pdvOf(visit), visit.Cidade].filter(Boolean).join(' · ')});
        if (photos.length === 3) break;
    }
    return {period, year: Number(year), month: Number(month), totals, rows, teams, branches,
        pendingAvailable, pendingTotal: new Set(pending.map(pair)).size, pendingCities, pendingPeople, priorities, photos};
}

function element(tag, classes, content) {
    const node = document.createElement(tag);
    node.className = classes;
    if (content !== undefined) node.textContent = content;
    return node;
}

export function addPromoterSlides(anchor, data) {
    const makeSlide = (title, note) => {
        const slide = element('section', 'swiper-slide flex flex-col px-4 sm:px-10 py-8');
        slide.append(element('p', 'text-fuchsia-300 text-xs font-bold uppercase tracking-widest', 'Promotores · ' + data.period));
        slide.append(element('h2', 'text-3xl sm:text-4xl font-bold text-white mt-1', title));
        slide.append(element('p', 'text-sm text-slate-400 mt-1 mb-5', note));
        anchor.before(slide);
        return slide;
    };
    const table = (host, headings, rows) => {
        const wrapper = element('div', 'overflow-x-auto rounded-xl border border-white/10 mt-3 mb-4');
        const t = element('table', 'w-full text-sm text-left');
        const thead = element('thead', 'bg-white/10 text-slate-200');
        const header = document.createElement('tr');
        for (const label of headings) {
            const cell = element('th', 'px-3 py-2 whitespace-nowrap', label);
            cell.scope = 'col';
            header.append(cell);
        }
        thead.append(header);
        const tbody = document.createElement('tbody');
        for (const values of rows) {
            const row = element('tr', 'border-t border-white/10 text-slate-200');
            for (const value of values) row.append(element('td', 'px-3 py-2', String(value ?? '')));
            tbody.append(row);
        }
        if (!rows.length) {
            const row = document.createElement('tr');
            const cell = element('td', 'px-3 py-4 text-slate-400', 'Sem registros no arquivo.');
            cell.colSpan = headings.length;
            row.append(cell);
            tbody.append(row);
        }
        t.append(thead, tbody);
        wrapper.append(t);
        host.append(wrapper);
    };

    if (data.kind === 'sales') return addSalesSlides(data, makeSlide, table);

    const t = data.totals;
    const overview = makeSlide('Execução do mês', 'Cobertura da carteira e entrega frente às metas de execução.');
    const cards = element('div', 'grid grid-cols-2 xl:grid-cols-4 gap-3');
    for (const [label, value, detail] of [
        ['PDVs ativos', integer.format(t.active), 'Carteira vigente'],
        ['PDVs ativos visitados', integer.format(t.visited), rate(t.visited, t.active) + ' de cobertura'],
        ['Pesquisas realizadas', target(t.research, t.researchGoal), rate(t.research, t.researchGoal) + ' da meta'],
        ['Auditorias perfeitas', target(t.perfect, t.perfectGoal), rate(t.perfect, t.perfectGoal) + ' da meta'],
    ]) {
        const card = element('div', 'rounded-xl border border-white/10 bg-white/5 p-4');
        card.append(element('p', 'text-sm text-slate-300', label),
            element('strong', 'block text-xl text-white my-1', value),
            element('p', 'text-xs text-fuchsia-300', detail));
        cards.append(card);
    }
    overview.append(cards);
    table(overview, ['Filial', 'PDVs ativos', 'Ativos visitados', 'Cobertura'],
        data.branches.map(row => [row.branch, row.active, row.visited, rate(row.visited, row.active)]));

    const ranking = makeSlide('Resultado por promotor', 'Pesquisas e auditorias atribuídas ao autor. Cobertura sobre os PDVs ativos da carteira vigente.');
    const status = (value, goal) => goal > 0 ? (value >= goal ? 'Meta atingida' : integer.format(goal - value) + ' para a meta') : 'Sem meta';
    table(ranking, ['Promotor', 'Base ativa', 'Visitados', 'Cobertura', 'Pesquisas / meta', 'Atingimento', 'Perfeitas / meta', 'Atingimento'],
        data.rows.map(row => [row.name, row.active, row.visited, rate(row.visited, row.active),
            target(row.research, row.researchGoal), status(row.research, row.researchGoal),
            target(row.perfect, row.perfectGoal), status(row.perfect, row.perfectGoal)]));

    const pending = makeSlide('PDVs sem pesquisa', data.pendingAvailable
        ? integer.format(data.pendingTotal) + ' PDVs pendentes na lista oficial disponível na exportação.'
        : 'A lista oficial de PDVs sem pesquisa não estava disponível na exportação.');
    const columns = element('div', 'grid lg:grid-cols-2 gap-5');
    const cities = element('div', 'space-y-2');
    cities.append(element('h3', 'font-bold text-white', 'Cidades com mais pendências'));
    const max = data.pendingCities[0]?.count || 1;
    for (const row of data.pendingCities) {
        cities.append(element('p', 'text-sm text-slate-200', row.label + ' · ' + integer.format(row.count)));
        const bar = element('div', 'h-2 rounded bg-fuchsia-500');
        bar.style.width = (100 * row.count / max) + '%';
        cities.append(bar);
    }
    if (!data.pendingCities.length) cities.append(element('p', 'text-sm text-slate-400', 'Sem registros no arquivo.'));
    const people = element('div', '');
    table(people, ['Promotor', 'PDVs pendentes'], data.pendingPeople.map(row => [row.label, row.count]));
    columns.append(cities, people);
    pending.append(columns);
    if (data.priorities.length) {
        pending.append(element('h3', 'font-bold text-white mt-4', 'PDVs para priorizar nas cidades com mais pendências'));
        table(pending, ['Código', 'PDV', 'Cidade', 'Promotor'], data.priorities.map(row => [row.code, row.name, row.city, row.person]));
    }

    const execution = makeSlide('Execução e resultado da carteira', 'Positivação e faturamento são resultados dos PDVs vinculados ao promotor.');
    table(execution, ['Coordenação', 'Cobertura de visita', 'PDVs pesquisados', 'PDVs positivados', 'Faturamento'],
        data.teams.map(row => [row.team, rate(row.visited, row.active), row.audited, row.positive, money.format(row.revenue)]));
    if (data.photos.length) {
        execution.append(element('h3', 'font-bold text-white mt-2 mb-2', 'Registros de execução em loja'));
        const gallery = element('div', 'grid grid-cols-1 sm:grid-cols-3 gap-3');
        for (const photo of data.photos) {
            const figure = element('figure', 'rounded-xl overflow-hidden bg-white/5');
            const img = element('img', 'w-full h-36 object-contain');
            img.src = photo.url;
            img.alt = photo.title || 'Registro de visita';
            img.loading = 'lazy';
            figure.append(img, element('figcaption', 'text-xs text-slate-300 p-2', photo.title));
            gallery.append(figure);
        }
        execution.append(gallery);
    }
}

const salesSheets = ['Por filial', 'Por co-coordenador', 'Por promotor'];
const salesFields = {
    revenueGoal: 'Meta faturamento (R$)', revenue: 'Faturamento realizado (R$)',
    positiveGoal: 'Meta positivação', positive: 'Positivação realizada',
    volumeGoal: 'Meta volume', weight: 'Peso vendido (kg)', bonus: 'Bonificação (R$)',
};

function readSalesClosing(read, period, year, month) {
    const rows = salesSheets.map((sheet, level) => {
        const source = read(sheet);
        if (!source.length || source.some(row => !row.Segmento || !row.Filial ||
            (level >= 1 && !row['Co-coordenador']) || (level === 2 && (!codeOf(row) || !row.Promotor)) ||
            Object.values(salesFields).some(field => typeof row[field] !== 'number' || !Number.isFinite(row[field])))) {
            throw new Error('A aba "' + sheet + '" está vazia ou tem colunas de vendas inválidas.');
        }
        return source.map(row => ({
            segment: String(row.Segmento), branch: String(row.Filial),
            co: String(row['Código co-coordenador'] || row['Co-coordenador'] || ''),
            coName: String(row['Co-coordenador'] || ''),
            promoter: codeOf(row), promoterName: String(row.Promotor || ''),
            ...Object.fromEntries(Object.entries(salesFields).map(([name, column]) => [name, row[column]])),
        }));
    });
    return {kind: 'sales', period, year: Number(year), month: Number(month), rows};
}

function groupSales(rows, identify) {
    const groups = new Map();
    for (const row of rows) {
        const [id, label] = identify(row);
        if (!groups.has(id)) groups.set(id, {label, ...Object.fromEntries(Object.keys(salesFields).map(field => [field, 0]))});
        const group = groups.get(id);
        for (const field of Object.keys(salesFields)) group[field] += row[field];
    }
    return [...groups.values()];
}

function addSalesSlides(data, makeSlide, table) {
    const [branches, teams, promoters] = data.rows;
    const segments = [...new Set(promoters.map(row => row.segment))];
    const state = {segment: segments.find(value => key(value) === 'geral pepsico') || segments[0],
        branch: '', co: '', promoter: '', metric: 'revenue'};
    const compare = (a, b) => a.localeCompare(b, 'pt-BR', {numeric: true});
    const branchName = row => /^\d+$/.test(row.branch) ? 'Filial ' + row.branch : row.branch;
    const branchGroup = row => [row.branch, branchName(row)];
    const teamGroup = row => [row.co, row.coName];
    const promoterGroup = row => [row.promoter, row.promoterName];
    const scopes = [
        {title: 'Vendas dos promotores por filial', group: branchGroup, label: 'Filial'},
        {title: 'Vendas por co-coordenador', group: teamGroup, label: 'Co-coordenador'},
        {title: 'Vendas por promotor', group: promoterGroup, label: 'Promotor'},
        {title: 'Top 10 promotores por atingimento de faturamento', group: promoterGroup, label: 'Promotor', top: true},
    ];
    for (const scope of scopes) {
        const slide = makeSlide(scope.title, scope.top
            ? 'Ranking pelo percentual da meta de faturamento. Participam os promotores com meta maior que zero.'
            : 'Metas e resultados da carteira vinculada aos promotores. Bonificações são exibidas separadamente.');
        scope.filters = element('div', 'grid grid-cols-2 md:grid-cols-5 gap-3 mb-4 swiper-no-swiping');
        scope.content = element('div', 'swiper-no-swiping');
        slide.append(scope.filters, scope.content);
    }

    function render() {
        const segmentRows = promoters.filter(row => row.segment === state.segment);
        const branchRows = segmentRows.filter(row => !state.branch || row.branch === state.branch);
        const teamRows = branchRows.filter(row => !state.co || row.co === state.co);
        const selected = teamRows.filter(row => !state.promoter || row.promoter === state.promoter);
        const scopedBranches = state.co || state.promoter ? selected : branches.filter(row =>
            row.segment === state.segment && (!state.branch || row.branch === state.branch));
        const scopedTeams = state.promoter ? selected : teams.filter(row => row.segment === state.segment &&
            (!state.branch || row.branch === state.branch) && (!state.co || row.co === state.co));
        const sources = [scopedBranches, scopedTeams, selected, selected];
        const options = (rows, identify) => [...new Map(rows.map(identify))].sort((a, b) => compare(a[1], b[1]));
        const filters = [
            ['segment', 'Segmento', '', segments.map(value => [value, value])],
            ['branch', 'Filial', 'Todas', options(segmentRows, branchGroup)],
            ['co', 'Co-coordenador', 'Todos', options(branchRows, teamGroup)],
            ['promoter', 'Promotor', 'Todos', options(teamRows, promoterGroup)],
            ['metric', 'Indicador do gráfico', '', [['revenue', 'Faturamento'], ['positive', 'Positivação']]],
        ];
        for (const [index, scope] of scopes.entries()) {
            scope.filters.replaceChildren();
            for (const [field, label, all, choices] of filters) {
                if (scope.top && field === 'metric') continue;
                const wrap = element('label', 'text-xs text-slate-300');
                wrap.append(element('span', 'block mb-1', label));
                const select = element('select', 'w-full rounded-lg bg-slate-900 text-white border border-white/20 p-2');
                for (const [value, caption] of all ? [['', all], ...choices] : choices) {
                    const option = element('option', '', caption);
                    option.value = value;
                    select.append(option);
                }
                select.value = state[field];
                select.addEventListener('change', () => {
                    state[field] = select.value;
                    const hierarchy = ['segment', 'branch', 'co', 'promoter'];
                    if (hierarchy.includes(field)) hierarchy.slice(hierarchy.indexOf(field) + 1).forEach(name => { state[name] = ''; });
                    render();
                    scope.filters.querySelectorAll('select')[filters.findIndex(filter => filter[0] === field)]?.focus();
                });
                wrap.append(select);
                scope.filters.append(wrap);
            }

            const host = scope.content;
            host.replaceChildren();
            const metric = scope.top ? 'revenue' : state.metric;
            const goal = metric + 'Goal';
            const rows = groupSales(sources[index], scope.group);
            if (scope.top) {
                const ranked = rows.filter(row => row.revenueGoal > 0)
                    .sort((a, b) => b.revenue / b.revenueGoal - a.revenue / a.revenueGoal ||
                        b.revenue - a.revenue || compare(a.label, b.label)).slice(0, 10);
                renderSalesBars(host, ranked, metric, true);
                table(host, ['Posição', 'Promotor', 'Meta faturamento', 'Realizado', '% da meta', 'Saldo para meta'],
                    ranked.map((row, position) => [position + 1, row.label, money.format(row.revenueGoal), money.format(row.revenue),
                        rate(row.revenue, row.revenueGoal), money.format(row.revenueGoal - row.revenue)]));
                continue;
            }
            const total = groupSales(sources[index], () => ['', ''])[0];
            if (total) {
                const cards = element('div', 'grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4');
                for (const [label, value, detail] of [
                    ['Faturamento realizado', money.format(total.revenue),
                        total.revenueGoal > 0 ? 'Meta ' + money.format(total.revenueGoal) + ' · ' + rate(total.revenue, total.revenueGoal) : 'Sem meta de faturamento'],
                    ['PDVs positivados', integer.format(total.positive),
                        total.positiveGoal > 0 ? 'Meta ' + integer.format(total.positiveGoal) + ' · ' + rate(total.positive, total.positiveGoal) : 'Sem meta de positivação'],
                    ['Peso vendido', integer.format(total.weight) + ' kg', total.volumeGoal > 0 ? 'Meta volume ' + integer.format(total.volumeGoal) : ''],
                    ['Bonificação', money.format(total.bonus), 'Valor registrado em bonificações'],
                ]) {
                    const card = element('div', 'rounded-xl border border-white/10 bg-white/5 p-4');
                    card.append(element('p', 'text-xs font-bold text-slate-300', label),
                        element('strong', 'block text-xl text-white my-1', value),
                        element('p', 'text-xs text-fuchsia-300', detail));
                    cards.append(card);
                }
                host.append(cards);
            }
            rows.sort((a, b) => b[metric] - a[metric] || b[goal] - a[goal] || compare(a.label, b.label));
            renderSalesBars(host, rows.slice(0, 6), metric, false);
            const goals = (value, target, formatter) => [target > 0 ? formatter.format(target) : '—',
                formatter.format(value), rate(value, target), target > 0 ? formatter.format(target - value) : '—'];
            table(host, [scope.label, 'Meta faturamento', 'Faturamento', '% faturamento', 'Saldo faturamento',
                'Meta positivação', 'Positivados', '% positivação', 'Saldo positivação', 'Meta volume', 'Peso (kg)', 'Bonificação'],
                rows.map(row => [row.label, ...goals(row.revenue, row.revenueGoal, money),
                    ...goals(row.positive, row.positiveGoal, integer), row.volumeGoal > 0 ? integer.format(row.volumeGoal) : '—',
                    integer.format(row.weight), money.format(row.bonus)]));
        }
    }
    render();
}

function renderSalesBars(host, rows, metric, top) {
    if (!rows.length) return;
    const goal = metric + 'Goal';
    const format = metric === 'revenue' ? money : integer;
    const max = Math.max(1, ...rows.flatMap(row => top ? [row[metric] / row[goal]] : [row[metric], row[goal]]));
    const chart = element('div', 'rounded-xl border border-white/10 bg-white/5 p-4 space-y-2');
    chart.append(element('h3', 'font-bold text-white', top ? 'Atingimento da meta de faturamento' :
        (metric === 'revenue' ? 'Faturamento' : 'Positivação') + ' · maiores realizados'),
        element('p', 'text-xs text-slate-300', top ? 'Rosa = atingimento · marca vertical = 100%' : 'Rosa = realizado · cinza = meta'));
    for (const [index, row] of rows.entries()) {
        const line = element('div', 'grid sm:grid-cols-2 gap-1 sm:gap-3 items-center');
        const caption = top ? rate(row[metric], row[goal]) :
            format.format(row[metric]) + ' / ' + (row[goal] > 0 ? format.format(row[goal]) : '—');
        line.append(element('p', 'text-sm text-slate-200', (top ? (index + 1) + '. ' : '') + row.label + ' · ' + caption));
        const track = element('div', 'relative rounded bg-white/5 space-y-1');
        track.setAttribute('aria-hidden', 'true');
        for (const [value, color] of top ? [[row[metric] / row[goal], 'bg-fuchsia-500']] :
            [[row[metric], 'bg-fuchsia-500'], [row[goal], 'bg-slate-400']]) {
            const bar = element('div', 'h-2 rounded ' + color);
            bar.style.width = (100 * Math.max(0, value) / max) + '%';
            track.append(bar);
        }
        if (top) {
            const marker = element('div', 'absolute top-0 bottom-0 w-px bg-white');
            marker.style.left = (100 / max) + '%';
            track.append(marker);
        }
        line.append(track);
        chart.append(line);
    }
    host.append(chart);
}
