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
    if (data.kind === 'sales') return addSalesSlides(anchor, data);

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
    const sheets = salesSheets.map(read);
    const hasSplit = sheets.some(source => source.some(row => 'Perda (R$)' in row));
    const rows = sheets.map((source, level) => {
        const sheet = salesSheets[level];
        if (!source.length || source.some(row => !row.Segmento || !row.Filial ||
            (level >= 1 && !row['Co-coordenador']) || (level === 2 && (!codeOf(row) || !row.Promotor)) ||
            Object.values(salesFields).some(field => typeof row[field] !== 'number' || !Number.isFinite(row[field])) ||
            (hasSplit && !Number.isFinite(row['Perda (R$)'])))) {
            throw new Error('A aba "' + sheet + '" está vazia ou tem colunas de vendas inválidas.');
        }
        return source.map(row => ({
            segment: String(row.Segmento), branch: String(row.Filial),
            co: String(row['Código co-coordenador'] || row['Co-coordenador'] || ''),
            coName: String(row['Co-coordenador'] || ''),
            promoter: codeOf(row), promoterName: String(row.Promotor || ''),
            ...Object.fromEntries(Object.entries(salesFields).map(([name, column]) => [name, row[column]])),
            loss: hasSplit ? row['Perda (R$)'] : null,
        }));
    });
    return {kind: 'sales', period, year: Number(year), month: Number(month), rows};
}

function groupSales(rows, identify) {
    const groups = new Map();
    for (const row of rows) {
        const [id, label] = identify(row);
        if (!groups.has(id)) groups.set(id, {label, loss: 0, ...Object.fromEntries(Object.keys(salesFields).map(field => [field, 0]))});
        const group = groups.get(id);
        for (const field of Object.keys(salesFields)) group[field] += row[field];
        group.loss = group.loss !== null && Number.isFinite(row.loss) ? group.loss + row.loss : null;
    }
    return [...groups.values()];
}

// Old split workbooks included Foods in the General total. The existing
// Salty rows are already exact for the same branch/team/promoter scope.
function saltyLossOnly(rows) {
    const id = row => JSON.stringify([row.branch, row.co, row.promoter]);
    const salty = new Map();
    for (const row of rows) {
        if (key(row.segment) === 'salty' && Number.isFinite(row.loss)) {
            const k = id(row);
            salty.set(k, (salty.get(k) ?? 0) + row.loss);
        }
    }
    const onlyFoods = new Set(['foods', 'toddy', 'toddynho', 'quaker / kerococo']);
    return rows.map(row => {
        if (!Number.isFinite(row.loss)) return row;
        const segment = key(row.segment);
        if (onlyFoods.has(segment)) return {...row, loss: 0};
        if (segment === 'geral pepsico' && salty.has(id(row))) return {...row, loss: salty.get(id(row))};
        return row;
    });
}

function addSalesSlides(anchor, data) {
    const [branches, teams, promoters] = data.rows.map(saltyLossOnly);
    const segments = [...new Set(promoters.map(row => row.segment))];
    const state = {segment: segments.find(value => key(value) === 'geral pepsico') || segments[0],
        branch: '', co: '', promoter: '', metric: 'revenue'};
    const compare = (a, b) => a.localeCompare(b, 'pt-BR', {numeric: true});
    const branchName = row => /^\d+$/.test(row.branch) ? 'Filial ' + row.branch : row.branch;
    const branchGroup = row => [row.branch, branchName(row)];
    const teamGroup = row => [row.co, row.coName];
    const promoterGroup = row => [row.promoter, row.promoterName];
    const branchLevel = {source: 'branches', group: branchGroup, label: 'Filial'};
    const teamLevel = {source: 'teams', group: teamGroup, label: 'Co-coordenador'};
    const promoterLevel = {source: 'promoters', group: promoterGroup, label: 'Promotor'};
    const scopes = [
        {title: 'Vendas dos promotores por filial', levels: [branchLevel, teamLevel]},
        {title: 'Vendas por promotor', levels: [promoterLevel]},
        {title: 'Top 10 promotores por atingimento de faturamento', levels: [promoterLevel], top: true},
    ];
    for (const [index, scope] of scopes.entries()) {
        const slide = element('section', 'swiper-slide promoters-sales-slide');
        const title = element('h2', 'section-title', scope.title);
        title.id = 'promoters-sales-title-' + index;
        slide.setAttribute('aria-labelledby', title.id);
        const header = element('header', 'promoters-slide-heading');
        header.append(title, element('span', 'promoters-period', 'Promotores · ' + data.period));
        scope.filters = element('div', 'promoters-filters swiper-no-swiping');
        scope.filters.setAttribute('role', 'group');
        scope.filters.setAttribute('aria-label', 'Filtros de promotores');
        scope.content = element('div', 'promoters-body');
        slide.append(header, scope.filters, scope.content);
        anchor.before(slide);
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
        const sources = {branches: scopedBranches, teams: scopedTeams, promoters: selected};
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
            scope.controls = {};
            let metricControl;
            for (const [field, label, all, choices] of filters) {
                if (scope.top && field === 'metric') continue;
                const isMetric = field === 'metric';
                const wrap = element('div', isMetric
                    ? 'promoters-filter promoters-chart-filter swiper-no-swiping' : 'promoters-filter');
                const captionLabel = element('label', isMetric ? 'promoters-chart-filter-label' : '', label);
                const select = element('select', '');
                select.id = 'promoters-' + index + '-' + field;
                captionLabel.htmlFor = select.id;
                wrap.append(captionLabel);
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
                    scope.controls[field]?.focus();
                });
                wrap.append(select);
                scope.controls[field] = select;
                if (isMetric) metricControl = wrap;
                else scope.filters.append(wrap);
            }

            const host = scope.content;
            host.replaceChildren();
            const metric = scope.top ? 'revenue' : state.metric;
            const goal = metric + 'Goal';
            const primarySource = sources[scope.levels[0].source];
            if (scope.top) {
                const ranked = groupSales(primarySource, promoterGroup).filter(row => row.revenueGoal > 0)
                    .sort((a, b) => b.revenue / b.revenueGoal - a.revenue / a.revenueGoal ||
                        b.revenue - a.revenue || compare(a.label, b.label)).slice(0, 10);
                renderSalesTable(host, 'Classificação por faturamento',
                    ['Pos.', 'Promotor', '% da meta', 'Realizado', 'Meta', 'Gap para meta'],
                    ranked.map((row, position) => [element('span', 'promoters-position', String(position + 1)), row.label,
                        rankingProgress(row, ranked), money.format(row.revenue),
                        money.format(row.revenueGoal), money.format(row.revenueGoal - row.revenue)]),
                    'Meta maior que zero · marca na barra: 100%', true);
                continue;
            }
            const total = groupSales(primarySource, () => ['', ''])[0];
            if (total) {
                const cards = element('div', 'promoters-kpis');
                const weightFormat = {format: value => integer.format(value) + ' kg'};
                for (const [label, actual, goal, format, showAttainment] of [
                    ['Faturamento', total.revenue, total.revenueGoal, money, true],
                    ['Positivação', total.positive, total.positiveGoal, integer, true],
                    ['Peso vendido', total.weight, total.volumeGoal, weightFormat, false],
                ]) {
                    const card = element('div', 'presentation-card promoters-kpi');
                    const detail = element('div', 'promoters-kpi-detail',
                        goal > 0 ? 'Meta: ' + format.format(goal) : 'Sem meta');
                    if (showAttainment && goal > 0) {
                        detail.append(element('span', 'promoters-attainment', rate(actual, goal)));
                    }
                    card.append(element('h3', 'metric-label', label),
                        element('strong', 'metric-value', format.format(actual)), detail);
                    if (goal > 0) {
                        const gap = Math.round((goal - actual) * 100) / 100 || 0;
                        card.append(element('div', 'promoters-kpi-detail', 'Gap: ' + format.format(gap)));
                    }
                    cards.append(card);
                }
                const splitCard = element('div', 'presentation-card promoters-kpi promoters-kpi-financial-split');
                splitCard.append(financialPart('Bonificação', total.loss === null ? null : total.bonus),
                    financialPart('Perda', total.loss,
                        total.loss === null ? '' : lossShare(total.loss, total.revenue)));
                if (total.loss === null) splitCard.append(element('div', 'promoters-kpi-detail',
                    'Excel anterior: ' + money.format(total.bonus) + ' somados. Reexporte para separar.'));
                cards.append(splitCard);
                host.append(cards);
            }
            const views = scope.levels.map(level => ({
                label: level.label,
                rows: groupSales(sources[level.source], level.group)
                    .sort((a, b) => b[metric] - a[metric] || b[goal] - a[goal] || compare(a.label, b.label)),
            }));
            for (const [viewIndex, {label, rows}] of views.entries()) {
                renderSalesBars(host, rows.slice(0, 6), metric, label,
                    viewIndex === 0 ? metricControl : null);
            }
            for (const {label, rows} of views) {
                renderSalesTable(host, 'Detalhamento por ' + label.toLowerCase(),
                    [label, 'Faturamento', 'Positivação', 'Volume', 'Bonificação / Perda'],
                    rows.map(row => [row.label,
                        salesTableMetric(row.revenue, row.revenueGoal, money),
                        salesTableMetric(row.positive, row.positiveGoal, integer),
                        salesVolume(row.weight, row.volumeGoal), salesBonusLoss(row)]));
            }
        }
    }
    render();
}

function lossShare(loss, revenue) {
    return revenue > 0
        ? new Intl.NumberFormat('pt-BR', {style: 'percent', maximumFractionDigits: 2}).format(loss / revenue) + ' do faturamento'
        : 'Sem faturamento positivo';
}

function financialPart(label, value, detail = '') {
    const part = element('div', 'promoters-financial-part');
    part.append(element('h3', 'metric-label', label),
        element('strong', 'metric-value', value === null ? '—' : money.format(value)));
    if (detail) part.append(element('div', 'promoters-kpi-detail', detail));
    return part;
}

function salesBonusLoss(row) {
    if (row.loss === null) return money.format(row.bonus) + ' (total sem separação)';
    const cell = element('div', 'promoters-table-metric');
    cell.append(element('span', '', 'Bonificação: ' + money.format(row.bonus)),
        element('span', '', 'Perda: ' + money.format(row.loss)),
        element('span', 'promoters-table-detail', lossShare(row.loss, row.revenue)));
    return cell;
}

function salesTableMetric(value, goal, format) {
    const cell = element('div', 'promoters-table-metric');
    const primary = element('div', 'promoters-table-primary');
    primary.append(element('strong', '', format.format(value)),
        element('span', 'promoters-attainment', rate(value, goal)));
    cell.append(primary, element('span', 'promoters-table-detail', goal > 0
        ? 'Meta: ' + format.format(goal) + ' · Gap: ' + format.format(goal - value) : 'Sem meta'));
    return cell;
}

function salesVolume(weight, goal) {
    const cell = element('div', 'promoters-table-metric');
    cell.append(element('strong', '', integer.format(weight) + ' kg'),
        element('span', 'promoters-table-detail', goal > 0 ? 'Meta volume: ' + integer.format(goal) : 'Sem meta'));
    return cell;
}

function renderSalesTable(host, title, headings, rows, note, ranking = false) {
    const panel = element('section', 'promoters-panel');
    const heading = element('div', 'promoters-panel-heading');
    heading.append(element('h3', '', title));
    if (note) heading.append(element('span', 'promoters-table-note', note));
    const scroll = element('div', 'promoters-table-scroll swiper-no-swiping');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', title);
    const table = element('table', 'promoters-table' + (ranking ? ' promoters-ranking' : ''));
    const head = element('thead', '');
    const header = element('tr', '');
    for (const label of headings) {
        const th = element('th', '', label);
        th.scope = 'col';
        header.append(th);
    }
    head.append(header);
    const body = element('tbody', '');
    for (const values of rows) {
        const row = element('tr', '');
        for (const [index, value] of values.entries()) {
            const isName = index === (ranking ? 1 : 0);
            const cell = element(isName ? 'th' : 'td', '');
            if (isName) cell.scope = 'row';
            cell.append(value);
            row.append(cell);
        }
        body.append(row);
    }
    if (!rows.length) {
        const row = element('tr', '');
        const cell = element('td', 'promoters-empty', 'Sem registros no arquivo para os filtros selecionados.');
        cell.colSpan = headings.length;
        row.append(cell);
        body.append(row);
    }
    table.append(head, body);
    scroll.append(table);
    panel.append(heading, scroll);
    host.append(panel);
}

function comparisonTrack(actual, goal, limit, ranking = false) {
    const track = element('div', 'promoters-track');
    track.setAttribute('aria-hidden', 'true');
    const width = value => (100 * Math.max(0, value) / limit) + '%';
    if (!ranking && goal > 0) {
        const targetBar = element('div', 'promoters-goal-bar');
        targetBar.style.width = width(goal);
        track.append(targetBar);
    }
    const actualBar = element('div', 'promoters-actual-bar');
    actualBar.style.width = width(actual);
    track.append(actualBar);
    if (ranking) {
        const marker = element('div', 'promoters-goal-marker');
        marker.style.left = width(goal);
        track.append(marker);
    }
    return track;
}

function rankingProgress(row, ranked) {
    const cell = element('div', 'promoters-ranking-progress');
    const max = Math.max(1, ...ranked.map(item => item.revenue / item.revenueGoal));
    cell.append(element('strong', 'promoters-attainment', rate(row.revenue, row.revenueGoal)),
        comparisonTrack(row.revenue / row.revenueGoal, 1, max, true));
    return cell;
}

function renderSalesBars(host, rows, metric, label, metricControl) {
    const goal = metric + 'Goal';
    const format = metric === 'revenue' ? money : integer;
    const max = Math.max(1, ...rows.flatMap(row => [row[metric], row[goal]]));
    const chart = element('section', 'presentation-card promoters-chart');
    const heading = element('div', 'promoters-chart-heading');
    heading.append(element('h3', '', (metric === 'revenue' ? 'Faturamento' : 'Positivação') + ' por ' + label.toLowerCase()));
    const legend = element('div', 'promoters-chart-legend');
    legend.append(element('span', 'promoters-legend-key', 'Realizado'), element('span', 'promoters-legend-key promoters-legend-goal', 'Meta'));
    if (metricControl) heading.append(metricControl);
    if (rows.length) heading.append(legend);
    if (!rows.length) {
        chart.append(heading, element('p', 'promoters-chart-empty', 'Sem dados para o gráfico neste recorte.'));
        host.append(chart);
        return;
    }
    const lines = element('div', 'promoters-chart-lines');
    for (const row of rows) {
        const line = element('div', 'promoters-chart-line');
        const title = element('div', 'promoters-chart-line-title');
        title.append(element('strong', '', row.label), element('span', '',
            format.format(row[metric]) + ' / ' + (row[goal] > 0 ? format.format(row[goal]) : '—')));
        line.append(title, comparisonTrack(row[metric], row[goal], max));
        lines.append(line);
    }
    chart.append(heading, lines);
    host.append(chart);
}
