const money = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
const monthFormat = new Intl.DateTimeFormat('pt-BR', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const dateFormat = new Intl.DateTimeFormat('pt-BR', {timeZone: 'UTC'});
const currency = cents => money.format(cents / 100);
const axisNumber = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 2});
const axisCurrency = cents => {
    const reais = cents / 100;
    if (Math.abs(reais) >= 1_000_000) return axisNumber.format(reais / 1_000_000) + 'M';
    if (Math.abs(reais) >= 1_000) return axisNumber.format(reais / 1_000) + 'K';
    return axisNumber.format(reais);
};
const normalized = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
const dateOf = value => new Date(value + 'T00:00:00Z');
const monthLabel = value => monthFormat.format(dateOf(value + '-01'));
const total = rows => rows.reduce((sum, row) => sum + row.amount, 0);

const expenseIcons = {
    "calendar": "M5 6h14v14H5zM8 3v6m8-6v6M5 11h14",
    "person": "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-14a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
    "team": "M3 20v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2m5 0v-2a4 4 0 0 0-3-4m-4-7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm3-4a4 4 0 0 1 0 8",
    "pin": "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
    "tag": "M3 4h8l10 10-7 7L3 10V4zm4 4h.01",
    "wallet": "M4 7h16v13H4zM4 7V4h13v3m3 5h-5v4h5",
    "bar": "M4 4v16h16M8 8h9M8 12h12M8 16h6",
    "pie": "M12 3v9h9M10 4a8 8 0 1 0 10 10"
};
const surface = 'bg-[#151419]/80 border border-white/10 rounded-xl shadow-lg';
const chartColors = {current: '#E94356', comparison: '#6488B3', extra: '#8DE4E1', text: '#cbd5e1', grid: 'rgba(148, 163, 184, 0.18)'};

function panelIcon(name, green = false) {
    const badge = field('span', 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ' + (green ? 'bg-emerald-500/15 text-emerald-300' : 'bg-orange-500/10 text-orange-400'));
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="' + expenseIcons[name] + '"/></svg>';
    return badge;
}

export function previousExpenseMonth(month) {
    const date = dateOf(month + '-01');
    date.setUTCMonth(date.getUTCMonth() - 1);
    return date.toISOString().slice(0, 7);
}

export function expenseGroups(current, previous, key, missing) {
    const groups = new Map();
    [current, previous].forEach((rows, index) => {
        for (const row of rows) {
            const label = row[key] || missing;
            const id = normalized(label);
            if (!groups.has(id)) groups.set(id, {label, current: 0, previous: 0});
            groups.get(id)[index === 0 ? 'current' : 'previous'] += row.amount;
        }
    });
    return [...groups.values()].sort((a, b) => b.current - a.current || b.previous - a.previous || a.label.localeCompare(b.label, 'pt-BR'));
}

function field(tag, className, content) {
    const node = document.createElement(tag);
    node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
}

export async function requestExpenseSync(client, {
    signal,
    intervalMs = 5000,
    // O servidor pode aguardar 5 minutos na fila e mais 8 em execução.
    maxWaitMs = 14 * 60 * 1000,
    clock = Date.now,
    report = () => {},
} = {}) {
    const deadline = clock() + maxWaitMs;
    async function rpc(name, args) {
        signal?.throwIfAborted();
        const op = client.rpc(name, args);
        const {data, error} = await (signal && typeof op.abortSignal === 'function' ? op.abortSignal(signal) : op);
        signal?.throwIfAborted();
        if (error) throw error;
        return data;
    }
    const job = await rpc('request_evolution_expense_sync');
    if (!job?.id) throw new Error('Pedido de sincronização não confirmado.');
    let state = job.status;
    while (state === 'queued' || state === 'running') {
        if (clock() >= deadline) return 'pending';
        report(state);
        await new Promise(resolve => setTimeout(resolve, intervalMs));
        state = await rpc('get_evolution_expense_sync', {p_id: job.id});
    }
    if (state === 'failed') throw Object.assign(new Error('A rotina não concluiu a sincronização.'), {code:'EXPENSE_SYNC_FAILED'});
    if (state !== 'done') throw Object.assign(new Error('O pedido não está mais disponível para acompanhamento.'), {code:'EXPENSE_SYNC_UNAVAILABLE'});
    return state;
}

export function createExpensePanel({root, client}) {
    const month = root.querySelector('[data-expense-month]');
    const status = root.querySelector('[data-expense-status]');
    const download = root.querySelector('[data-expense-download]');
    const refresh = root.querySelector('[data-expense-refresh]');
    const filters = root.querySelector('[data-expense-filters]');
    const results = root.querySelector('[data-expense-results]');
    const summary = root.querySelector('[data-expense-summary]');
    const chartsRoot = root.querySelector('[data-expense-charts]');
    const table = root.querySelector('tbody');
    const more = root.querySelector('[data-expense-more]');
    const selections = {supervisor: new Set(), coordenador: new Set(), gerente: new Set(), city: new Set(), category: new Set()};
    let entries = [];
    let cardBalance = null;
    let cardBalances = [];
    let charts = [];
    let syncedAt = '';
    let request = 0;
    let manualSync;
    let limit = 100;

    function clearCharts() {
        charts.forEach(chart => chart.destroy());
        charts = [];
        chartsRoot.replaceChildren();
    }

    function renderOptions(key, options, label) {
        const host = filters.querySelector('[data-expense-filter="' + key + '"]');
        const selected = selections[key];
        const unique = new Map(options.map(option => [normalized(option), option]));
        for (const value of selected) if (!unique.has(value)) selected.delete(value);
        const heading = host.querySelector('[data-expense-filter-label]');
        heading.textContent = label + (selected.size ? ' (' + selected.size + ')' : '');
        const list = host.querySelector('div');
        list.replaceChildren();
        for (const [id, display] of [...unique].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))) {
            const item = field('label', 'flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer hover:bg-white/10');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'accent-orange-500';
            input.checked = selected.has(id);
            input.addEventListener('change', () => {
                if (input.checked) selected.add(id);
                else selected.delete(id);
                heading.textContent = label + (selected.size ? ' (' + selected.size + ')' : '');
                limit = 100;
                render();
            });
            item.append(input, document.createTextNode(display));
            list.append(item);
        }
        if (!unique.size) list.textContent = 'Sem opções no período.';
    }

    function selectedRows(period) {
        const hasPersonFilter = selections.supervisor.size || selections.coordenador.size || selections.gerente.size;
        return entries.filter(row => {
            const group = normalized(row.role).split(/\s+/)[0];
            return row.date.startsWith(period) &&
                (!hasPersonFilter || selections[group]?.has(normalized(row.person))) &&
                (!selections.city.size || selections.city.has(normalized(row.city || 'Sem cidade'))) &&
                (!selections.category.size || selections.category.has(normalized(row.category || 'Sem categoria')));
        });
    }

    function chartCard(title, height, icon) {
        const card = field('article', surface + ' p-4 sm:p-5 min-w-0');
        const heading = field('h3', 'flex items-center gap-2 font-bold text-white mb-4');
        heading.append(panelIcon(icon), document.createTextNode(title));
        card.append(heading);
        const viewport = field('div', 'overflow-auto max-h-[26rem]');
        const area = field('div', 'relative');
        area.style.height = height + 'px';
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', title);
        canvas.setAttribute('role', 'img');
        area.append(canvas);
        viewport.append(area);
        card.append(viewport);
        chartsRoot.append(card);
        return {card, canvas, viewport};
    }

    function bar(title, data, period, previous, vertical = false) {
        const {canvas, viewport} = chartCard(title, vertical ? 240 : Math.max(180, 58 + data.length * 34), 'bar');
        if (!data.length || !window.Chart) {
            viewport.replaceWith(field('p', 'text-slate-400 text-sm', data.length ? 'Gráfico indisponível.' : 'Sem gastos no recorte.'));
            return;
        }
        if (vertical) canvas.parentElement.style.minWidth = (52 + data.length * 72) + 'px';
        const categoryAxis = {grid: {display: false}, ticks: {color: chartColors.text, font: {size: 10}, autoSkip: false}};
        const valueAxis = {beginAtZero: true, grid: {color: chartColors.grid}, ticks: {color: chartColors.text, font: {size: 10}, maxTicksLimit: 9, callback: axisCurrency}};
        charts.push(new window.Chart(canvas, {
            type: 'bar',
            data: {
                labels: data.map(row => row.label),
                datasets: [
                    {label: monthLabel(period), data: data.map(row => row.current), backgroundColor: chartColors.current, borderRadius: 3},
                    {label: monthLabel(previous), data: data.map(row => row.previous), backgroundColor: chartColors.comparison, borderRadius: 3},
                ],
            },
            options: {
                indexAxis: vertical ? 'x' : 'y', responsive: true, maintainAspectRatio: false,
                color: chartColors.text,
                font: {family: 'Inter, sans-serif'},
                plugins: {legend: {labels: {color: chartColors.text, usePointStyle: true}}, datalabels: {display: false}, tooltip: {callbacks: {label: item => item.dataset.label + ': ' + currency(vertical ? item.parsed.y : item.parsed.x)}}},
                scales: vertical ? {x: categoryAxis, y: valueAxis} : {x: valueAxis, y: categoryAxis},
            },
        }));
    }

    function pie(period, rows) {
        const {canvas, viewport} = chartCard('iFood × Extra · ' + monthLabel(period), 210, 'pie');
        const totals = ['ifood', 'extra'].map(type => total(rows.filter(row => normalized(row.type) === type)));
        if (!totals.some(value => value > 0) || !window.Chart) {
            viewport.replaceWith(field('p', 'text-slate-400 text-sm', window.Chart ? 'Sem gastos iFood ou Extra no recorte.' : 'Gráfico indisponível.'));
            return;
        }
        charts.push(new window.Chart(canvas, {
            type: 'pie',
            data: {labels: ['iFood', 'Extra'], datasets: [{data: totals, backgroundColor: [chartColors.current, chartColors.extra], borderColor: '#101C30', borderWidth: 2}]},
            options: {
                responsive: true, maintainAspectRatio: false,
                color: chartColors.text,
                font: {family: 'Inter, sans-serif'},
                plugins: {legend: {labels: {color: chartColors.text, usePointStyle: true}}, datalabels: {display: false}, tooltip: {callbacks: {label: item => item.label + ': ' + currency(item.raw)}}},
            },
        }));
    }

    function expenseCandles() {
        const periods = ['2026-09', '2026-10', '2026-11'];
        const {card, canvas, viewport} = chartCard('Evolução dos gastos · set–nov 2026', 210, 'bar');
        const totals = periods.map(period => {
            const rows = selectedRows(period);
            return rows.length ? total(rows) : null;
        });
        const caption = field('p', 'mt-3 text-xs text-slate-400',
            'A altura de cada vela mostra o total gasto no mês.');
        card.append(caption);
        if (totals.every(value => value === null) || !window.Chart) {
            viewport.replaceWith(field('p', 'text-slate-400 text-sm',
                window.Chart ? 'Sem gastos no recorte.' : 'Gráfico indisponível.'));
            return;
        }

        charts.push(new window.Chart(canvas, {
            type: 'bar',
            data: {
                labels: ['Setembro', 'Outubro', 'Novembro'],
                datasets: [{
                    data: totals,
                    base: 0,
                    backgroundColor: chartColors.current,
                    barThickness: 24,
                    minBarLength: 3,
                }],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                font: {family: 'Inter, sans-serif'},
                plugins: {
                    legend: {display: false},
                    datalabels: {display: false},
                    tooltip: {callbacks: {label: item => {
                        const after = item.raw;
                        const before = totals[item.dataIndex - 1];
                        const lines = ['Total do mês: ' + currency(after)];
                        if (before != null) {
                            lines.push('Mês anterior: ' + currency(before), 'Variação: ' + currency(after - before));
                        }
                        return lines;
                    }}},
                },
                scales: {
                    x: {grid: {display: false}, ticks: {color: chartColors.text}},
                    y: {beginAtZero: true, grid: {color: chartColors.grid}, ticks: {color: chartColors.text, font: {size: 10}, maxTicksLimit: 9, callback: axisCurrency}},
                },
            },
        }));
    }

    function tableRows(current) {
        table.replaceChildren();
        const rows = [...current].sort((a, b) => b.date.localeCompare(a.date));
        for (const item of rows.slice(0, limit)) {
            const row = field('tr', item.reimbursed ? 'border-t border-white/10 text-slate-400 bg-white/[0.02]' : 'border-t border-white/10 hover:bg-white/5');
            const values = [dateFormat.format(dateOf(item.date)), item.person, item.category, item.description, item.city];
            for (const value of values) row.append(field('td', 'px-3 py-2', value || '—'));
            const amount = field('td', 'px-3 py-2 whitespace-nowrap text-right tabular-nums');
            if (item.reimbursed) amount.append(field('strong', 'font-bold', 'REEMBOLSADO'));
            else amount.textContent = currency(item.amount);
            row.append(amount);
            table.append(row);
        }
        if (!rows.length) {
            const row = document.createElement('tr');
            const cell = field('td', 'py-6 text-center text-slate-400', 'Nenhum lançamento para os filtros selecionados.');
            cell.colSpan = 6;
            row.append(cell);
            table.append(row);
        }
        more.hidden = rows.length <= limit;
    }

    function render() {
        const period = month.value;
        if (!period) return;
        const previous = previousExpenseMonth(period);
        const current = selectedRows(period);
        const prior = selectedRows(previous);
        const people = expenseGroups(current, prior, 'person', 'Sem pessoa');
        const cities = expenseGroups(current, prior, 'city', 'Sem cidade');
        const categories = expenseGroups(current, prior, 'category', 'Sem categoria');
        const leading = (items, missing) => {
            const item = items.find(group => group.current !== 0 && group.label !== missing);
            return item ? item.label + ' · ' + currency(item.current) : '—';
        };
        const comparison = total(prior) ? new Intl.NumberFormat('pt-BR', {style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero'}).format(total(current) / total(prior) - 1) : '—';
        const selectedPeople = new Set([...selections.supervisor, ...selections.coordenador, ...selections.gerente]);
        const matchingBalances = cardBalances.filter(row => selectedPeople.has(normalized(row.person)));
        const visibleBalance = selectedPeople.size
            ? (matchingBalances.length ? total(matchingBalances) : null)
            : cardBalance;
        const scopedBalances = selectedPeople.size ? matchingBalances : cardBalances;
        const initialBalance = scopedBalances.length && scopedBalances.every(row => Number.isSafeInteger(row.initialCents))
            ? scopedBalances.reduce((sum, row) => sum + row.initialCents, 0)
            : null;
        const consumed = initialBalance > 0 && visibleBalance !== null
            ? new Intl.NumberFormat('pt-BR', {style: 'percent', maximumFractionDigits: 2})
                .format((initialBalance - visibleBalance) / initialBalance)
            : null;
        const balanceLabel = selectedPeople.size ? 'Saldo dos cartões selecionados' : 'Saldo total dos cartões iFood';
        const cards = [
            ['wallet', 'Saldo atual', visibleBalance === null ? '—' : currency(visibleBalance), balanceLabel],
            ['wallet', 'Gasto no mês', currency(total(current)), comparison + ' vs. ' + monthLabel(previous)],
            ['calendar', 'Gasto no mês anterior', currency(total(prior)), monthLabel(previous)],
            ['person', 'Pessoa com maior gasto', leading(people)],
            ['team', 'Setor com maior gasto', leading(expenseGroups(current.map(row => ({...row, sector: normalized(row.role).startsWith('gerente') ? 'Gerência' : normalized(row.role).includes('merchandising') ? 'Merchandising' : 'Comercial'})), [], 'sector', 'Sem setor'))],
            ['pin', 'Cidade com maior gasto', leading(cities, 'Sem cidade')],
            ['tag', 'Categoria com maior gasto', leading(categories, 'Sem categoria')],
        ];
        summary.replaceChildren();
        for (const [icon, label, value, detail] of cards) {
            const isBalance = label === 'Saldo atual';
            const compact = icon === 'calendar' || icon === 'person';
            const card = field('div', surface + ' min-w-0' + (compact ? ' p-3' : ' p-4') + (isBalance ? ' border-emerald-500/40' : ''));
            const heading = field('div', 'flex items-center gap-2');
            heading.append(panelIcon(icon, isBalance), field('p', 'text-[11px] uppercase tracking-wider font-bold ' + (isBalance ? 'text-emerald-300' : 'text-slate-300'), label));
            const totalStyle = isBalance ? ' text-emerald-300 text-xl' : icon === 'wallet' ? ' text-orange-400 text-xl' : compact ? ' text-white text-base' : ' text-white text-lg';
            card.append(heading, field('p', 'mt-3 break-words font-bold tabular-nums' + totalStyle, value));
            if (isBalance) {
                const initialText = 'Saldo inicial: ' + (initialBalance === null ? '—' : currency(initialBalance));
                const line = field('p', 'mt-1 text-xs font-semibold text-emerald-300', initialText);
                if (consumed !== null) line.append(document.createTextNode(' · ' + consumed + ' consumido'));
                card.append(line);
            }
            if (detail) card.append(field('p', 'text-xs mt-1 text-slate-400', detail));
            summary.append(card);
        }
        clearCharts();
        expenseCandles();
        bar('Gastos por pessoa', people, period, previous);
        bar('Gastos por categoria', categories, period, previous);
        bar('Gastos por cidade', cities, period, previous, true);
        bar('Gastos por estabelecimento', expenseGroups(current, prior, 'merchant', 'Sem estabelecimento'), period, previous);
        pie(period, current);
        tableRows(current);
        download.disabled = !current.length;
    }

    async function downloadClosing() {
        const rows = selectedRows(month.value).sort((a, b) => a.date.localeCompare(b.date) || a.person.localeCompare(b.person, 'pt-BR'));
        if (!rows.length) return;
        const {jsPDF} = window.jspdf;
        const doc = new jsPDF();
        const categories = ['alimentacao', 'combustivel', 'transporte', 'material'];
        const accumulated = total(rows);
        const formatDate = row => dateFormat.format(dateOf(row.date));
        const tableStyle = {
            styles: {fontSize: 8, cellPadding: 2.5},
            headStyles: {fillColor: [194, 65, 12]},
        };

        doc.setFontSize(17);
        doc.text('Fechamento de gastos', 14, 18);
        doc.setFontSize(10);
        doc.text(monthLabel(month.value) + ' · ' + rows.length + ' lançamentos no recorte', 14, 25);
        doc.autoTable({
            ...tableStyle,
            startY: 30,
            head: [['Data', 'Nome', 'Alimentação', 'Combustível', 'Transporte', 'Material', 'Outros', 'Total']],
            body: rows.map(row => {
                const category = normalized(row.category);
                const index = categories.indexOf(category);
                const bucket = index === -1 ? categories.length : index;
                return [formatDate(row), row.person, ...Array.from({length: 5}, (_, column) =>
                    column === bucket ? currency(row.amount) : '—'), currency(row.amount)];
            }),
            foot: [[{content: 'Total acumulado', colSpan: 7}, currency(accumulated)]],
            showFoot: 'lastPage',
            footStyles: {fillColor: [51, 65, 85]},
        });

        doc.addPage();
        doc.setFontSize(15);
        doc.text('Lista de lançamentos', 14, 18);
        doc.setFontSize(9);
        doc.text('Os comprovantes seguem a numeração dos lançamentos.', 14, 25);
        doc.autoTable({
            ...tableStyle,
            startY: 30,
            head: [['Nº', 'Data', 'Nome', 'Categoria', 'Estabelecimento / descrição', 'Cidade', 'Valor']],
            body: rows.map((row, index) => [
                index + 1, formatDate(row), row.person, row.category || '—',
                [row.merchant, row.description].filter(Boolean).join(' · ') || '—',
                row.city || '—', currency(row.amount) + (row.reimbursed ? ' (reembolsado)' : ''),
            ]),
        });
        const filename = 'Fechamento_de_Gastos_' + month.value + '.pdf';
        const {PDFDocument, StandardFonts} = window.PDFLib;
        const result = await PDFDocument.load(doc.output('arraybuffer'));
        const font = await result.embedFont(StandardFonts.Helvetica);
        const missing = [];
        for (const [index, row] of rows.entries()) {
            if (!row.receiptPath) { missing.push(index + 1); continue; }
            try {
                const {data, error} = await client.storage.from('evolution-expense-receipts').download(row.receiptPath);
                if (error || !data) throw error || new Error('Comprovante indisponível');
                const bytes = await data.arrayBuffer();
                if (row.receiptPath.endsWith('.pdf')) {
                    const receipt = await PDFDocument.load(bytes);
                    const pages = await result.copyPages(receipt, receipt.getPageIndices());
                    const cover = result.addPage();
                    cover.drawText('Comprovante do lançamento ' + (index + 1), {x: 42, y: 790, size: 14, font});
                    pages.forEach(page => result.addPage(page));
                } else {
                    const image = row.receiptPath.endsWith('.png') ? await result.embedPng(bytes) : await result.embedJpg(bytes);
                    const page = result.addPage();
                    const {width, height} = page.getSize();
                    const scale = Math.min((width - 84) / image.width, (height - 118) / image.height, 1);
                    page.drawText('Comprovante do lançamento ' + (index + 1), {x: 42, y: height - 42, size: 14, font});
                    page.drawImage(image, {x: 42, y: height - 72 - image.height * scale, width: image.width * scale, height: image.height * scale});
                }
            } catch (error) {
                console.warn('Não foi possível incorporar o comprovante do lançamento', index + 1, error);
                missing.push(index + 1);
            }
        }
        if (missing.length) {
            let page = result.addPage();
            let y = 790;
            page.drawText('Lançamentos sem comprovante incorporado', {x: 42, y, size: 14, font});
            y -= 25;
            for (let index = 0; index < missing.length; index += 18) {
                if (y < 45) { page = result.addPage(); y = 790; }
                page.drawText(missing.slice(index, index + 18).join(', '), {x: 42, y, size: 10, font});
                y -= 18;
            }
        }
        const url = URL.createObjectURL(new Blob([await result.save()], {type: 'application/pdf'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }

    function updatePeriod() {
        const periods = [month.value, previousExpenseMonth(month.value)];
        const visible = entries.filter(row => periods.includes(row.date.slice(0, 7)));
        renderOptions('supervisor', visible.filter(row => normalized(row.role).startsWith('supervisor')).map(row => row.person), 'Supervisores');
        renderOptions('coordenador', visible.filter(row => normalized(row.role).startsWith('coordenador')).map(row => row.person), 'Coordenadores');
        renderOptions('gerente', visible.filter(row => normalized(row.role).startsWith('gerente')).map(row => row.person), 'Gerentes');
        renderOptions('city', visible.map(row => row.city || 'Sem cidade'), 'Cidades');
        renderOptions('category', visible.map(row => row.category || 'Sem categoria'), 'Categorias');
        limit = 100;
        render();
    }

    async function activate({fromSync = false} = {}) {
        if (manualSync && !fromSync) return;
        const id = ++request;
        refresh.disabled = true;
        status.textContent = 'Carregando gastos…';
        try {
            const {data, error} = await client.from('evolution_expense_snapshot').select('entries,synced_at,card_balance_cents,card_balances').eq('singleton', true).maybeSingle();
            if (id !== request) return;
            if (error) throw error;
            if (!data) {
                results.hidden = true;
                filters.hidden = true;
                status.textContent = 'Nenhuma carga de gastos disponível.';
                return;
            }
            entries = data.entries;
            cardBalances = Array.isArray(data.card_balances)
                ? data.card_balances.filter(row => typeof row?.person === 'string' && Number.isSafeInteger(row.cents))
                    .map(row => ({person: row.person, amount: row.cents, initialCents: row.initialCents}))
                : [];
            cardBalance = Number.isSafeInteger(data.card_balance_cents) ? data.card_balance_cents : null;
            syncedAt = new Date(data.synced_at).toLocaleString('pt-BR', {timeZone: 'America/Bahia'});
            const currentMonth = new Intl.DateTimeFormat('sv-SE', {year: 'numeric', month: '2-digit', timeZone: 'America/Bahia'}).format(new Date());
            const previousSelection = month.value || currentMonth;
            const periods = [...new Set([currentMonth, ...entries.map(row => row.date.slice(0, 7))])].sort().reverse();
            month.replaceChildren(...periods.map(period => new Option(monthLabel(period), period)));
            month.value = periods.includes(previousSelection) ? previousSelection : currentMonth;
            status.textContent = (fromSync ? 'Sincronização concluída em ' : 'Última alteração sincronizada em ') + syncedAt;
            results.hidden = false;
            filters.hidden = false;
            updatePeriod();
        } catch (error) {
            if (id !== request) return;
            console.error('Erro ao carregar gastos', error);
            status.textContent = (fromSync ? 'Planilha sincronizada, mas não foi possível recarregar o painel.' : 'Não foi possível atualizar os gastos.') + (syncedAt ? ' Dados exibidos de ' + syncedAt + '.' : '');
        } finally {
            if (id === request && !manualSync) refresh.disabled = false;
        }
    }

    async function syncNow() {
        if (manualSync || refresh.disabled) return;
        const controller = new AbortController();
        manualSync = controller;
        refresh.disabled = true;
        refresh.setAttribute('aria-busy', 'true');
        const id = ++request;
        status.textContent = 'Solicitando sincronização com a planilha…';
        try {
            const outcome = await requestExpenseSync(client, {
                signal: controller.signal,
                report: state => {
                    if (id !== request) return;
                    status.textContent = state === 'running'
                        ? 'Sincronizando lançamentos, saldos e comprovantes…'
                        : 'Pedido recebido. Aguardando o início da sincronização…';
                },
            });
            if (id !== request) return;
            if (outcome === 'pending') {
                status.textContent = 'O servidor não confirmou o fim da sincronização. Você pode tentar atualizar novamente.'
                    + (syncedAt ? ' Dados exibidos de ' + syncedAt + '.' : '');
                return;
            }
            await activate({fromSync: true});
        } catch (error) {
            if (id !== request) return;
            console.error('Erro na sincronização manual de gastos', error);
            const message = error?.code === 'EXPENSE_SYNC_FAILED'
                ? 'A sincronização não terminou no servidor. Clique em Atualizar painel para tentar novamente.'
                : error?.code === '42501'
                    ? 'Sua sessão não tem permissão para sincronizar. Entre novamente se seu acesso foi alterado.'
                    : 'Não foi possível confirmar a sincronização com a planilha.';
            status.textContent = message
                + (syncedAt ? ' Dados exibidos de ' + syncedAt + '.' : '');
        } finally {
            if (manualSync === controller) {
                manualSync = null;
                refresh.disabled = false;
                refresh.removeAttribute('aria-busy');
            }
        }
    }

    function deactivate() {
        request++;
        manualSync?.abort();
        manualSync = null;
        refresh.removeAttribute('aria-busy');
        download.disabled = true;
        clearCharts();
        entries = [];
        cardBalance = null;
        cardBalances = [];
        syncedAt = '';
        results.hidden = true;
        filters.hidden = true;
        table.replaceChildren();
        summary.replaceChildren();
    }

    month.addEventListener('change', updatePeriod);
    download.addEventListener('click', async () => {
        download.disabled = true;
        try {
            await downloadClosing();
        } catch (error) {
            console.error('Erro ao exportar fechamento', error);
            window.alert('Não foi possível gerar o fechamento. Tente novamente.');
        } finally {
            download.disabled = !selectedRows(month.value).length;
        }
    });
    refresh.addEventListener('click', syncNow);
    more.addEventListener('click', () => {
        limit += 100;
        tableRows(selectedRows(month.value));
    });
    root.querySelector('[data-expense-clear]').addEventListener('click', () => {
        Object.values(selections).forEach(selection => selection.clear());
        updatePeriod();
    });
    return {activate, deactivate};
}
