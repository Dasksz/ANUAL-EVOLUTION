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
    const summary = read('Resumo por promotor');
    if (!sourcePeriod || !summary.length || !summary.every(row => codeOf(row) && row.Promotor && 'Meta pesquisas' in row)) {
        throw new Error('Selecione o Excel de fechamento mensal exportado pelo Dash de Promotores.');
    }
    if (key(sourcePeriod) !== key(period)) {
        throw new Error('O Excel é de ' + sourcePeriod + '. Selecione o arquivo de ' + period + '.');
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
