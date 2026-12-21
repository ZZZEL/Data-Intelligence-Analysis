import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const [fixture, evidence, calculation, source] = await Promise.all(
  ['fixture', 'evidence', 'calculation', 'app'].map((name) => readFile(new URL('../../src/client/' + name + '.js', import.meta.url), 'utf8'))
);
function element() {
  return {
    innerHTML: '', value: '', style: {}, scrollTop: 0, scrollHeight: 40, clientHeight: 40, isConnected: true,
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild() {}, focus() {}, select() {}, remove() {}, setAttribute() {}, setSelectionRange() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, matches() { return false; }, contains() { return false; }
  };
}
const roots = new Map();
const listeners = new Map();
const copied = [];
const timers = new Map();
let timerId = 0;
const document = {
  body: element(), title: '', activeElement: null,
  addEventListener(type, callback) { listeners.set(type, callback); },
  getElementById(id) { if (!roots.has(id)) roots.set(id, element()); return roots.get(id); },
  createElement: element,
  querySelector() { return null; }, querySelectorAll() { return []; }
};
const window = {
  Intl, NodeFilter: { SHOW_TEXT: 4 }, location: { hash: '#/chat/new' },
  history: { replaceState(_state, _title, hash) { window.location.hash = hash; } },
  addEventListener() {}, requestAnimationFrame(callback) { callback(16); return 1; }, cancelAnimationFrame() {},
  setTimeout(callback) { timers.set(++timerId, callback); return timerId; }, clearTimeout(id) { timers.delete(id); },
  matchMedia() { return { matches: true }; },
  navigator: { clipboard: { writeText(value) { copied.push(value); return Promise.resolve(); } } }
};
const context = vm.createContext({ window, document });
for (const script of [fixture, evidence, calculation]) vm.runInContext(script, context);
const fixtureBefore = JSON.stringify(window.CHAT_DEMO_DATA);
const instrumented = source.replace(/\n  handleRoute\(\);\n\}\)\(window, document\);\s*$/, `
  global.__INTERFACE_TEST__ = { state, handleRoute, renderComposer, renderSidebar,
    findSession, conversationSearchResults, requestRenameSession, requestDeleteSession,
    renderSourceDetail, agentApiClients };
})(window, document);`);
assert.notEqual(instrumented, source);
vm.runInContext(instrumented, context);
const app = window.__INTERFACE_TEST__;
const data = window.CHAT_DEMO_DATA;
function click(action, data = {}) {
  const control = { dataset: { action, ...data }, closest(selector) { return selector === '[data-action]' ? control : null; } };
  listeners.get('click')({ target: control, preventDefault() {} });
}
function route(hash) { window.location.hash = hash; app.handleRoute(); return roots.get('app').innerHTML; }

// Shared navigation, composer state, and the existing conversation fixtures.
assert.match(route('#/chat/new'), /开始一次数据智能分析/);
assert.match(app.renderSidebar(), /href="#\/agent-api"/);
assert.match(app.renderSidebar(), /href="#\/knowledge"/);
assert.doesNotMatch(app.renderSidebar(), /用户端 2|查看原版|href="#\/client2/);
const initialComposer = app.renderComposer();
for (const action of ['attach-file', 'toggle-web-search', 'toggle-deep-thinking']) {
  assert.equal((initialComposer.match(new RegExp('data-action="' + action + '"', 'g')) || []).length, 1);
}
click('toggle-web-search');
click('toggle-deep-thinking');
assert.equal(app.state.webSearchEnabled, true);
assert.equal(app.state.deepThinkingEnabled, true);
assert.match(app.renderComposer(), /aria-label="关闭联网搜索"/);
assert.match(app.renderComposer(), /aria-label="关闭思维链"/);
const sessions = data.sessions.filter((session) => !session.pinned);
assert.equal(sessions.length, 3);
for (const session of sessions) {
  assert.deepEqual(Array.from(session.messages, (message) => message.role), ['user', 'assistant', 'user', 'assistant']);
  const markup = route('#/chat/' + encodeURIComponent(session.id));
  assert.equal(app.state.activeSessionId, session.id);
  assert.ok(markup.includes(session.title));
  assert.ok(session.messages.every((message) => message.text.trim()));
  assert.equal(app.state.webSearchEnabled, false, 'changing sessions resets composer modes');
  assert.equal(app.state.deepThinkingEnabled, false);
}
assert.equal(app.conversationSearchResults('供应链知识库问答')[0].id, 'supply-chain-kb-qa');
assert.equal(app.conversationSearchResults('no-matching-conversation-487').length, 0);
const renamed = app.findSession('general-qa');
app.requestRenameSession(renamed);
document.getElementById('session-name').value = '更新后的对话';
click('confirm-rename-session');
assert.equal(renamed.title, '更新后的对话');
assert.equal(app.conversationSearchResults('更新后的对话')[0].id, renamed.id);
assert.equal(app.state.dialog, null);
route('#/chat/general-qa');
app.requestDeleteSession(renamed);
assert.ok(app.findSession(renamed.id), 'requesting deletion leaves the conversation intact');
click('close-dialog');
assert.ok(app.findSession(renamed.id));
app.requestDeleteSession(renamed);
click('confirm-delete-session');
assert.equal(app.findSession(renamed.id), undefined);
assert.equal(app.state.activeSessionId, 'new', 'deleting the active conversation returns to the new-chat view');
for (const hash of ['#/chat/no-such-session', '#/chat/%E0%A4%A']) {
  route(hash);
  assert.equal(app.state.activeSessionId, 'new', 'invalid session routes must fall back safely');
}

// Agent API management stays within the user client and retains its one-time
// secret presentation. The clipboard and timers are local test doubles.
const apiMarkup = route('#/agent-api');
assert.equal(app.state.view, 'agent-api');
assert.match(apiMarkup, /<h1 class="settings-page-title">API 密钥<\/h1>/);
assert.match(document.title, /^API 密钥 · /);
assert.equal(app.agentApiClients().length, 2);
assert.ok(app.agentApiClients().every((item) => item.apiType === 'agent' && item.keyMasked.startsWith('sk_agent_')));
assert.doesNotMatch(apiMarkup, /toggle-agent-api-key|data-api-type-filter|<th>状态<\/th>|<th>API 能力<\/th>/);
const keyCount = app.agentApiClients().length;
click('create-agent-api-key');
assert.equal(app.state.dialog.kind, 'api-key-create');
document.getElementById('agent-api-key-name').value = '   ';
click('confirm-create-agent-api-key');
assert.equal(app.agentApiClients().length, keyCount);
document.getElementById('agent-api-key-name').value = app.agentApiClients()[0].name.toUpperCase();
click('confirm-create-agent-api-key');
assert.equal(app.agentApiClients().length, keyCount, 'duplicate names must not create another key');
document.getElementById('agent-api-key-name').value = '测试 <Agent> & 连接';
click('confirm-create-agent-api-key');
assert.equal(app.agentApiClients().length, keyCount + 1);
assert.equal(app.state.dialog.kind, 'api-key-secret');
const createdKey = app.agentApiClients()[0];
const secret = app.state.dialog.body.match(/id="agent-api-secret-value"[^>]*value="([^"]+)"/)[1];
assert.match(secret, /^sk_agent_/);
assert.ok(!JSON.stringify(app.state.agentApiAccess).includes(secret), 'stored key records retain the masked value only');
click('complete-agent-api-secret');
assert.equal(app.state.dialog.kind, 'api-key-secret', 'completion waits until the one-time value is copied');
document.getElementById('agent-api-secret-value').value = secret;
click('copy-agent-api-secret');
await Promise.resolve();
assert.deepEqual(copied, [secret]);
click('complete-agent-api-secret');
assert.equal(app.state.dialog, null);
assert.equal(roots.get('dialog-root').innerHTML, '');
assert.match(roots.get('app').innerHTML, /测试 &lt;Agent&gt; &amp; 连接/);
click('view-agent-api-key', { apiKeyId: createdKey.id });
assert.equal(app.state.dialog.kind, 'api-key-detail');
assert.ok(app.state.dialog.body.includes(createdKey.keyMasked));
assert.ok(!app.state.dialog.body.includes(secret), 'later inspection must not display the one-time secret');
click('delete-agent-api-key', { apiKeyId: createdKey.id });
assert.equal(app.agentApiClients().length, keyCount + 1);
click('close-dialog');
assert.equal(app.agentApiClients().length, keyCount + 1);
click('delete-agent-api-key', { apiKeyId: createdKey.id });
click('confirm-delete-agent-api-key');
assert.equal(app.agentApiClients().length, keyCount);
assert.equal(app.state.dialog, null);

// Keep the source-preview contract formerly covered by response-state-check.
for (const source of data.scenario.result.sources) {
  const preview = app.renderSourceDetail(source);
  assert.match(preview, /data-source-preview/);
  if (source.kind === 'rag' || source.kind === 'web') {
    assert.match(preview, /data-source-chunk/);
    assert.ok(preview.indexOf('data-source-chunk') < preview.indexOf('data-source-preview'));
  } else {
    assert.doesNotMatch(preview, /data-source-chunk/);
  }
}
assert.equal(JSON.stringify(data), fixtureBefore, 'interface actions must not mutate shared seed data');
timers.clear();
console.log('client interface-check: passed (sessions, composer modes, Agent API lifecycle, source previews)');
