import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import ts from 'typescript';

async function fixture({ bindFails = false, disposeFails = false } = {}) {
    const slots = [], tasks = [], events = [], selectedPanels = []; let cursor = 0, effect;
    const makeNode = () => ({ style: {}, remove() { events.push(['remove', this]); } });
    const host = { ownerDocument: { createElement: makeNode }, attachShadow() { return this.shadowRoot = { children: [], append(...nodes) { this.children.push(...nodes); } }; } };
    const hostReact = {
        useRef(value) { return slots[cursor++] ??= { current: value }; },
        useLayoutEffect(fn) { effect = fn; },
        createElement(type, props) { props.ref.current = host; return { type, props }; },
    };
    const layout = { selectPanel(panelId) { selectedPanels.push(panelId); } };
    const ctx = { get(name) { return name === 'layout' ? layout : undefined; } };
    const imports = { mount(node, state, options, onClose) { events.push(['mount', node, options, onClose]); return () => { events.push(['dispose']); if (disposeFails) throw Error('dispose failed'); }; }, bindHostState(node, passed) { events.push(['bind', node, passed]); if (bindFails) throw Error('bind failed'); }, setVisible(node, visible) { events.push(['visible', visible]); } };
    const context = createContext({ queueMicrotask: fn => tasks.push(fn) });
    const code = ts.transpileModule(readFileSync(new URL('../src/dsh/panel.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const module = new SourceTextModule(code, { context });
    await module.link(name => { assert.equal(name, '../client'); return new SyntheticModule(Object.keys(imports), function () { for (const [key, value] of Object.entries(imports)) this.setExport(key, value); }, { context }); });
    await module.evaluate();
    const Panel = module.namespace.createHostPanel(ctx, hostReact, 'candidate css');
    return { host, events, selectedPanels, render() { cursor = 0; return Panel(); }, setup() { return effect(); }, flush() { for (const fn of tasks.splice(0)) fn(); } };
}

test('panel uses host hooks and an owned shadow root; replay retains candidate and final release removes it', async () => {
    const f = await fixture(); assert.equal(f.render().type, 'div');
    const cleanup = f.setup(); const nodes = f.host.shadowRoot.children;
    assert.equal(nodes[0].textContent, 'candidate css');
    assert.equal(f.events[0][0], 'mount'); assert.equal(f.events[0][2].page, 'app');
    cleanup(); const finalCleanup = f.setup(); f.flush();
    assert.equal(f.events.filter(row => row[0] === 'mount').length, 1);
    assert.equal(f.events.filter(row => row[0] === 'dispose').length, 0);
    finalCleanup(); f.flush();
    assert.equal(f.events.filter(row => row[0] === 'dispose').length, 1);
    assert.equal(f.events.filter(row => row[0] === 'remove').length, 2);
});

test('panel close callback returns to DSH conversation without changing the session', async () => {
    const f = await fixture(); f.render(); f.setup();
    const onClose = f.events[0][3];
    assert.equal(typeof onClose, 'function');
    onClose();
    assert.deepEqual(f.selectedPanels, [null]);
});

test('binding setup failure releases candidate after commit and removes owned nodes', async () => {
    const f = await fixture({ bindFails: true }); f.render();
    assert.throws(() => f.setup(), /bind failed/); f.flush();
    assert.equal(f.events.filter(row => row[0] === 'dispose').length, 1);
    assert.equal(f.events.filter(row => row[0] === 'remove').length, 2);
});

test('throwing candidate disposal still removes the shadow content and style', async () => {
    const f = await fixture({ disposeFails: true }); f.render(); const cleanup = f.setup(); cleanup();
    assert.throws(() => f.flush(), /dispose failed/);
    assert.equal(f.events.filter(row => row[0] === 'remove').length, 2);
});
