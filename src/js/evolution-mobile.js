(() => {
    const header = document.getElementById('main-dashboard-header');
    if (!header) return;

    const phone = window.matchMedia('(max-width: 767px)');
    const toggle = document.getElementById('evo-mobile-filters-toggle');
    const count = document.getElementById('evo-mobile-filter-count');
    const filters = [...header.querySelectorAll('[data-evo-extra-filter]')];
    const badges = filters.map(filter => filter.querySelector('button[aria-haspopup="listbox"] > span')).filter(Boolean);
    const grid = header.querySelector('.evo-filter-grid');
    const chart = document.getElementById('evo-mobile-chart-scroll');
    const plot = document.getElementById('main-chartContainer');
    const month = document.getElementById('mes-filter');
    const summary = document.getElementById('monthly-summary-table');
    const summaryToggle = document.getElementById('evo-mobile-summary-toggle');
    const summaryScroll = document.getElementById('evo-monthly-summary-scroll');
    const summaryHint = document.getElementById('evo-mobile-summary-hint');
    let positionedMonth;

    function setFiltersOpen(open) {
        header.dataset.evoFiltersOpen = String(open);
        toggle.setAttribute('aria-expanded', String(open));
        toggle.firstElementChild.textContent = open ? 'Menos filtros' : 'Mais filtros';
    }
    function syncFilterCount() {
        const selected = badges.filter(span => {
            const label = span.textContent.trim();
            return label && !/^(todos|todas)$/i.test(label);
        }).length;
        count.hidden = !selected;
        count.textContent = selected || '';
        toggle.setAttribute('aria-label', [
            toggle.firstElementChild.textContent,
            selected ? `${selected} filtros adicionais ativos` : ''
        ].filter(Boolean).join(', '));
    }

    if (toggle && count) {
        toggle.hidden = false;
        header.dataset.evoMobileReady = 'true';
        setFiltersOpen(false);
        syncFilterCount();
        toggle.addEventListener('click', () => {
            setFiltersOpen(toggle.getAttribute('aria-expanded') !== 'true');
            syncFilterCount();
        });
        const filterObserver = new MutationObserver(syncFilterCount);
        badges.forEach(span => filterObserver.observe(span, { childList: true, characterData: true, subtree: true }));
    }

    function placeDropdowns() {
        if (!phone.matches || !grid || grid.clientWidth === 0) return;
        const gridBox = grid.getBoundingClientRect();
        const width = Math.min(gridBox.width, 284);
        grid.querySelectorAll('[id$="-dropdown"]').forEach(drop => {
            if (drop.parentElement.clientWidth === 0) return;
            const anchor = drop.parentElement.getBoundingClientRect();
            const left = Math.max(gridBox.left - anchor.left, Math.min(0, gridBox.right - anchor.left - width));
            drop.style.setProperty('--evo-mobile-dropdown-width', `${width}px`);
            drop.style.setProperty('--evo-mobile-dropdown-left', `${left}px`);
        });
    }
    if (grid) {
        if (window.ResizeObserver) new ResizeObserver(placeDropdowns).observe(grid);
        else window.addEventListener('resize', placeDropdowns);
        toggle?.addEventListener('click', placeDropdowns);
    }

    function syncSummary() {
        if (!summary || !summaryToggle || !summaryScroll || !summaryHint) return;
        const expanded = !summary.classList.contains('collapsed-table');
        summaryToggle.setAttribute('aria-expanded', String(expanded));
        summaryToggle.textContent = expanded ? 'Recolher resumo mensal' : 'Ver resumo mensal';
        summaryHint.hidden = !expanded;
        summaryScroll.dataset.evoMobileCollapsed = String(!expanded);
    }
    if (summary && summaryToggle) {
        summaryToggle.hidden = false;
        summaryToggle.addEventListener('click', () => {
            summary.classList.toggle('collapsed-table');
            syncSummary();
        });
        new MutationObserver(syncSummary).observe(summary, { attributes: true, attributeFilter: ['class'] });
        syncSummary();
    }

    function positionChart() {
        if (!phone.matches || !plot?.querySelector('canvas') || !chart?.clientWidth) return;
        const value = month?.value ?? '';
        if (positionedMonth === value) return;
        positionedMonth = value;
        const index = Number(value);
        chart.scrollLeft = value && Number.isInteger(index) && index >= 0 && index < 12
            ? Math.max(0, 150 + (plot.clientWidth - 150) * (index + .5) / 12 - chart.clientWidth / 2)
            : 0;
    }
    if (chart && plot) {
        new MutationObserver(positionChart).observe(plot, { childList: true });
        month?.addEventListener('change', positionChart);
    }

    function syncViewport() {
        document.querySelectorAll('[data-evo-scroll-label]').forEach(region => {
            if (phone.matches) {
                region.tabIndex = 0;
                region.setAttribute('role', 'region');
                region.setAttribute('aria-label', region.dataset.evoScrollLabel);
            } else {
                region.removeAttribute('tabindex');
                region.removeAttribute('role');
                region.removeAttribute('aria-label');
            }
        });
        positionedMonth = undefined;
        placeDropdowns();
        positionChart();
    }

    if (phone.addEventListener) phone.addEventListener('change', syncViewport);
    else phone.addListener(syncViewport);
    syncViewport();
})();
