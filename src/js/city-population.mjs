const whole = new Intl.NumberFormat('pt-BR');
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const collator = new Intl.Collator('pt-BR');

export function cityPopulationRows(rows) {
    return (Array.isArray(rows) ? rows : []).map(row => {
        const population = Number(row.populacao);
        const revenue = Number(row.faturamento);
        return {
            city: row.cidade,
            population: Number.isInteger(population) && population > 0 ? population : null,
            revenue: Number.isFinite(revenue) ? revenue : 0,
            ratio: Number.isInteger(population) && population > 0 && Number.isFinite(revenue) ? revenue / population : null,
            sellers: Array.isArray(row.vendedores) ? row.vendedores.filter(x => typeof x === 'string' && x.trim()).join(', ') : '',
        };
    }).sort((a,b) => {
        if (a.ratio === null || b.ratio === null) {
            if (a.ratio === b.ratio) return collator.compare(a.city, b.city);
            return a.ratio === null ? 1 : -1;
        }
        return b.ratio - a.ratio || b.revenue - a.revenue || collator.compare(a.city, b.city);
    });
}

export function createCityPopulationTable({ root, loadRows }) {
    if (!root) return { setFilters() {} };
    const body = root.querySelector('tbody');
    const status = root.querySelector('[role="status"]');
    const source = root.querySelector('[data-city-population-source]');
    let filters, seq = 0, loaded = false;
    function render(payload) {
        const rows = cityPopulationRows(payload.rows);
        body.replaceChildren();
        status.textContent = rows.length ? '' : 'Nenhuma cidade para os filtros selecionados.';
        const year = Number(payload.population_year);
        source.textContent = 'População: estimativa municipal do IBGE' + (Number.isInteger(year) && year > 0 ? ' (' + year + ')' : '') + '. O faturamento respeita os filtros da Visão Geral.';
        if (year === 2026) {
            source.append(' Referência: 01/07/2026. ');
            const link = document.createElement('a');
            link.href = 'https://ftp.ibge.gov.br/Estimativas_de_Populacao/Estimativas_2026/POP2026_20261029.pdf';
            link.textContent = 'Fonte oficial';
            link.className = 'underline';
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            source.append(link);
        }
        const frag = document.createDocumentFragment();
        rows.forEach((row, idx) => {
            const tr = document.createElement('tr');
            const top = idx < 3 && row.ratio > 0;
            if (top) tr.className = 'bg-red-500/10';
            const fields = [
                { value: top ? (idx + 1) + 'º · ' + row.city : row.city, header: true },
                { value: row.population === null ? '—' : whole.format(row.population), numeric: true },
                { value: currency.format(row.revenue), numeric: true },
                { value: row.ratio === null ? '—' : currency.format(row.ratio), numeric: true, ratio: true },
                { value: row.sellers || '—' },
            ];
            fields.forEach(field => {
                const cell = document.createElement(field.header ? 'th' : 'td');
                if (field.header) cell.scope = 'row';
                cell.className = 'px-3 py-2 ' + (field.numeric ? 'text-right whitespace-nowrap tabular-nums' : 'text-left') + (field.ratio || field.header ? ' font-semibold' : '') + (top && field.ratio ? ' text-red-300' : '');
                cell.textContent = field.value;
                tr.append(cell);
            });
            frag.append(tr);
        });
        body.append(frag);
    }
    let pending = false;
    async function open() {
        if (!root.open || filters === undefined || loaded || pending) return;
        const mine = ++seq;
        pending = true;
        status.textContent = 'Carregando cidades…';
        try {
            const data = await loadRows(filters);
            if (mine !== seq) return;
            if (!data || !Array.isArray(data.rows)) throw new Error('Formato de dados inválido');
            render(data);
            loaded = true;
        } catch (error) {
            if (mine !== seq) return;
            status.textContent = 'Não foi possível carregar. Feche e abra a tabela para tentar novamente.';
            console.warn('Real x Habitante:', error);
        } finally { if (mine === seq) pending = false; }
    }
    root.addEventListener('toggle', () => { void open(); });
    return {
        setFilters(next) {
            ++seq;
            filters = next;
            loaded = false;
            pending = false;
            body.replaceChildren();
            source.textContent = '';
            status.textContent = '';
            void open();
        },
    };
}
