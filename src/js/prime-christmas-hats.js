/* Seasonal title hats. Only wrap the first textual letter, preserving text and existing event handlers. */
(() => {
    const root=document.getElementById('app-layout');
    if (!root) return;
    const selector='h1,h2,h3,h4';
    const mark='evo-santa-letter';
    const isSeason=()=>document.documentElement.hasAttribute('data-prime-christmas');
    const pending=new Set();
    let frame=0;
    function isTitle(h) {
        return h?.matches(selector) && root.contains(h) && !h.closest('table, [role="dialog"]') &&
            !(/(?:-kpi$|^lp-kpi-|^innovations-month-top-coverage-title$)/.test(h.id));
    }
    function decorate(h) {
        if (!isSeason() || !isTitle(h) || h.querySelector('.'+mark)) return;
        if (!/^\s*\p{L}/u.test(h.textContent)) return; // numerical KPI values are not titles
        const walker=document.createTreeWalker(h,NodeFilter.SHOW_TEXT);
        let n;
        while ((n=walker.nextNode())) {
            if (n.parentElement?.closest('svg, [aria-hidden="true"]')) continue;
            const m=n.data.match(/\p{L}/u);
            if (!m) continue;
            // A direct text node inside a flex/grid heading is one anonymous item.
            // Keep it as one item so its gap/alignment cannot split the word.
            const layout=getComputedStyle(n.parentElement).display;
            if (layout==='flex' || layout==='inline-flex' || layout==='grid' || layout==='inline-grid') {
                const holder=document.createElement('span');
                holder.className='evo-santa-text';
                n.replaceWith(holder);
                holder.append(n);
            }
            const letter=n.splitText(m.index);
            letter.splitText(m[0].length);
            const span=document.createElement('span');
            span.className=mark;
            letter.replaceWith(span);
            span.append(letter);
            return;
        }
    }
    function enqueue(h) {
        if (!isTitle(h)) return;
        pending.add(h);
        if (!frame) frame=requestAnimationFrame(()=>{
            frame=0;
            for (const item of pending) decorate(item);
            pending.clear();
        });
    }
    const observer=new MutationObserver(changes=>{
        if (!isSeason()) return;
        for (const c of changes) {
            const parent=c.target.nodeType===Node.TEXT_NODE?c.target.parentElement:c.target;
            const heading=parent?.closest?.(selector);
            if (heading) enqueue(heading);
            for (const added of c.addedNodes) {
                if (added.nodeType!==Node.ELEMENT_NODE || added.matches('tr,td,tbody,svg')) continue;
                if (added.matches(selector)) enqueue(added);
                for (const h of added.querySelectorAll(selector)) enqueue(h);
            }
        }
    });
    observer.observe(root,{subtree:true,childList:true,characterData:true});
    function syncSeason() {
        if (isSeason()) root.querySelectorAll(selector).forEach(enqueue);
        else {
            pending.clear();
            for (const span of root.querySelectorAll('.'+mark)) {
                const parent=span.parentNode;
                span.replaceWith(...span.childNodes);
                parent?.normalize();
            }
            for (const holder of root.querySelectorAll('.evo-santa-text')) {
                const parent=holder.parentNode;
                holder.replaceWith(...holder.childNodes);
                parent?.normalize();
            }
        }
    }
    new MutationObserver(syncSeason).observe(document.documentElement,{attributes:true,attributeFilter:['data-prime-christmas']});
    syncSeason();
})();
