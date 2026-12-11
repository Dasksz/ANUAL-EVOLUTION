const desktopPreference = 'evolution.navigation.expanded';

export function installNavigationRail(doc = document, win = window) {
    const rail = doc.getElementById('side-menu');
    const toggle = doc.getElementById('hamburger-menu-btn');
    const scrim = doc.getElementById('side-menu-overlay');
    const layout = doc.getElementById('app-layout');
    const header = doc.getElementById('top-navbar');
    if (!rail || !toggle || !scrim || !layout) return;

    // A cached previous HTML build may load the newest app module.
    if (!rail.hasAttribute('data-evo-rail')) {
        const setDrawer = open => {
            rail.classList.toggle('translate-x-full', !open);
            scrim.classList.toggle('hidden', !open);
            scrim.classList.toggle('opacity-0', !open);
            doc.body.classList.toggle('side-menu-open', open);
        };
        toggle.addEventListener('click', () => setDrawer(true));
        doc.getElementById('close-side-menu-btn')?.addEventListener('click', () => setDrawer(false));
        scrim.addEventListener('click', () => setDrawer(false));
        rail.addEventListener('click', e => { if (e.target.closest('.side-nav-item')) setDrawer(false); });
        return;
    }

    const narrow = win.matchMedia('(max-width: 1023px)');
    let desktopExpanded = false;
    try { desktopExpanded = win.localStorage.getItem(desktopPreference) === '1'; } catch { /* storage disabled */ }
    let expanded = !narrow.matches && desktopExpanded;
    const isVisible = () => !layout.classList.contains('hidden');

    function draw() {
        if (narrow.matches && !isVisible()) expanded = false;
        const modal = expanded && narrow.matches && isVisible();
        const label = expanded ? 'Recolher menu' : 'Expandir menu';
        rail.hidden = !isVisible();
        doc.body.dataset.navExpanded = String(expanded);
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.setAttribute('aria-label', label);
        toggle.title = label;
        scrim.hidden = !modal;
        doc.body.classList.toggle('side-menu-open', modal);
        layout.inert = modal;
        if (header) header.inert = modal;
        if (modal) {
            rail.setAttribute('role', 'dialog');
            rail.setAttribute('aria-modal', 'true');
        } else {
            rail.removeAttribute('role');
            rail.removeAttribute('aria-modal');
        }
    }

    function setExpanded(next, persist = false) {
        expanded = next;
        if (persist && !narrow.matches) {
            desktopExpanded = expanded;
            try { win.localStorage.setItem(desktopPreference, expanded ? '1' : '0'); } catch { /* storage disabled */ }
        }
        draw();
    }

    toggle.addEventListener('click', () => setExpanded(!expanded, true));
    scrim.addEventListener('click', () => { setExpanded(false); toggle.focus(); });
    rail.addEventListener('click', event => {
        if (narrow.matches && expanded && event.target.closest('.side-nav-item')) setExpanded(false);
    });
    narrow.addEventListener('change', () => setExpanded(!narrow.matches && desktopExpanded));
    new win.MutationObserver(draw).observe(layout, { attributes: true, attributeFilter: ['class'] });

    doc.addEventListener('keydown', event => {
        if (!expanded || !isVisible() || event.defaultPrevented) return;
        if (event.key === 'Escape' && (narrow.matches || rail.contains(doc.activeElement))) {
            event.preventDefault();
            setExpanded(false, !narrow.matches);
            toggle.focus();
            return;
        }
        if (event.key === 'Tab' && narrow.matches) {
            const focusable = [...rail.querySelectorAll('button:not(:disabled), a[href]')].filter(el => el.getClientRects().length && el.tabIndex >= 0);
            const first = focusable[0], last = focusable.at(-1);
            if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
    });
    draw();
}
