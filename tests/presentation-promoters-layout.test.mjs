import test from 'node:test';
import assert from 'node:assert/strict';
import {addPromoterSlides, readPromoterClosing} from '../src/js/presentation-promoters.mjs';

class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.style = {}; this.events = {}; this.textContent = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute() {}
    addEventListener(name, listener) { this.events[name] = listener; }
    focus() {}
    querySelectorAll(tag) {
        return this.children.flatMap(node => typeof node === 'string' ? [] :
            [...(node.tag === tag ? [node] : []), ...node.querySelectorAll(tag)]);
    }
    text() { return this.textContent + this.children.map(child => typeof child === 'string' ? child : child.text()).join(' '); }
}
const record = (segment, branch, co, id, name, value, goal) => ({
    Segmento: segment, Filial: branch, 'Co-coordenador': co, 'Código co-coordenador': co,
    'Código promotor': id, Promotor: name, 'Meta faturamento (R$)': goal, 'Faturamento realizado (R$)': value,
    'Meta positivação': 10, 'Positivação realizada': 8, 'Meta volume': 100, 'Peso vendido (kg)': 80,
    'Bonificação (R$)': 12,
});
test('sales layout keeps the grouped metrics, live filters and Top 10 attainment', () => {
    globalThis.document = {createElement: tag => new Node(tag)};
    try {
        const data = [
            record('Geral PepsiCo', '05', 'Equipe A', '1', 'Ana', 120, 100),
            record('Geral PepsiCo', '08', 'Equipe B', '2', 'Bruno', 200, 200),
            record('Geral PepsiCo', '05', 'Equipe A', '3', 'Sem meta', 500, 0),
            record('Foods', '08', 'Equipe B', '2', 'Bruno', 100, 200),
        ];
        const sheets = {'Índice': [{Item: 'Período', Descrição: 'novembro de 2026'}],
            'Por filial': data, 'Por co-coordenador': data, 'Por promotor': data};
        const closing = readPromoterClosing({Sheets: sheets}, {utils: {sheet_to_json: sheet => sheet}}, 2026, 11);
        const slides = [];
        addPromoterSlides({before: slide => slides.push(slide)}, closing);
        assert.equal(slides.length, 4);
        assert.ok(slides.every(slide => slide.querySelectorAll('h2')[0].className === 'section-title'));
        assert.equal(slides[0].querySelectorAll('select').length, 5);
        assert.equal(slides[3].querySelectorAll('select').length, 4);
        for (const [index, slide] of slides.slice(0, 3).entries()) {
            const filters = slide.children.find(node => node.className?.startsWith('promoters-filters'));
            const chart = slide.querySelectorAll('section').find(node => node.className.includes('promoters-chart'));
            assert.equal(filters.querySelectorAll('select').length, 4);
            assert.deepEqual(chart.querySelectorAll('select').map(select => select.id), ['promoters-' + index + '-metric']);
        }

        assert.deepEqual(slides[0].querySelectorAll('thead')[0].querySelectorAll('th').map(th => th.text()),
            ['Filial', 'Faturamento', 'Positivação', 'Volume', 'Bonificação']);
        assert.match(slides[0].querySelectorAll('tbody')[0].text(), /Saldo:.*Meta volume:/);
        const ranking = () => slides[3].querySelectorAll('tbody')[0].querySelectorAll('tr');
        assert.equal(ranking().length, 2);
        assert.match(ranking()[0].text(), /Ana.*120%/);
        assert.match(ranking()[1].text(), /Bruno.*100%/);
        assert.equal(slides[3].querySelectorAll('table').length, 1);
        const filter = (index, value) => {
            const select = slides[0].querySelectorAll('select')[index];
            select.value = value;
            select.events.change();
        };
        filter(0, 'Foods');
        assert.equal(slides[3].querySelectorAll('select')[0].value, 'Foods');
        assert.equal(ranking().length, 1);
        assert.match(ranking()[0].text(), /Bruno.*50%/);
        filter(4, 'positive');
        assert.equal(slides[1].querySelectorAll('select')[4].value, 'positive');
        assert.match(slides[0].querySelectorAll('h3').map(title => title.text()).join(' '), /Positivação · maiores realizados/);
    } finally {
        delete globalThis.document;
    }
});
