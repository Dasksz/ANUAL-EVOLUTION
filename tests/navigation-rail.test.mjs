import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installNavigationRail } from '../src/js/navigation-rail.mjs';

function fixture({ narrow = false, stored = null, loggedIn = true, legacy = false } = {}) {
    const classes = (...start) => {
        const set = new Set(start);
        return { contains: x => set.has(x), toggle(x, on) { on ? set.add(x) : set.delete(x); } };
    };
    const elem = (id, cls = classes()) => {
        const events = {}, attr = new Map();
        return {
            id, classList: cls, dataset: {}, hidden: false, inert: false,
            addEventListener: (s, fn) => { events[s] = fn; },
            emit: (s, event) => events[s]?.(event),
            setAttribute: (k,v) => attr.set(k,v), getAttribute: k => attr.get(k),
            removeAttribute: k => attr.delete(k)
        };
    };
    const rail = elem('side-menu', classes('translate-x-full'));
    rail.hasAttribute = name => name === 'data-evo-rail' && !legacy;
    rail.contains = () => true;
    const toggle = elem('hamburger-menu-btn');
    const scrim = elem('side-menu-overlay', classes('hidden','opacity-0'));
    const layout = elem('app-layout', classes(...(loggedIn ? [] : ['hidden'])));
    const header = elem('top-navbar'), close = elem('close-side-menu-btn'), body = elem('body');
    const elements = [rail,toggle,scrim,layout,header,close];
    const doc = {...elem('document'),body,activeElement:toggle,getElementById:id=>elements.find(x=>x.id===id)};
    toggle.focus = () => { doc.activeElement = toggle; };
    const mq = {...elem('mq'),matches:narrow};
    let storage = stored;
    let notify;
    const win = {
        matchMedia: () => mq,
        localStorage: {getItem: () => storage, setItem: (_,value) => {storage=value;}},
        MutationObserver: class { constructor(callback){notify=callback;} observe(){} },
    };
    installNavigationRail(doc,win);
    return {rail,toggle,scrim,layout,header,close,body,doc,mq,storage:()=>storage,notify};
}

test('desktop retains expansion across clicks and restores saved preference', () => {
    const a=fixture({stored:'1'});
    assert.equal(a.toggle.getAttribute('aria-expanded'),'true');
    a.rail.emit('click',{target:{closest:()=>true}});
    assert.equal(a.toggle.getAttribute('aria-expanded'),'true');
    a.toggle.emit('click');
    assert.equal(a.toggle.getAttribute('aria-expanded'),'false');
    assert.equal(a.storage(),'0');
    assert.equal(a.rail.hidden,false);
});

test('mobile opens over content and navigation retracts without hiding icons', () => {
    const a=fixture({narrow:true,stored:'1'});
    assert.equal(a.toggle.getAttribute('aria-expanded'),'false');
    a.toggle.emit('click');
    assert.equal(a.toggle.getAttribute('aria-expanded'),'true');
    assert.equal(a.layout.inert,true);
    assert.equal(a.header.inert,true);
    assert.equal(a.rail.getAttribute('aria-modal'),'true');
    assert.equal(a.scrim.hidden,false);
    a.rail.emit('click',{target:{closest:()=>true}});
    assert.equal(a.layout.inert,false);
    assert.equal(a.rail.hidden,false);
    assert.equal(a.toggle.getAttribute('aria-expanded'),'false');
    assert.equal(a.storage(),'1');
    a.mq.matches=false;a.mq.emit('change');
    assert.equal(a.toggle.getAttribute('aria-expanded'),'true');
    assert.equal(a.scrim.hidden,true);
});

test('sign-in state controls side rail visibility and mobile modal lock', () => {
    const a=fixture({narrow:true,loggedIn:false});
    assert.equal(a.rail.hidden,true);
    a.layout.classList.toggle('hidden',false);a.notify();
    a.toggle.emit('click');
    assert.equal(a.layout.inert,true);
    a.layout.classList.toggle('hidden',true);a.notify();
    assert.equal(a.rail.hidden,true);
    assert.equal(a.scrim.hidden,true);
    assert.equal(a.layout.inert,false);
});

test('cached legacy HTML keeps a usable navigation drawer', () => {
    const a=fixture({legacy:true});
    a.toggle.emit('click');
    assert.equal(a.rail.classList.contains('translate-x-full'),false);
    assert.equal(a.scrim.classList.contains('hidden'),false);
    a.close.emit('click');
    assert.equal(a.rail.classList.contains('translate-x-full'),true);
});

test('compact actions retain labels and icons; privileged Expenses stays hidden by default', () => {
    const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
    const rail=html.split('<aside id="side-menu"')[1].split('</aside>')[0];
    const links=[...rail.matchAll(/<(?:button|a) [^>]*aria-label="([^"]+)"[^>]*side-nav-item[^>]*>[\s\S]*?<\/\s*(?:button|a)>/g)];
    assert.equal(links.length,18);
    for (const link of links) {
        assert.match(link[0],/<svg\b/);
        assert.match(link[0],/class="evo-nav-label"/);
        assert.ok(link[0].includes('title="'+link[1]+'"'));
    }
    assert.match(rail,/id="nav-expenses-btn"[^>]*class="[^"]*\bhidden\b/);
});
