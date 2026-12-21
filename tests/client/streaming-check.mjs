import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../src/client/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function prefersReducedMotion()');
const end = source.indexOf('  function stopReplay()', start);
assert.ok(start >= 0 && end > start);
const renderingSource = source.slice(start, end);
const markdown = '### 核对结果\n\n1. 第一个完整步骤 👩‍💻\n2. 第二个完整步骤 [1]';
const rendered = '<h3>核对结果</h3><ol><li>第一个完整步骤 👩‍💻</li><li>第二个完整步骤 <button data-source-id="source-1">[1]</button></li></ol>';
const fullText = '核对结果第一个完整步骤 👩‍💻第二个完整步骤 [1]';
const graphemes = Array.from(new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(fullText), ({ segment }) => segment);
const validPrefixes = new Set(graphemes.map((_, index) => graphemes.slice(0, index + 1).join('')));
validPrefixes.add('');

function makeElement(tag, attributes = '') {
  const classes = new Set();
  const element = {
    nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentElement: null, hidden: false, isConnected: true,
    style: { removeProperty(name) { delete this[name]; }, setProperty(name, value) { this[name] = value; } },
    classList: { add(...values) { values.forEach((value) => classes.add(value)); }, remove(...values) { values.forEach((value) => classes.delete(value)); }, contains(value) { return classes.has(value); } },
    get className() { return [...classes].join(' '); }, set className(value) { classes.clear(); value.split(/\s+/).filter(Boolean).forEach((item) => classes.add(item)); },
    get children() { return this.childNodes.filter((node) => node.nodeType === 1); },
    appendChild(child) { child.parentElement = this; this.childNodes.push(child); return child; },
    contains(node) { return this === node || this.childNodes.some((child) => child === node || (child.contains && child.contains(node))); },
    get textContent() { return this.childNodes.map((node) => node.nodeType === 3 ? node.nodeValue : node.textContent).join(''); },
    get innerHTML() { return this.childNodes.map((node) => node.nodeType === 3 ? node.nodeValue : '<' + node.tagName.toLowerCase() + node.attributes + '>' + node.innerHTML + '</' + node.tagName.toLowerCase() + '>').join(''); },
    attributes,
    querySelectorAll(selector) {
      const descendants = this.children.flatMap((child) => [child, ...child.querySelectorAll('*')]);
      return selector === '*' ? descendants : descendants.filter((child) => selector.split(',').some((part) => part.trim().toUpperCase() === child.tagName));
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  };
  return element;
}

function addText(parent, value) { parent.appendChild({ nodeType: 3, nodeValue: value }); }
function textNodes(root) { return root.childNodes.flatMap((node) => node.nodeType === 3 ? [node] : textNodes(node)); }

function harness(reducedMotion = false) {
  const frames = new Map();
  const timers = new Map();
  const renderCalls = [];
  const writes = [];
  let nextId = 1;
  let timestamp = 100;
  let created = 0;
  let scrollTop = 900;
  const target = makeElement('main');
  const state = { runId: 7, replayTimer: null, replayResolve: null, streamTasks: new Set() };
  const scroller = {
    clientHeight: 200,
    get scrollHeight() { return 1100 + target.textContent.length * 2; },
    get scrollTop() { return scrollTop; },
    set scrollTop(value) { scrollTop = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); }
  };
  const global = {
    Intl, NodeFilter: { SHOW_TEXT: 4 },
    performance: { now: () => timestamp },
    matchMedia: () => ({ matches: reducedMotion }),
    requestAnimationFrame(callback) { const id = nextId++; frames.set(id, callback); return id; },
    cancelAnimationFrame: (id) => frames.delete(id),
    setTimeout(callback, delay) { const id = nextId++; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id) => timers.delete(id)
  };
  const document = {
    getElementById: (id) => id === 'thread-scroll' ? scroller : null,
    createTreeWalker(root) { const nodes = textNodes(root); return { nextNode: () => nodes.shift() || null }; },
    createElement(tag) {
      assert.equal(tag, 'div');
      created += 1;
      const chunk = makeElement(tag);
      Object.defineProperty(chunk, 'innerHTML', {
        get() { return this.childNodes.map((node) => '<' + node.tagName.toLowerCase() + node.attributes + '>' + node.innerHTML + '</' + node.tagName.toLowerCase() + '>').join(''); },
        set(value) {
          writes.push(value);
          assert.equal(value, rendered);
          chunk.childNodes = [];
          addText(chunk.appendChild(makeElement('h3')), '核对结果');
          const list = chunk.appendChild(makeElement('ol'));
          addText(list.appendChild(makeElement('li')), '第一个完整步骤 👩‍💻');
          const second = list.appendChild(makeElement('li'));
          addText(second, '第二个完整步骤 ');
          addText(second.appendChild(makeElement('button', ' data-source-id="source-1"')), '[1]');
        }
      });
      return chunk;
    }
  };
  const context = vm.createContext({ global, document, state, renderMarkdown(value) { renderCalls.push(value); return rendered; }, clearThoughtAttention() {} });
  vm.runInContext(renderingSource, context);
  return {
    context, state, scroller, target, writes, renderCalls, frames, timers,
    created: () => created,
    frame(step = 40) { timestamp += step; const pending = [...frames]; frames.clear(); pending.forEach(([, callback]) => callback(timestamp)); },
    finish() { for (let tick = 0; frames.size && tick < 100; tick += 1) this.frame(); assert.equal(frames.size, 0, 'fast output must finish within four seconds'); },
    tick() { assert.equal(timers.size, 1); const [id, timer] = [...timers][0]; timers.delete(id); timer.callback(); },
    delay() { assert.equal(timers.size, 1); return [...timers.values()][0].delay; }
  };
}

const run = harness();
const finished = run.context.appendMarkdownChunk(run.target, markdown, 7);
const chunk = run.target.children[0];
const citation = chunk.querySelector('button');
assert.equal(run.target.children.length, 1);
assert.notEqual(chunk.textContent, fullText, 'normal output must begin with a partial presentation');
assert.equal(run.frames.size, 1);
assert.ok(chunk.querySelectorAll('li').every((item) => item.hidden), 'future list rows must not show empty markers');
assert.equal(citation.hidden, true, 'future citations remain hidden until their text arrives');
run.frame();
const firstFrame = chunk.textContent;
assert.ok(firstFrame.length > 0 && firstFrame.length < fullText.length, 'the first frame visibly starts the text');
run.frame();
assert.ok(chunk.textContent.length > firstFrame.length && chunk.textContent.length < fullText.length, 'later frames progressively add text');
for (let tick = 0; run.frames.size && tick < 100; tick += 1) {
  assert.ok(validPrefixes.has(chunk.textContent), 'frames must preserve grapheme boundaries and content order');
  run.frame();
}
assert.equal(run.frames.size, 0);
assert.equal(await finished, true);
assert.equal(chunk.innerHTML, rendered, 'headings, list items, and citations retain their final markup');
assert.ok(chunk.querySelectorAll('*').every((item) => !item.hidden), 'all completed content becomes visible');
assert.equal(chunk.querySelector('button'), citation, 'streaming updates text without replacing interactive references');
assert.deepEqual(run.renderCalls, [markdown]);
assert.deepEqual(run.writes, [rendered], 'parse full markdown once instead of repeatedly reparsing incomplete syntax');
assert.equal(run.scroller.scrollTop, run.scroller.scrollHeight - run.scroller.clientHeight, 'follow growing output at the bottom');
assert.equal(chunk.classList.contains('is-streaming'), false);
assert.equal(run.state.streamTasks.size, 0);

for (const leaveDuringStream of [false, true]) {
  const reader = harness();
  if (!leaveDuringStream) reader.scroller.scrollTop = 0;
  const output = reader.context.appendMarkdownChunk(reader.target, markdown, 7);
  reader.frame();
  reader.scroller.scrollTop = 0;
  reader.finish();
  assert.equal(await output, true);
  assert.equal(reader.scroller.scrollTop, 0, 'streaming must respect a reader who is viewing earlier content');
}

for (const invalidate of ['cancel', 'new-run']) {
  const cancelled = harness();
  const output = cancelled.context.appendMarkdownChunk(cancelled.target, markdown, 7);
  cancelled.frame();
  const visible = cancelled.target.textContent;
  const staleFrame = [...cancelled.frames.values()][0];
  if (invalidate === 'cancel') cancelled.context.cancelPendingWork();
  else { cancelled.state.runId += 1; cancelled.frame(); }
  assert.equal(await output, false);
  staleFrame(10000);
  cancelled.finish();
  assert.equal(cancelled.target.textContent, visible, 'cancelled or superseded work must not keep painting');
  assert.equal(cancelled.target.children[0].classList.contains('is-streaming'), false);
  assert.equal(cancelled.state.streamTasks.size, 0);
}

const concurrent = harness();
const first = concurrent.context.appendMarkdownChunk(concurrent.target, markdown, 7);
const second = concurrent.context.appendMarkdownChunk(concurrent.target, markdown, 7);
assert.equal(concurrent.state.streamTasks.size, 2, 'independent message streams must each be tracked');
concurrent.frame();
concurrent.context.cancelPendingWork();
assert.equal(await first, false);
assert.equal(await second, false);
assert.equal(concurrent.frames.size, 0);
assert.equal(concurrent.state.streamTasks.size, 0, 'cancellation must stop every active stream');

for (const reducedMotion of [false, true]) {
  const checks = harness(reducedMotion);
  if (reducedMotion) {
    assert.equal(await checks.context.appendMarkdownChunk(checks.target, markdown, 7), true);
    assert.equal(checks.target.children[0].innerHTML, rendered);
    assert.equal(checks.frames.size, 0, 'reduced motion presents complete content without typing animation');
  }
  const createdBeforeStale = checks.created();
  assert.equal(await checks.context.appendMarkdownChunk(checks.target, markdown, 6), false);
  assert.equal(await checks.context.appendMarkdownChunk(null, markdown, 7), false);
  assert.equal(checks.created(), createdBeforeStale, 'stale runs and missing targets do not append content');
  const pause = checks.context.pauseReplay(10000, 7);
  assert.ok(checks.delay() >= 0 && checks.delay() <= (reducedMotion ? 30 : 90), 'tool transitions retain their brief delay');
  checks.tick();
  assert.equal(await pause, true);
  const shortPause = checks.context.pauseReplay(12, 7);
  assert.equal(checks.delay(), 12);
  checks.context.cancelPendingWork();
  assert.equal(await shortPause, false);
  assert.equal(checks.timers.size, 0);
  assert.equal(checks.state.replayTimer, null);
  assert.equal(checks.state.replayResolve, null);
  const superseded = checks.context.pauseReplay(10000, 7);
  checks.state.runId += 1;
  checks.tick();
  assert.equal(await superseded, false);
}

console.log('client streaming: passed (progressive text, intact markdown, scroll following, cancellation, stale-run guards, reduced motion)');
