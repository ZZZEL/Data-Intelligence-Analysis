import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '../..');
const read = async (file) => (await readFile(resolve(root, file), 'utf8')).replace(/\r\n/g, '\n');
const [fixture, evidenceSource, calculationSource, appSource, launcherSource] = await Promise.all([
  read('src/client2/fixture.js'), read('src/client2/evidence.js'), read('src/client2/calculation.js'), read('src/client2/app.js'), read('src/launcher.js')
]);

// Entry 1 is the baseline the product owner asked to preserve byte-for-byte.
for (const [file, hash] of Object.entries({
  'src/client/app.js': '991339ac275f949ab7e7fbfd4a5d07e3390cb3b202c0c40b1eb357338dd5ba2b',
  'src/client/fixture.js': 'e774bf690469fef6cd2cb31e759d9f0381b30529377b197aab25efe470a546ec',
  'assets/css/client/app.css': '0f4f98fc61f426eee555aaddd1d0a3f327897a8336f8b9509a36669878c8064f',
  'assets/css/client/responsive.css': 'eb9adfe60523928b1d0e683285d8989312af288f1273621067bfcf2485d83cc0'
})) {
  assert.equal(createHash('sha256').update(await readFile(resolve(root, file))).digest('hex'), hash, `${file} must preserve entry 1`);
}

function element() {
  return {
    classList: { add() {}, remove() {}, toggle() {} }, innerHTML: '', style: {}, value: '',
    scrollHeight: 40, scrollTop: 0, clientHeight: 40, isConnected: true,
    appendChild() {}, focus() {}, setAttribute() {}, setSelectionRange() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    matches() { return false; }, contains() { return false; }
  };
}
const roots = new Map();
const listeners = new Map();
const document = {
  body: element(), title: '', activeElement: null,
  addEventListener(type, fn) { listeners.set(type, fn); },
  getElementById(id) { if (!roots.has(id)) roots.set(id, element()); return roots.get(id); },
  querySelector() { return null; }, querySelectorAll() { return []; }
};
const window = {
  Intl, NodeFilter: { SHOW_TEXT: 4 }, location: { hash: '#/client2/chat/copper-decision' },
  history: { replaceState(_state, _title, url) { window.location.hash = url; } },
  addEventListener() {}, setTimeout, clearTimeout,
  requestAnimationFrame(fn) { fn(16); return 1; }, cancelAnimationFrame() {},
  matchMedia() { return { matches: true }; }
};
const context = vm.createContext({ window, document });
vm.runInContext(fixture, context);
vm.runInContext(evidenceSource, context);
vm.runInContext(calculationSource, context);
const originalFixture = JSON.stringify(window.CHAT_DEMO_DATA);
const exposed = appSource.replace(/\n  handleRoute\(\);\n\}\)\(window, document\);\s*$/, `
  global.__TEST__ = { state, handleRoute, renderAnalysisMessage, renderExecutionRow,
    captureResponseVersion, createRevisionOutcome, activeSources, reportBody,
    setAnalysisVersion, evidenceContext, createVerificationState,
    activeVerification, setVerificationChoice, runVerificationGroup, verificationResultMarkdown,
    renderPlanTrack, renderComposer, renderComposerVerification, renderProcessUnit,
    openProcessDetails, toggleProcess, renderRetrievalItems, activeRetrieval, createRetrievalState, runRetrieval,
    renderSourceIndex, sourceKindMeta,
    createCalculationState, activeCalculation, calculationContext, renderCalculationRow,
    runCalculation, runExecutionItem };
})(window, document);`);
assert.ok(exposed !== appSource, 'application must expose test hooks without changing production code');
vm.runInContext(exposed, context);
const app = window.__TEST__;
const evidence = window.Client2Evidence;
const calculation = window.Client2Calculation;

function composerPrompt(markup) {
  const match = markup.match(/<aside\b(?=[^>]*\bdata-composer-verification\b)([^>]*)>([\s\S]*?)<\/aside>/);
  assert.ok(match, 'the composer must reserve a stable location for the verification prompt');
  return { markup: match[0], attributes: match[1], content: match[2] };
}

function thinkingDisclosure(markup) {
  const opening = markup.match(/<details\b[^>]*\bclass="[^"]*\bc2-thinking-disclosure\b[^"]*"[^>]*>/);
  assert.ok(opening, 'the analysis process must have one outer disclosure');
  const tags = /<\/?details\b[^>]*>/g;
  tags.lastIndex = opening.index;
  let depth = 0;
  let tag;
  while ((tag = tags.exec(markup))) {
    depth += tag[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return {
      opening: opening[0],
      content: markup.slice(opening.index + opening[0].length, tag.index),
      after: markup.slice(tags.lastIndex)
    };
  }
  assert.fail('the analysis disclosure must be closed');
}

app.handleRoute();
assert.equal(app.state.activeSessionId, 'copper-decision');
assert.equal(window.location.hash, '#/client2/chat/copper-decision');
assert.match(roots.get('app').innerHTML, /用户端 2/);
assert.match(roots.get('app').innerHTML, /href="#\/chat\/copper-decision"/);
assert.equal(app.state.scenarioStarted, false);
assert.equal(app.state.stage, 0);
assert.equal(app.activeCalculation().status, 'pending');
assert.equal(app.activeCalculation().completed, 0);
assert.match(app.renderCalculationRow(), /hidden/, 'calculation is hidden before analysis');
assert.equal(app.state.composerDraft, window.CHAT_DEMO_DATA.scenario.originalQuestion);
assert.equal(app.state.pendingFiles.length, 4);
assert.match(roots.get('app').innerHTML, /<h1[^>]*>开始一次数据智能分析<\/h1>/);
assert.ok(roots.get('app').innerHTML.includes('输入问题并上传资料，我会先理解目标、确认分析思路，再制定执行计划。'));
assert.doesNotMatch(roots.get('app').innerHTML, /<h1[^>]*>铜采购签约决策<\/h1>/);
assert.doesNotMatch(roots.get('app').innerHTML, /aria-label="数据智能分析回复"|data-verification-step=/);
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'the prefilled case must not show choices before sending');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
for (const attachment of window.CHAT_DEMO_DATA.scenario.attachments) {
  assert.ok(roots.get('app').innerHTML.includes(attachment.name), 'the draft must retain all four attachments');
}
window.location.hash = '#/client2/chat/new';
app.handleRoute();
assert.equal(app.state.activeSessionId, 'new');
window.location.hash = '#/client2';
app.handleRoute();
assert.equal(app.state.activeSessionId, 'copper-decision');

// When leaving entry 2 it must not overwrite the old client or operations route.
for (const route of ['#/chat/copper-decision', '#/knowledge', '#/agent-api']) {
  window.location.hash = route;
  const before = roots.get('app').innerHTML;
  app.handleRoute();
  assert.equal(window.location.hash, route);
  assert.equal(roots.get('app').innerHTML, before);
}

// Build the post-search checkpoint explicitly; opening the case itself only
// prepares the question and attachments and must not start an analysis.
app.state.scenarioStarted = true;
app.state.stage = window.CHAT_DEMO_DATA.scenario.capabilities.find((item) => item.id === 'web').stage;
app.state.verification = app.createVerificationState(true);
app.state.retrieval = app.createRetrievalState(true);
app.state.waitingFor = 'verification';

const items = evidence.evidenceItems(app.evidenceContext());
assert.equal(items.length, 6);
assert.ok(items.every((item, index) => Number.isFinite(item.score) && item.score >= 0 && item.score <= 100 && (!index || item.score <= items[index - 1].score)));
const retrieval = evidence.renderRetrieval(app.evidenceContext());
assert.equal((retrieval.match(/class="c2-match"/g) || []).length, 6);
for (const item of items) assert.ok(retrieval.includes(item.chunk.text), 'retrieval should display ' + item.id);
assert.doesNotMatch(retrieval, /上传资料|上传文件|内部知识<|模拟|演示|置信度|重排分|融合分/);
assert.match(retrieval, /内部数据/);
for (const source of app.activeSources()) {
  assert.equal(app.sourceKindMeta(source).label, source.kind === 'web' ? '联网搜索' : '内部数据');
}
assert.doesNotMatch(app.renderSourceIndex(), /上传文件|上传资料|内部知识</);

function clickAction(action, data = {}) {
  const control = { dataset: { action, ...data }, closest() { return null; } };
  const target = { closest(selector) { return selector === '[data-action]' ? control : null; } };
  listeners.get('click')({ target, preventDefault() {} });
}

// After searching the case stops at a real reply checkpoint, before final output.
assert.equal(app.state.waitingFor, 'verification');
assert.equal(app.activeVerification().knowledge.status, 'done');
assert.equal(app.activeVerification().web.status, 'waiting');
assert.equal(app.activeVerification().web.choice, null);
assert.ok(app.state.stage < window.CHAT_DEMO_DATA.scenario.result.stage);
const checkpointMarkup = app.renderAnalysisMessage();
assert.match(thinkingDisclosure(checkpointMarkup).opening, /\bopen(?:\s|=|>)/);
assert.doesNotMatch(checkpointMarkup, /data-action="choose-verification"/, 'the timeline must not duplicate composer choices');
assert.match(checkpointMarkup, /data-verification-record="web-reply"/);
assert.doesNotMatch(checkpointMarkup, /data-evidence-summary|c2-verification-summary|data-action="open-verification"/, 'the global verification summary is removed');
const checkpointComposer = app.renderComposer();
const checkpointPrompt = composerPrompt(checkpointComposer);
assert.doesNotMatch(checkpointPrompt.attributes, /\bhidden\b/);
assert.equal((checkpointPrompt.content.match(/<button\b/g) || []).length, 2);
assert.equal((checkpointPrompt.content.match(/data-action="choose-verification"/g) || []).length, 2);
assert.ok(checkpointComposer.indexOf(checkpointPrompt.markup) < checkpointComposer.indexOf('<div class="composer">'));
app.state.scenarioStarted = false;
assert.match(composerPrompt(app.renderComposerVerification()).attributes, /\bhidden\b/);
app.state.scenarioStarted = true;
assert.match(checkpointMarkup, /data-answer-body="result" hidden/);
app.state.replaying = true;
assert.match(thinkingDisclosure(app.renderAnalysisMessage()).opening, /\bopen(?:\s|=|>)/);
app.state.replaying = false;
const planMarkup = app.renderPlanTrack(false, true);
assert.equal(app.renderPlanTrack(true, true), planMarkup, 'the analysis path remains fixed as work progresses');
assert.doesNotMatch(planMarkup, /data-plan-summary|已完成|等待开始|正在执行/);

// Every process uses the same two actions: title/content inspect; right arrow toggles.
function processContent(markup) {
  const match = markup.match(/<div class="c2-process-content"([^>]*)>([\s\S]*)<\/div><\/div>$/);
  assert.ok(match);
  return { attributes: match[1], body: match[2] };
}
const processIds = ['retrieval-knowledge', 'verification-knowledge', 'retrieval-web', 'verification-web', 'calculation'];
for (const id of processIds) assert.ok(checkpointMarkup.includes('data-process-unit="' + id + '"'));
assert.equal((checkpointMarkup.match(/class="c2-process-unit"/g) || []).length, 5);
app.state.processExpanded = {};
for (const status of ['pending', 'running', 'waiting', 'done']) {
  const unit = app.renderProcessUnit('calculation', '数值计算', 'calculator', status, '<p>步骤明细</p>');
  assert.ok(unit.indexOf('class="c2-process-open"') < unit.indexOf('class="c2-process-toggle"'), 'the expansion control belongs on the right');
  assert.equal((unit.match(/data-action="inspect-process"/g) || []).length, 2);
  assert.equal((unit.match(/data-action="toggle-process"/g) || []).length, 1);
  const content = processContent(unit);
  assert.match(content.attributes, /role="button"/);
  assert.match(content.attributes, /tabindex="0"/);
  assert.doesNotMatch(content.body, /<button\b|<a\b|<summary\b|data-action=/);
  assert.equal(/\bhidden\b/.test(content.attributes), ['pending', 'done'].includes(status));
  assert.equal(/data-status="pending" hidden/.test(unit), status === 'pending');
}
const savedQuerySelector = document.querySelector;
const savedDialog = app.state.dialog;
const toggleContent = { hidden: true };
const toggleAttributes = new Map();
const toggleControl = { dataset: { action: 'toggle-process', processId: 'calculation' }, setAttribute(name, value) { toggleAttributes.set(name, value); } };
const toggleUnit = { querySelector(selector) { return selector === '.c2-process-content' ? toggleContent : selector === '.c2-process-toggle' ? toggleControl : null; } };
document.querySelector = (selector) => selector === '[data-process-unit="calculation"]' ? toggleUnit : null;
app.toggleProcess(toggleControl);
assert.equal(toggleContent.hidden, false);
assert.equal(toggleAttributes.get('aria-expanded'), 'true');
assert.equal(app.state.processExpanded.calculation, true);
assert.equal(app.state.dialog, savedDialog, 'expanding left-side content must not open a drawer');
app.toggleProcess(toggleControl);
assert.equal(toggleContent.hidden, true);
assert.equal(toggleAttributes.get('aria-expanded'), 'false');
document.querySelector = savedQuerySelector;
app.state.processExpanded = {};

for (const [id, kind] of [['retrieval-knowledge', 'evidence-results'], ['retrieval-web', 'search-results'], ['verification-knowledge', 'verification-results'], ['verification-web', 'verification-results']]) {
  app.openProcessDetails(id);
  assert.equal(app.state.dialog.kind, kind);
  assert.equal(app.state.dialog.processId, id);
  assert.doesNotMatch(app.state.dialog.body, /c2-verification-summary|5 项核验|data-action="locate-verification"/);
  if (id.startsWith('verification-')) assert.equal((app.state.dialog.body.match(/class="c2-verification-detail-section"/g) || []).length, 2);
}
assert.match(app.state.dialog.body, /多源比对/);
app.openProcessDetails('verification-knowledge');
assert.match(app.state.dialog.body, /信息去重/);
assert.match(app.state.dialog.body, /版本选择/);
assert.doesNotMatch(app.state.dialog.body, /多源比对|web-crosscheck/);
const beforeUnknown = app.state.dialog;
app.openProcessDetails('unknown');
assert.equal(app.state.dialog, beforeUnknown);
clickAction('inspect-process', { processId: 'verification-web' });
assert.equal(app.state.dialog.processId, 'verification-web', 'the header opens its own drawer');
const contentControl = {
  dataset: { action: 'inspect-process', processId: 'verification-knowledge' },
  closest(selector) { return selector === '.c2-process-content' ? contentControl : null; }
};
for (const key of ['Enter', ' ']) {
  let prevented = false;
  listeners.get('keydown')({ target: contentControl, key, preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'static detail areas remain keyboard-inspectable as one control');
  assert.equal(app.state.dialog.processId, 'verification-knowledge');
}
app.state.dialog = null;

// Calculations use numerical inputs, not prewritten results. Exercise different
// quantities and negative futures returns to catch sign and coverage mistakes.
const calculationInputs = window.CHAT_DEMO_DATA.scenario.calculationInputs;
const baseCalculation = calculation.evaluate(calculationInputs);
assert.equal(baseCalculation.valid, true);
assert.equal(baseCalculation.coveredTonnes, 2000);
assert.equal(baseCalculation.quantityMatches, true);
assert.equal(baseCalculation.salesRevenue, 137000000);
assert.equal(baseCalculation.spotPurchaseLowerBound, 139000000);
assert.equal(baseCalculation.cashSpreadLossLowerBound, 2000000);
assert.equal(baseCalculation.futuresGain, 120000);
assert.equal(baseCalculation.netLossLowerBound, 1880000);
const alternateCalculation = calculation.evaluate({
  ...calculationInputs, quantityTonnes: 1500, futuresLots: 200,
  contractPrice: 70000, spotPriceLowerBound: 69000,
  futuresEntryPrice: 69000, futuresMarkPrice: 68000
});
assert.equal(alternateCalculation.quantityMatches, false);
assert.equal(alternateCalculation.coveredTonnes, 1000);
assert.equal(alternateCalculation.cashSpreadLossLowerBound, -1500000);
assert.equal(alternateCalculation.futuresGain, -1000000);
assert.equal(alternateCalculation.netLossLowerBound, -500000, 'a futures loss must reduce the cash-side gain');
const unhedgedCalculation = calculation.evaluate({ ...calculationInputs, futuresLots: 0 });
assert.equal(unhedgedCalculation.valid, true);
assert.equal(unhedgedCalculation.quantityMatches, false);
assert.equal(unhedgedCalculation.futuresGain, 0);
assert.equal(unhedgedCalculation.netLossLowerBound, 2000000);
const doubledCalculation = calculation.evaluate({ ...calculationInputs, quantityTonnes: 4000, futuresLots: 800 });
assert.equal(doubledCalculation.netLossLowerBound, baseCalculation.netLossLowerBound * 2);
for (const [field, value] of [['quantityTonnes', 0], ['tonnesPerLot', -5], ['futuresMarkPrice', NaN], ['contractPrice', Infinity], ['spotPriceLowerBound', undefined]]) {
  const invalid = calculation.evaluate({ ...calculationInputs, [field]: value });
  assert.equal(invalid.valid, false, `${field} must reject invalid numerical inputs`);
  assert.ok(invalid.invalidFields.includes(field));
  assert.equal(invalid.netLossLowerBound, null, 'invalid inputs must not produce a numerical result');
}
const calculationRecords = calculation.records(app.calculationContext());
assert.deepEqual(Array.from(calculationRecords, (record) => record.title), ['核对输入数据', '统一计算口径', '计算并复核']);
assert.equal(calculation.renderItems(app.calculationContext(), app.createCalculationState()), '');
assert.doesNotMatch(checkpointMarkup, /data-calculation-record=/, 'calculation must not run before the human reply');
for (let completed = 0; completed < calculationRecords.length; completed += 1) {
  const partial = calculation.renderItems(app.calculationContext(), { status: 'running', completed });
  assert.doesNotMatch(partial, /<button\b|<a\b|<summary\b|role="button"|data-action=/);
  assert.equal((partial.match(/data-calculation-record=/g) || []).length, completed + 1);
  assert.ok(partial.includes(calculationRecords[completed].working));
  assert.ok(!partial.includes(calculationRecords[completed].result), 'the running step must not reveal its future result');
  for (let finished = 0; finished < completed; finished += 1) assert.ok(partial.includes(calculationRecords[finished].result));
  for (let future = completed + 1; future < calculationRecords.length; future += 1) {
    assert.ok(!partial.includes(`data-calculation-record="${calculationRecords[future].id}"`));
  }
}
const completeCalculation = calculation.renderItems(app.calculationContext(), app.createCalculationState(true));
assert.doesNotMatch(completeCalculation, /<button\b|<a\b|<summary\b|role="button"|data-action=/);
assert.equal((completeCalculation.match(/data-calculation-record=/g) || []).length, 3);
assert.equal((completeCalculation.match(/<p\b/g) || []).length, 3, 'each calculation step has only one result line in the timeline');
const completeCalculationDetails = calculation.renderDetails(app.calculationContext(), app.createCalculationState(true));
for (const record of calculationRecords) {
  assert.ok(completeCalculation.includes(record.title));
  assert.ok(completeCalculation.includes(record.result));
  for (const line of record.lines) {
    assert.ok(!completeCalculation.includes(line.text), 'detailed calculation workings stay in the drawer');
    assert.ok(completeCalculationDetails.includes(line.text), 'the drawer preserves every calculation working');
  }
}
for (const source of ['中标通知书.pdf', 'CU2401持仓明细.xlsx', '华东现货报价汇总.xlsx']) {
  assert.ok(!completeCalculation.includes(source));
  assert.ok(completeCalculationDetails.includes(source));
}
assert.match(completeCalculation, /至少约 188 万元/);
assert.match(completeCalculationDetails, /费用尚未计入/);
assert.match(completeCalculationDetails, /不外推全年损益/);

const records = evidence.verificationRecords(app.evidenceContext());
assert.equal(records.length, 4);
assert.deepEqual([...new Set(records.map((record) => record.category))], ['信息去重', '版本选择', '多源比对']);
for (const group of ['knowledge', 'web']) {
  const groupRecords = records.filter((record) => record.group === group);
  const pending = app.createVerificationState(false);
  assert.equal(evidence.renderVerificationItems(group, app.evidenceContext(), pending[group]), '');
  const first = evidence.renderVerificationItems(group, app.evidenceContext(), { status: 'running', completed: 0 });
  assert.ok(first.includes(groupRecords[0].input));
  assert.ok(!first.includes(groupRecords[0].details[0]), 'a running check must not reveal its future evidence');
  assert.ok(!first.includes(groupRecords[1].input), 'later checks appear progressively');
  const secondProgress = { status: 'running', completed: 1 };
  const second = evidence.renderVerificationItems(group, app.evidenceContext(), secondProgress);
  assert.ok(second.includes(groupRecords[0].category));
  assert.ok(second.includes(groupRecords[0].result));
  assert.ok(!second.includes(groupRecords[0].details[0]), 'completed checks retain only the category and result in the timeline');
  assert.ok(second.includes(groupRecords[1].input));
  assert.ok(!second.includes(groupRecords[1].details[0]));
  assert.equal((second.match(/class="c2-verification-item__result"/g) || []).length, 2);
  const drawer = evidence.renderVerificationGroup(group, app.evidenceContext(), { ...pending, [group]: secondProgress });
  assert.ok(drawer.includes(groupRecords[0].details[0]));
  assert.ok(!drawer.includes(groupRecords[1].details[0]));
  assert.match(drawer, /<h4>处理过程<\/h4>/);
  assert.match(drawer, /<h4>处理结果<\/h4>/);
  assert.ok(drawer.includes(groupRecords[0].result));
  for (const record of groupRecords) {
    assert.ok(drawer.includes('<h3 class="c2-verification-category">' + record.category + '</h3>'));
    assert.ok(!drawer.includes(record.title), 'redundant verification subheadings are removed');
  }
  assert.match(drawer, /正在核验/);
  assert.equal((drawer.match(/class="c2-verification-detail-section"/g) || []).length, 2);
  assert.doesNotMatch(drawer + second, /<button\b|<a\b|<summary\b|role="button"|data-action=/, 'step contents have no independent controls');
  assert.doesNotMatch(drawer, /查看依据|c2-verification-source-names|来源：/);
  for (const record of records.filter((entry) => entry.group !== group)) {
    assert.ok(!drawer.includes('data-verification-record="' + record.id + '"'), 'each process opens only its own group');
  }
}
const waitingGroup = evidence.renderVerificationGroup('web', app.evidenceContext(), app.activeVerification());
assert.equal((waitingGroup.match(/class="c2-verification-detail-section"/g) || []).length, 2, 'human confirmation belongs to information corroboration, not a fifth item');
assert.ok(waitingGroup.indexOf('data-verification-record="web-reply"') > waitingGroup.indexOf('data-verification-record="web-crosscheck"'));
assert.match(waitingGroup, /无法确认首批 2,000 吨指定规格能否按期锁定/);
assert.match(waitingGroup, /未采用“货源已锁定”的结论/, 'the detailed comparison must explicitly reject unsupported supply certainty');

// Retrieval details also stream progressively and preserve the same plain content contract.
for (const group of ['knowledge', 'web']) {
  const partial = app.renderRetrievalItems(group, { status: 'running', completed: 0 });
  assert.equal((partial.match(/class="c2-process-item"/g) || []).length, 1);
  assert.match(partial, /aria-busy="true"/);
  assert.equal((partial.match(/<strong\b/g) || []).length, 1);
  assert.doesNotMatch(partial, /<p\b|<small\b|正在读取|<button\b|<a\b|<summary\b|data-action=/);
}
app.state.retrieval = app.createRetrievalState();
for (const group of ['knowledge', 'web']) {
  const item = window.CHAT_DEMO_DATA.scenario.capabilities.find((entry) => entry.id === group);
  const retrievalRun = app.runRetrieval(item, app.state.runId);
  assert.equal(app.activeRetrieval()[group].status, 'running');
  assert.equal(app.activeRetrieval()[group].completed, 0);
  assert.equal(await retrievalRun, true);
  assert.equal(app.activeRetrieval()[group].status, 'done');
  assert.equal(app.activeRetrieval()[group].completed, group === 'knowledge' ? 6 : 4);
  assert.equal(app.state.processExpanded['retrieval-' + group], false);
  const complete = app.renderRetrievalItems(group, app.activeRetrieval()[group]);
  assert.doesNotMatch(complete, /aria-busy="true"|<p\b|<small\b|正在读取|<button\b|<a\b|data-action=/);
  assert.equal((complete.match(/<strong\b/g) || []).length, group === 'knowledge' ? 6 : 4);
  app.openProcessDetails('retrieval-' + group);
  const results = group === 'knowledge'
    ? items.map((entry) => ({ title: entry.source.title + ' · ' + entry.chunk.locator, text: entry.chunk.text }))
    : item.searchResults.map((entry) => ({ title: entry.title || entry.url, text: entry.snippet }));
  for (const result of results) {
    assert.ok(complete.includes(result.title), 'retrieval summaries show only the result title or locator');
    assert.ok(!complete.includes(result.text), 'retrieval excerpts stay out of the timeline');
    assert.ok(app.state.dialog.body.includes(result.text), 'retrieval excerpts remain available in the drawer');
  }
}
const completedRetrievalSnapshot = JSON.parse(JSON.stringify(app.activeRetrieval()));
app.state.retrieval = app.createRetrievalState();
const cancelledRetrieval = app.runRetrieval(window.CHAT_DEMO_DATA.scenario.capabilities.find((item) => item.id === 'knowledge'), app.state.runId);
app.state.runId += 1;
assert.equal(await cancelledRetrieval, false);
assert.equal(app.activeRetrieval().knowledge.completed, 0);
assert.equal(await app.runRetrieval(window.CHAT_DEMO_DATA.scenario.capabilities.find((item) => item.id === 'web'), app.state.runId - 1), false);
assert.equal(app.activeRetrieval().web.status, 'pending');
app.state.retrieval = completedRetrievalSnapshot;

// Exercise real sequencing and cancellation using the reduced-motion timer.
app.state.dialog = null;
app.state.verification = app.createVerificationState(false);
app.state.waitingFor = null;
app.state.replaying = true;
const knowledgeRun = app.runVerificationGroup('knowledge', app.state.runId);
assert.equal(app.activeVerification().knowledge.status, 'running');
assert.equal(app.activeVerification().knowledge.completed, 0);
assert.equal(await knowledgeRun, true);
assert.equal(app.activeVerification().knowledge.status, 'done');
assert.equal(app.activeVerification().knowledge.completed, 2);
assert.equal(app.state.processExpanded['verification-knowledge'], false, 'completed verification collapses automatically');
assert.equal(await app.runVerificationGroup('web', app.state.runId), false, 'web verification must pause before continuing to the answer');
assert.equal(app.state.waitingFor, 'verification');
assert.equal(app.state.replaying, false);
assert.equal(app.activeVerification().web.choice, null);
assert.equal(app.state.processExpanded['verification-web'], true, 'waiting verification remains expanded');
const waitingMarkup = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
assert.match(waitingMarkup, /data-verification-record="web-reply"/);
assert.doesNotMatch(waitingMarkup, /data-action="choose-verification"/, 'the running timeline only records that a reply is pending');
assert.match(waitingMarkup, /c2-verification-followup is-waiting/);
assert.match(waitingMarkup, /<strong>等待选择<\/strong>/);
assert.doesNotMatch(waitingMarkup, /c2-verification-followup__icon|暂停|请在输入框上方选择|c2-verification-question/, 'the waiting followup has a plain title without a pause icon or duplicate instructions');
assert.match(waitingMarkup, /报价没有承诺可供数量/);
assert.match(app.renderAnalysisMessage(), /<strong>证据核验<\/strong>/);
assert.doesNotMatch(app.renderAnalysisMessage(), /证据核验 · 等待回复/);
const waitingPrompt = composerPrompt(app.renderComposer()).content;
assert.match(waitingPrompt, /id="c2-verification-prompt-title">需要你选择后才能继续<\/strong>/);
assert.doesNotMatch(waitingPrompt, /c2-verification-prompt-reason|<p\b|无法确认首批 2,000 吨指定规格能否按期锁定/, 'the composer prompt contains only the fixed title and choices; the reason remains in the followup');
assert.match(waitingPrompt, /data-choice="current"/);
assert.match(waitingPrompt, /data-choice="compare"/);
assert.ok(waitingPrompt.includes(evidence.verificationChoiceCopy({ choice: 'current' })));
assert.ok(waitingPrompt.includes(evidence.verificationChoiceCopy({ choice: 'compare' })));
assert.equal((waitingPrompt.match(/data-action="choose-verification"/g) || []).length, 2);
assert.equal((waitingPrompt.match(/<button\b/g) || []).length, 2, 'choosing an option requires no extra submit or confirm button');
assert.doesNotMatch(waitingPrompt, /<input\b|<textarea\b|submit-verification-reply/);
assert.equal(evidence.renderVerificationPrompt(undefined), '');
for (const status of ['pending', 'running', 'done']) {
  assert.equal(evidence.renderVerificationPrompt({ status, choice: null }), '', `no choices should be shown while ${status}`);
}
assert.equal(evidence.renderVerificationPrompt({ status: 'waiting', choice: 'current' }), '', 'an accepted reply must never display options again');
assert.doesNotMatch(waitingMarkup, /<input\b|<textarea\b|data-verification-reply|submit-verification-reply/);
assert.doesNotMatch(waitingMarkup, /未采用“货源已锁定”的结论/, 'the timeline exposes a concise pause reason while the full comparison stays in the drawer');

const sourcesBeforeChoice = JSON.stringify(app.activeSources());
const beforeInvalid = JSON.stringify(app.activeVerification());
assert.equal(app.setVerificationChoice('custom', '   '), false);
assert.equal(app.setVerificationChoice('custom', '请增加一个情景'), false, 'only the two displayed reply options are accepted');
assert.equal(app.setVerificationChoice('unknown'), false);
assert.equal(JSON.stringify(app.activeVerification()), beforeInvalid);
assert.equal(app.setVerificationChoice('current'), true);
assert.equal(app.state.waitingFor, null);
assert.equal(app.activeVerification().web.status, 'done');
assert.equal(app.state.processExpanded['verification-web'], false, 'accepting a reply collapses the completed verification');
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'accepting a choice must remove the composer prompt immediately');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
assert.equal(app.setVerificationChoice('compare'), false, 'a repeated click must not replace an accepted decision');
assert.equal(app.activeVerification().web.choice, 'current');
const acceptedReply = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
assert.doesNotMatch(acceptedReply, /data-action="change-verification-choice"|>修改</, 'an accepted reply is immediately read-only');
assert.match(acceptedReply, /c2-verification-followup is-resolved/);
assert.match(acceptedReply, /已选择分析方式/);
assert.ok(acceptedReply.includes(evidence.verificationChoiceCopy({ choice: 'current' })));
assert.doesNotMatch(acceptedReply, /<strong>等待选择<\/strong>|暂停 · 需要你选择|请在输入框上方选择/);
const acceptedState = JSON.stringify(app.activeVerification());
clickAction('change-verification-choice');
assert.equal(JSON.stringify(app.activeVerification()), acceptedState, 'the removed modify action cannot reopen the decision');
assert.equal(app.state.waitingFor, null);
assert.match(app.verificationResultMarkdown(), /按现有证据继续分析/);
assert.equal(JSON.stringify(app.activeSources()), sourcesBeforeChoice, 'selecting an analysis route must not rewrite source facts');

// The normal calculation execution path must publish its three steps in order,
// without another tool card or the removed global summary.
app.state.stage = window.CHAT_DEMO_DATA.scenario.capabilities.find((item) => item.id === 'calculation').stage;
app.state.calculation = app.createCalculationState();
const numericRun = app.runExecutionItem('primary', { id: 'calculation' }, app.state.runId);
assert.equal(app.activeCalculation().status, 'running');
assert.equal(app.activeCalculation().completed, 0);
assert.equal(await numericRun, true);
assert.equal(app.activeCalculation().status, 'done');
assert.equal(app.activeCalculation().completed, 3);
assert.equal(app.state.processExpanded.calculation, false, 'completed calculation collapses automatically');
app.openProcessDetails('calculation');
assert.equal(app.state.dialog.kind, 'calculation-results');
assert.equal((app.state.dialog.body.match(/data-calculation-record=/g) || []).length, 3);
assert.doesNotMatch(app.state.dialog.body, /<button\b|<a\b|<summary\b|data-action=/);
app.state.dialog = null;
const calculatedMarkup = app.renderAnalysisMessage();
assert.equal((calculatedMarkup.match(/data-calculation-step/g) || []).length, 1);
assert.doesNotMatch(calculatedMarkup, /data-execution-id="calculation"/, 'the step group replaces the old empty calculation row');
assert.doesNotMatch(calculatedMarkup, /data-evidence-summary|c2-verification-summary/);
app.state.calculation = app.createCalculationState();
const cancelledCalculation = app.runCalculation(app.state.runId);
app.state.runId += 1;
assert.equal(await cancelledCalculation, false);
assert.equal(app.activeCalculation().completed, 0, 'a cancelled numeric run must not publish later steps');
app.state.calculation = app.createCalculationState();
assert.equal(await app.runCalculation(app.state.runId - 1), false);
assert.equal(app.activeCalculation().status, 'pending', 'stale numeric runs must not restart');
app.state.calculation = app.createCalculationState(true);
const preCompletedStage = app.state.stage;
app.state.stage = window.CHAT_DEMO_DATA.scenario.result.stage;
const finishedDisclosure = thinkingDisclosure(app.renderAnalysisMessage());
assert.doesNotMatch(finishedDisclosure.opening, /\bopen(?:\s|=|>)/, 'the whole process must collapse after completion');
assert.match(finishedDisclosure.content, /class="thinking-surface"/);
assert.match(finishedDisclosure.content, /aria-label="编辑初始思考"/, 'reopening a completed process must still offer the initial-thought editor');
assert.doesNotMatch(finishedDisclosure.content, /data-evidence-summary|c2-verification-summary|5 项核验/);
assert.doesNotMatch(finishedDisclosure.content, /data-action="change-verification-choice"|>修改</);
const finalWebGroup = evidence.renderVerificationGroup('web', app.evidenceContext(), app.activeVerification());
assert.equal((finalWebGroup.match(/class="c2-verification-detail-section"/g) || []).length, 2);
assert.ok(finalWebGroup.includes(app.activeVerification().web.reply), 'information corroboration preserves the exact accepted choice');
assert.doesNotMatch(finalWebGroup, /data-action="change-verification-choice"|data-action="choose-verification"/);
assert.doesNotMatch(finishedDisclosure.content, /data-answer-body="result"/);
assert.match(finishedDisclosure.after, /data-answer-body="result"/, 'the final answer must stay visible outside the collapsed process');
app.state.stage = preCompletedStage;

app.state.verification = app.createVerificationState(false);
const cancelledRun = app.runVerificationGroup('knowledge', app.state.runId);
app.state.runId += 1;
assert.equal(await cancelledRun, false);
assert.equal(app.activeVerification().knowledge.completed, 0, 'a cancelled run must not publish later check results');
assert.equal(await app.runVerificationGroup('web', app.state.runId - 1), false);
assert.equal(app.activeVerification().web.status, 'pending', 'stale runs must not restart verification');

app.state.verification = app.createVerificationState(true);
app.state.waitingFor = 'verification';
assert.equal(app.setVerificationChoice('compare'), true);
assert.match(app.verificationResultMarkdown(), /补充条件情景对比/);
assert.doesNotMatch(app.verificationResultMarkdown(), /货源已确认|货源已锁定/);

const report = app.reportBody();
for (let i = 1; i <= 6; i++) {
  assert.equal((report.match(new RegExp(`id="report-reference-${i}"`, 'g')) || []).length, 1);
}
for (const item of items) assert.ok(report.includes(item.chunk.text), `${item.id} must survive in report appendix`);
assert.match(report, /href="https:\/\/www\.shfe\.com\.cn/);
assert.match(report, /target="_blank" rel="noopener noreferrer"/);
assert.doesNotMatch(report, /2026-|模拟|演示/);
assert.equal(JSON.stringify(window.CHAT_DEMO_DATA), originalFixture, 'rendering must not mutate frozen source fixtures');

const version1 = app.captureResponseVersion();
assert.notEqual(version1.retrieval, app.state.retrieval);
assert.equal(version1.retrieval.knowledge.completed, 6);
assert.equal(version1.retrieval.web.completed, 4);
assert.equal(version1.calculation.status, 'done');
assert.equal(version1.calculation.completed, 3);
assert.notEqual(version1.calculation, app.state.calculation, 'calculation progress must be copied into each response version');
assert.notEqual(version1.calculationInputs, calculationInputs, 'calculation inputs must be saved independently of the fixture');
assert.equal(JSON.stringify(version1.calculationInputs), JSON.stringify(calculationInputs));
app.state.versionHistory = [version1];
app.state.versionNumber = 2;
app.state.thoughtRevision = '核对交割和锁货条件';
app.state.currentOutcome = app.createRevisionOutcome(app.state.thoughtRevision, 2);
app.state.calculation = app.createCalculationState();
app.state.retrieval = app.createRetrievalState();
assert.equal(app.activeRetrieval().knowledge.status, 'pending');
assert.equal(version1.retrieval.knowledge.status, 'done');
assert.equal(app.activeCalculation().status, 'pending');
assert.equal(version1.calculation.status, 'done', 'a new run cannot reset the saved calculation');
app.state.verification = app.createVerificationState(true);
app.state.waitingFor = 'verification';
assert.equal(app.setVerificationChoice('current'), true);
assert.equal(app.activeVerification().web.choice, 'current');
assert.equal(version1.verification.web.choice, 'compare', 'historical verification must be a separate snapshot');
assert.match(app.activeSources().find((s) => s.id === 'spot-quotes').sourceVersion, /v2/);
assert.match(app.reportBody(), /不同品牌与仓库的可交付条件存在明显差异/);
app.setAnalysisVersion('1');
assert.equal(app.activeRetrieval().knowledge.completed, 6);
assert.equal(app.activeRetrieval().web.completed, 4);
assert.equal(app.activeCalculation().status, 'done');
assert.equal(app.activeCalculation().completed, 3);
assert.equal(app.calculationContext().inputs, version1.calculationInputs);
assert.match(app.renderCalculationRow(), /至少约 188 万元/, 'historical versions must render their saved calculation inputs');
assert.equal(app.activeVerification().web.choice, 'compare');
assert.equal(app.setVerificationChoice('current'), false, 'historical replies cannot be edited');
const historicalMarkup = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
assert.doesNotMatch(historicalMarkup, /data-action="(?:change-verification-choice|choose-verification|submit-verification-reply)"/);
const historicalPending = evidence.renderVerificationItems('web', app.evidenceContext(), app.createVerificationState(true).web);
assert.doesNotMatch(historicalPending, /data-action="(?:change-verification-choice|choose-verification|submit-verification-reply)"/);
app.state.verification = app.createVerificationState(true);
app.state.waitingFor = 'verification';
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'viewing a historical response must hide even a pending current-version prompt');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
assert.match(app.activeSources().find((s) => s.id === 'spot-quotes').sourceVersion, /v1/);
assert.doesNotMatch(app.reportBody(), /不同品牌与仓库的可交付条件存在明显差异/);
assert.equal(JSON.stringify(version1.result), JSON.stringify(window.CHAT_DEMO_DATA.scenario.result));

// Exercise the unified HTML bootstrap and launcher without a browser DOM.
const entry = await read('index.html');
const inlineBootstrap = entry.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
assert.ok(inlineBootstrap, 'unified entry must set its initial mode');
assert.match(entry, /<script\s+src="src\/launcher\.js(?:\?[^"\s]*)?"\s*>/, 'unified entry must load the launcher');

async function launch(hash) {
  const appended = [];
  const events = new Map();
  let reloads = 0;
  const launcherWindow = {
    location: { hash, reload() { reloads += 1; } }, history: { replaceState(_s, _t, value) { launcherWindow.location.hash = value; } },
    addEventListener(type, fn) { events.set(type, fn); }
  };
  const appendChild = (node) => { appended.push(node.href || node.src); node.onload(); };
  const launcherDocument = {
    documentElement: { dataset: {} }, getElementById() { return element(); },
    createElement() { return { dataset: {} }; }, head: { appendChild }, body: { appendChild }
  };
  const launcherContext = { window: launcherWindow, document: launcherDocument };
  vm.runInNewContext(inlineBootstrap, launcherContext);
  vm.runInNewContext(launcherSource, launcherContext);
  await new Promise((resolveTick) => setImmediate(resolveTick));
  return { window: launcherWindow, document: launcherDocument, appended, events, get reloads() { return reloads; } };
}
for (const blank of ['', '#', '#/']) {
  const result = await launch(blank);
  assert.equal(result.window.location.hash, '#/client2/chat/copper-decision');
  assert.equal(result.window.DataIntelligenceDemo.mode, 'client2');
  assert.ok(result.appended.some((path) => path.startsWith('src/client2/app.js')));
  assert.ok(result.appended.some((path) => path.startsWith('src/client2/calculation.js')));
  assert.ok(result.appended.some((path) => path.startsWith('assets/css/client2/calculation.css')));
  assert.ok(result.appended.some((path) => path.startsWith('assets/css/client2/process.css')));
  assert.ok(result.appended.findIndex((path) => path.startsWith('src/client2/calculation.js')) < result.appended.findIndex((path) => path.startsWith('src/client2/app.js')));
  assert.ok(!result.appended.some((path) => path.startsWith('src/client/app.js')));
  for (const asset of result.appended) await readFile(resolve(root, asset.split('?')[0]));
}
for (const [route, mode] of [['#/chat/copper-decision', 'client'], ['#/agent-api', 'client'], ['#/knowledge', 'ops'], ['#/client2/chat/new', 'client2']]) {
  const result = await launch(route);
  assert.equal(result.window.location.hash, route);
  assert.equal(result.window.DataIntelligenceDemo.mode, mode);
}

// Stop the previous entry's handler before reload, or it can rewrite the new hash.
for (const [from, to] of [
  ['#/chat/copper-decision', '#/client2/chat/copper-decision'],
  ['#/client2/chat/copper-decision', '#/chat/copper-decision'],
  ['#/knowledge', '#/client2/chat/copper-decision']
]) {
  const result = await launch(from);
  result.window.location.hash = to;
  let stopped = false;
  result.events.get('hashchange')({ stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, true, 'mode switch must prevent the old app from rewriting its target');
  assert.equal(result.reloads, 1);
  assert.equal(result.window.location.hash, to);
}
const sameMode = await launch('#/client2/chat/copper-decision');
sameMode.window.location.hash = '#/client2/chat/new';
sameMode.events.get('hashchange')({ stopImmediatePropagation() { throw new Error('same-entry routing must not be stopped'); } });
assert.equal(sameMode.reloads, 0);

console.log('client2 evidence flow: passed (unified entry, ranking, progressive checks, reply pause, cancellation, report references, immutable response versions)');
