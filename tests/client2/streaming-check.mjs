import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../src/client2/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function prefersReducedMotion()');
const end = source.indexOf('  function stopReplay()', start);
assert.ok(start >= 0 && end > start);
const renderingSource = source.slice(start, end);
assert.doesNotMatch(renderingSource, /function (?:collectTextNodes|segmentText|prepareStreamLayout|typeMarkdownChunk)\b/, 'the quick presentation path must not retain character-by-character rendering');

const markdown = '### 核对结果\n\n1. 第一个完整步骤\n2. 第二个完整步骤 [1]';
const rendered = '<h3>核对结果</h3><ol><li>第一个完整步骤</li><li>第二个完整步骤 <button data-source-id="source-1">[1]</button></li></ol>';

function harness(reducedMotion = false) {
  const timers = new Map();
  const renderCalls = [];
  const writes = [];
  let nextTimer = 1;
  let created = 0;
  const state = { runId: 7, replayTimer: null, replayResolve: null };
  const scroller = { scrollTop: 900, scrollHeight: 1100, clientHeight: 200 };
  const global = {
    matchMedia: () => ({ matches: reducedMotion }),
    requestAnimationFrame() { assert.fail('complete output must not schedule animation frames'); },
    cancelAnimationFrame() {},
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id) => timers.delete(id)
  };
  const document = {
    getElementById: (id) => id === 'thread-scroll' ? scroller : null,
    createTreeWalker() { assert.fail('complete output must not traverse or clear text nodes'); },
    createElement(tag) {
      assert.equal(tag, 'div');
      created += 1;
      let html = '';
      return {
        className: '',
        get innerHTML() { return html; },
        set innerHTML(value) { writes.push(value); html = value; }
      };
    }
  };
  const target = { children: [], appendChild(child) { this.children.push(child); } };
  const context = vm.createContext({
    global, document, state,
    renderMarkdown(value) { renderCalls.push(value); return rendered; },
    clearThoughtAttention() {}
  });
  vm.runInContext(renderingSource, context);
  return {
    context, state, scroller, target, writes, renderCalls, timers,
    created: () => created,
    tick() {
      assert.equal(timers.size, 1);
      const [id, timer] = [...timers][0];
      timers.delete(id);
      timer.callback();
    },
    delay() { assert.equal(timers.size, 1); return [...timers.values()][0].delay; }
  };
}

for (const reducedMotion of [false, true]) {
  const run = harness(reducedMotion);
  const finished = run.context.appendMarkdownChunk(run.target, markdown, 7);
  assert.equal(run.target.children.length, 1, 'the complete output is inserted synchronously');
  assert.equal(run.target.children[0].innerHTML, rendered, 'list markers, text, and citations arrive together');
  assert.equal(run.target.children[0].className, 'markdown-chunk');
  assert.deepEqual(run.renderCalls, [markdown], 'render the complete markdown in one call');
  assert.deepEqual(run.writes, [rendered], 'never temporarily clear or partially paint the content');
  assert.equal(run.timers.size, 0, 'output has no artificial typing delay');
  assert.equal(await finished, true);
  assert.equal(run.scroller.scrollTop, run.scroller.scrollHeight, 'follow output when already at the bottom');

  run.scroller.scrollTop = 0;
  assert.equal(await run.context.appendMarkdownChunk(run.target, markdown, 7), true);
  assert.equal(run.target.children.length, 2, 'successive chunks retain their presentation order');
  assert.equal(run.scroller.scrollTop, 0, 'new output must not pull a reader away from earlier content');
  const createdBeforeStale = run.created();
  assert.equal(await run.context.appendMarkdownChunk(run.target, markdown, 6), false);
  assert.equal(await run.context.appendMarkdownChunk(null, markdown, 7), false);
  assert.equal(run.created(), createdBeforeStale, 'stale runs and missing targets must not create content');
  assert.equal(run.target.children.length, 2);

  const pause = run.context.pauseReplay(10000, 7);
  assert.ok(run.delay() >= 0 && run.delay() <= (reducedMotion ? 30 : 90), 'process transitions use only a brief asynchronous delay');
  assert.equal(typeof run.state.replayResolve, 'function');
  run.tick();
  assert.equal(await pause, true);
  assert.equal(run.state.replayTimer, null);
  assert.equal(run.state.replayResolve, null);

  const shortPause = run.context.pauseReplay(12, 7);
  assert.equal(run.delay(), 12, 'already short transitions are not made slower');
  run.context.cancelPendingWork();
  assert.equal(await shortPause, false, 'brief transitions must remain cancellable');
  assert.equal(run.timers.size, 0);
  assert.equal(run.state.replayTimer, null);
  assert.equal(run.state.replayResolve, null);
  assert.equal(run.target.children[0].innerHTML, rendered, 'cancelling does not alter content already displayed');

  assert.equal(await run.context.pauseReplay(10000, 6), false);
  assert.equal(run.timers.size, 0, 'a stale run never schedules a transition');
  const superseded = run.context.pauseReplay(10000, 7);
  run.state.runId += 1;
  run.tick();
  assert.equal(await superseded, false, 'a queued transition cannot continue a superseded run');
}

console.log('client2 quick presentation: passed (complete output, no typing frames, stale-run guards, brief cancellable transitions, reduced motion)');
