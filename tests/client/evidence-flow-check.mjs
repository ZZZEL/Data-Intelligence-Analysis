import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '../..');
const read = async (file) => (await readFile(resolve(root, file), 'utf8')).replace(/\r\n/g, '\n');
const [fixture, evidenceSource, calculationSource, appSource, launcherSource] = await Promise.all([
  read('src/client/fixture.js'), read('src/client/evidence.js'), read('src/client/calculation.js'), read('src/client/app.js'), read('src/launcher.js')
]);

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
  Intl, NodeFilter: { SHOW_TEXT: 4 }, location: { hash: '#/chat/copper-decision' },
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
    openProcessDetails, refreshVerification, toggleProcess, renderRetrievalItems, activeRetrieval, createRetrievalState, runRetrieval,
    renderSourceIndex, sourceKindMeta,
    createCalculationState, activeCalculation, calculationContext, renderCalculationRow,
    runCalculation, runExecutionItem, thoughtEditingAvailable, updateThinkingDisclosure,
    scrollToLatest, pauseReplay, cancelPendingWork };
})(window, document);`);
assert.ok(exposed !== appSource, 'application must expose test hooks without changing production code');
vm.runInContext(exposed, context);
const app = window.__TEST__;
const evidence = window.Client2Evidence;
const calculation = window.Client2Calculation;
const conflict = window.CHAT_DEMO_DATA.scenario.verificationConflict;
const procurement = conflict.sources.find((source) => source.choice === 'procurement');
const warehouse = conflict.sources.find((source) => source.choice === 'warehouse');
const formatQuantity = (source) => new Intl.NumberFormat('zh-CN').format(source.quantity);

function probeDrawerScrolling() {
  const dialogRoot = roots.get('dialog-root');
  const previousQuery = dialogRoot.querySelector;
  const previousFrame = window.requestAnimationFrame;
  const queuedFrames = [];
  const body = { ...element(), scrollTop: 40, clientHeight: 400, scrollHeight: 1200 };
  body.getBoundingClientRect = () => ({ top: 100, bottom: 500, height: 400 });
  const records = [
    { id: 'web-duplicates', offset: 30 },
    { id: 'web-crosscheck', offset: 500, headerOffset: 72 }
  ].map(({ id, offset, headerOffset }) => {
    const header = headerOffset === undefined ? null : {
      getBoundingClientRect: () => ({ top: 100 + offset + headerOffset - body.scrollTop, height: 32 })
    };
    return {
      ...element(), dataset: { verificationRecord: id }, header,
      querySelector: (selector) => selector === 'header' ? header : null,
      getBoundingClientRect: () => ({ top: 100 + offset - body.scrollTop, height: 240 }),
      scrollIntoView() { assert.fail('record targeting must scroll only the drawer, not the document'); }
    };
  });
  body.querySelectorAll = (selector) => selector === '[data-verification-record]' ? records : [];
  dialogRoot.querySelector = (selector) => selector === '.dialog-body' ? body : null;
  window.requestAnimationFrame = (callback) => { queuedFrames.push(callback); return queuedFrames.length; };
  return {
    body, records, queuedFrames,
    flush() { while (queuedFrames.length) queuedFrames.shift()(16); },
    restore() { dialogRoot.querySelector = previousQuery; window.requestAnimationFrame = previousFrame; }
  };
}

function assertSelectedSource(markup, source) {
  assert.ok(markup.includes(source.title), 'the outcome must identify the selected source');
  assert.ok(markup.includes(formatQuantity(source)), 'the outcome must retain the selected source quantity');
  assert.doesNotMatch(markup, /事实已核实|冲突已解决|待核实差额|补充锁货凭证|补充条件情景对比/);
}

function sourceRows(markup) {
  const rows = new Map();
  for (const match of markup.matchAll(/<li\b[^>]*\bdata-verification-source="([^"]+)"[^>]*>[\s\S]*?<\/li>/g)) {
    assert.ok(!rows.has(match[1]), 'each source appears once in its process record');
    rows.set(match[1], match[0]);
  }
  return rows;
}

function assertCurrentStep(markup, recordId) {
  const current = [...markup.matchAll(/<(?:div|section)\b[^>]*\baria-current="step"[^>]*>/g)];
  assert.equal(current.length, 1, 'each view must identify exactly one current verification step');
  assert.ok(current[0][0].includes('data-verification-record="' + recordId + '"'), 'both views must identify the same active record');
  assert.match(current[0][0], /class="[^"]*\bis-current\b[^"]*"/);
  assert.equal((markup.match(/class="c2-verification-current-label">当前步骤<\/span>/g) || []).length, 1);
}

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
assert.equal(window.location.hash, '#/chat/copper-decision');
assert.doesNotMatch(roots.get('app').innerHTML, /用户端 2|查看原版|href="#\/client2/);
assert.match(roots.get('app').innerHTML, /href="#\/chat\/new"/);
assert.match(roots.get('app').innerHTML, /href="#\/agent-api"/);
assert.equal(app.state.scenarioStarted, false);
assert.equal(app.state.stage, 0);
assert.equal(app.activeCalculation().status, 'pending');
assert.equal(app.activeCalculation().completed, 0);
assert.match(app.renderCalculationRow(), /hidden/, 'calculation is hidden before analysis');
assert.equal(app.state.composerDraft, window.CHAT_DEMO_DATA.scenario.originalQuestion);
assert.equal(app.state.pendingFiles.length, window.CHAT_DEMO_DATA.scenario.attachments.length);
assert.match(roots.get('app').innerHTML, /<h1[^>]*>开始一次数据智能分析<\/h1>/);
assert.ok(roots.get('app').innerHTML.includes('输入问题并上传资料，我会先理解目标、确认分析思路，再制定执行计划。'));
assert.doesNotMatch(roots.get('app').innerHTML, /<h1[^>]*>铜采购签约决策<\/h1>/);
assert.doesNotMatch(roots.get('app').innerHTML, /aria-label="数据智能分析回复"|data-verification-step=/);
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'the prefilled case must not show choices before sending');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
for (const attachment of window.CHAT_DEMO_DATA.scenario.attachments) {
  assert.ok(roots.get('app').innerHTML.includes(attachment.name), 'the draft must retain all scenario attachments');
}
window.location.hash = '#/chat/new';
app.handleRoute();
assert.equal(app.state.activeSessionId, 'new');
for (const [alias, canonical, sessionId] of [
  ['#/client2', '#/chat/copper-decision', 'copper-decision'],
  ['#/client2/', '#/chat/copper-decision', 'copper-decision'],
  ['#/client2/chat/new', '#/chat/new', 'new'],
  ['#/client2/chat/copper-decision', '#/chat/copper-decision', 'copper-decision']
]) {
  window.location.hash = alias;
  app.handleRoute();
  assert.equal(window.location.hash, canonical, 'legacy bookmarks normalize to the single client route');
  assert.equal(app.state.activeSessionId, sessionId);
}
window.location.hash = '#/client2/agent-api';
app.handleRoute();
assert.equal(window.location.hash, '#/agent-api');
assert.equal(app.state.view, 'agent-api');
window.location.hash = '#/chat/copper-decision';
app.handleRoute();
assert.equal(app.state.activeSessionId, 'copper-decision');

// The client leaves operations routes to the unified launcher.
for (const route of ['#/knowledge', '#/api-access']) {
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
  const control = { dataset: { action, ...data }, closest(selector) { return selector === '[data-action]' ? control : null; } };
  listeners.get('click')({ target: control, preventDefault() {} });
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
assert.doesNotMatch(checkpointMarkup, /c2-verification-followup|data-conflict-source|data-verification-source/, 'the timeline keeps only concise process results');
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
  if (id.startsWith('verification-')) {
    assert.equal(app.state.dialog.title, '证据核验详情', 'every verification drawer has one generic title');
    assert.equal((app.state.dialog.body.match(/class="c2-verification-detail-section(?:\s[^"]*)?"/g) || []).length, 2);
  }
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

// Targeting a conflict waits for its drawer layout and never moves another
// drawer after the user closes it, opens something else, or starts a new run.
const drawerProbe = probeDrawerScrolling();
try {
  const pageScroll = document.body.scrollTop;
  app.openProcessDetails('verification-web');
  assert.equal(drawerProbe.queuedFrames.length, 0, 'ordinary detail opening must not force a record scroll');
  assert.equal(drawerProbe.body.scrollTop, 40);
  app.openProcessDetails('verification-web', 'web-crosscheck');
  assert.ok(drawerProbe.queuedFrames.length > 0, 'record positioning waits for layout');
  assert.equal(drawerProbe.body.scrollTop, 40);
  drawerProbe.flush();
  const targetTop = drawerProbe.records[1].header.getBoundingClientRect().top;
  assert.ok(targetTop >= 100 && targetTop < 148, 'the record heading, rather than its section container, must begin near the drawer top');
  assert.equal(document.body.scrollTop, pageScroll, 'record targeting must leave page scrolling alone');

  drawerProbe.body.scrollTop = 40;
  app.openProcessDetails('verification-web', 'web-duplicates');
  drawerProbe.flush();
  const fallbackTop = drawerProbe.records[0].getBoundingClientRect().top;
  assert.ok(fallbackTop >= 100 && fallbackTop < 148, 'records without a header remain locatable');

  drawerProbe.body.scrollTop = 40;
  const timelineControl = { dataset: { action: 'inspect-process', processId: 'verification-web' } };
  const timelineRecord = { dataset: { verificationRecord: 'web-crosscheck' } };
  const timelineText = {
    closest(selector) {
      return selector === '[data-action]' ? timelineControl : selector === '[data-verification-record]' ? timelineRecord : null;
    }
  };
  listeners.get('click')({ target: timelineText, preventDefault() {} });
  assert.equal(app.state.dialog.processId, 'verification-web');
  drawerProbe.flush();
  const clickedHeaderTop = drawerProbe.records[1].header.getBoundingClientRect().top;
  assert.ok(clickedHeaderTop >= 100 && clickedHeaderTop < 148, 'clicking a timeline record must target that record heading in the drawer');

  drawerProbe.body.scrollTop = 40;
  app.openProcessDetails('verification-web', 'missing-record');
  drawerProbe.flush();
  assert.equal(drawerProbe.body.scrollTop, 40, 'missing records must not reposition the drawer');

  for (const cancel of [
    () => clickAction('close-dialog'),
    () => app.openProcessDetails('verification-knowledge'),
    () => { app.state.runId += 1; }
  ]) {
    drawerProbe.body.scrollTop = 40;
    app.openProcessDetails('verification-web', 'web-crosscheck');
    cancel();
    drawerProbe.flush();
    assert.equal(drawerProbe.body.scrollTop, 40, 'a stale positioning callback must not move the current view');
  }
} finally {
  drawerProbe.restore();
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
for (const record of records) {
  assert.ok(record.processSources.length, 'all verification kinds describe the source content before their outcome');
  const detail = evidence.renderVerificationDetailCopy(record, true, { status: 'waiting', choice: null });
  const rows = sourceRows(detail);
  assert.equal(rows.size, record.processSources.length);
  for (const [index, source] of record.processSources.entries()) {
    const row = rows.get(source.id);
    assert.ok(row, 'each process source has its own row');
    for (const content of ['来源' + (index + 1), source.title, source.content]) assert.ok(row.includes(content));
    if (source.locator) assert.ok(row.includes(source.locator));
  }
  assert.ok(detail.indexOf('处理过程') < detail.indexOf('data-verification-source='));
  if (record.choiceOptions?.length) {
    assert.doesNotMatch(detail, /data-verification-result|处理结果|等待选择/, 'a record awaiting a choice must not display a result block');
  } else {
    assert.ok(detail.lastIndexOf('</li>') < detail.indexOf('处理结果'));
    assert.ok(detail.includes(record.result), 'automatically completed records retain their result while another record awaits a choice');
  }
  assert.equal(detail.includes('c2-conflict-highlight'), Boolean(record.conflict));
  assert.doesNotMatch(detail, /c2-conflict-source__quantity|<h4>来源对比<\/h4>|c2-conflict-subject/);
}

// The detail component also accepts unrelated textual evidence and any number
// of sources; these cases must not inherit the copper example's presentation.
const genericSources = [
  { id: 'policy-a', title: '出差制度', locator: '第 3 条', content: '出差申请需部门负责人批准。' },
  { id: 'policy-b', title: '审批记录', content: '部门负责人已批准本次申请。' },
  { id: 'policy-c', title: '补充说明', locator: '附录', content: '特殊事项另行审批。' }
];
for (const count of [1, 3]) {
  const generic = { input: '核对审批材料', result: '已保留适用材料。', processSources: genericSources.slice(0, count) };
  const markup = evidence.renderVerificationDetailCopy(generic, true, { status: 'done' });
  assert.equal(sourceRows(markup).size, count);
  assert.ok(markup.includes(genericSources[count - 1].content));
  assert.match(markup, /已保留适用材料/);
  assert.doesNotMatch(markup, /c2-conflict-highlight|已锁定|2,000|1,200|铜|吨/);
  const pending = evidence.renderVerificationDetailCopy(generic, false, { status: 'running' });
  assert.match(pending, /核对审批材料|正在核验/);
  assert.equal(sourceRows(pending).size, 0, 'a running check must not show source details before completion');
  assert.ok(!pending.includes(generic.result));
}
const escapedDetail = evidence.renderVerificationDetailCopy({
  input: '核对特殊字符', result: '保留 A&B 的说明',
  processSources: [{ id: 'literal', title: 'A&B 文档', locator: '章节 <一>', content: '范围 <待确认> & 保留说明' }],
  conflict: { text: 'A&B 对 <范围> 的说明不一致' }
}, true, { status: 'done' });
assert.ok(escapedDetail.includes('A&amp;B 文档'));
assert.ok(escapedDetail.includes('章节 &lt;一&gt;'));
assert.ok(escapedDetail.includes('范围 &lt;待确认&gt; &amp; 保留说明'));
assert.ok(escapedDetail.includes('A&amp;B 对 &lt;范围&gt; 的说明不一致'));
assert.doesNotMatch(escapedDetail, /<待确认>|<范围>|<一>/);

for (const group of ['knowledge', 'web']) {
  const groupRecords = records.filter((record) => record.group === group);
  const pending = app.createVerificationState(false);
  assert.equal(evidence.renderVerificationItems(group, app.evidenceContext(), pending[group]), '');
  const first = evidence.renderVerificationItems(group, app.evidenceContext(), { status: 'running', completed: 0 });
  assertCurrentStep(first, groupRecords[0].id);
  assert.ok(first.includes(groupRecords[0].input));
  assert.doesNotMatch(first, /data-verification-source=/, 'a running check must not reveal its future evidence');
  assert.ok(!first.includes(groupRecords[1].input), 'later checks appear progressively');
  const secondProgress = { status: 'running', completed: 1 };
  const second = evidence.renderVerificationItems(group, app.evidenceContext(), secondProgress);
  assertCurrentStep(second, groupRecords[1].id);
  assert.ok(second.includes(groupRecords[0].category));
  assert.ok(second.includes(groupRecords[0].result));
  assert.doesNotMatch(second, /data-verification-source=|c2-verification-followup/, 'completed checks retain only the category and result in the timeline');
  assert.ok(second.includes(groupRecords[1].input));
  assert.equal((second.match(/class="c2-verification-item__result"/g) || []).length, 2);
  const drawer = evidence.renderVerificationGroup(group, app.evidenceContext(), { ...pending, [group]: secondProgress });
  assertCurrentStep(drawer, groupRecords[1].id);
  const partialRows = sourceRows(drawer);
  assert.equal(partialRows.size, groupRecords[0].processSources.length);
  for (const source of groupRecords[0].processSources) assert.ok(partialRows.has(source.id));
  for (const source of groupRecords[1].processSources) assert.ok(!partialRows.has(source.id), 'later checks must not reveal their source details');
  assert.match(drawer, /<h4>处理过程<\/h4>/);
  assert.match(drawer, /<h4>处理结果<\/h4>/);
  assert.ok(drawer.includes(groupRecords[0].result));
  for (const record of groupRecords) {
    assert.ok(drawer.includes('<h3 class="c2-verification-category">' + record.category + '</h3>'));
    assert.ok(!drawer.includes(record.title), 'redundant verification subheadings are removed');
  }
  assert.match(drawer, /正在核验/);
  assert.equal((drawer.match(/class="c2-verification-detail-section(?:\s[^"]*)?"/g) || []).length, 2);
  assert.doesNotMatch(drawer + second, /<button\b|<a\b|<summary\b|role="button"|data-action=/, 'step contents have no independent controls');
  assert.doesNotMatch(drawer, /查看依据|c2-verification-source-names|来源：/);
  for (const record of records.filter((entry) => entry.group !== group)) {
    assert.ok(!drawer.includes('data-verification-record="' + record.id + '"'), 'each process opens only its own group');
  }
}
const waitingGroup = evidence.renderVerificationGroup('web', app.evidenceContext(), app.activeVerification());
assert.equal((waitingGroup.match(/class="c2-verification-detail-section(?:\s[^"]*)?"/g) || []).length, 2, 'human confirmation belongs to information corroboration, not a fifth item');
assertCurrentStep(waitingGroup, 'web-crosscheck');
assert.match(waitingGroup, /data-verification-record="web-crosscheck"[^>]*><header><span class="c2-verification-number">02<\/span><h3 class="c2-verification-category">多源比对<\/h3><span class="c2-verification-current-label">当前步骤<\/span><\/header>/, 'the numbered comparison heading must carry the current-step label');
assert.ok(waitingGroup.includes(conflict.title), 'the drawer must name the field that conflicts');
const waitingDetail = evidence.renderVerificationDetailCopy(records.find((record) => record.conflict), true, { status: 'waiting', choice: null });
const waitingRows = sourceRows(waitingDetail);
assert.equal(waitingRows.size, 2, 'the conflict uses the same compact source rows as other checks');
for (const source of conflict.sources) assert.ok(waitingGroup.includes(source.excerpt));
assert.match(waitingGroup, /冲突点/);
assert.doesNotMatch(waitingDetail, /data-verification-result|处理结果|等待选择/, 'the waiting comparison exposes evidence and conflict without a premature result');
assert.equal((waitingGroup.match(/data-verification-result/g) || []).length, 1, 'the drawer keeps only the other completed record’s result until a choice is made');
assert.doesNotMatch(waitingGroup, /等待选择/);
assert.doesNotMatch(waitingGroup, /待核实差额|占首批需求|补充锁货凭证|报价没有承诺可供数量/, 'the conflict should require only a source choice');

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
assert.equal(app.state.dialog, null, 'ordinary completed checks must not open a drawer');
const automaticDrawerProbe = probeDrawerScrolling();
try {
  assert.equal(await app.runVerificationGroup('web', app.state.runId), false, 'web verification must pause before continuing to the answer');
  assert.equal(app.state.dialog.kind, 'verification-results');
  assert.equal(app.state.dialog.processId, 'verification-web', 'a conflict needing a choice must open its details automatically');
  assert.equal(app.state.dialog.title, '证据核验详情');
  assert.match(app.state.dialog.body, /data-verification-record="web-crosscheck"/);
  assertCurrentStep(app.state.dialog.body, 'web-crosscheck');
  for (const source of conflict.sources) assert.ok(app.state.dialog.body.includes(source.excerpt));
  automaticDrawerProbe.flush();
  assert.ok(automaticDrawerProbe.body.scrollTop > 400, 'automatic opening must target the conflict instead of the first check');
  const automaticHeaderTop = automaticDrawerProbe.records[1].header.getBoundingClientRect().top;
  assert.ok(automaticHeaderTop >= 100 && automaticHeaderTop < 148, 'automatic conflict positioning must show the numbered current-step heading');
  clickAction('close-dialog');
  app.refreshVerification();
  assert.equal(app.state.dialog, null, 'refreshing a waiting check must respect a user-closed drawer');
} finally {
  automaticDrawerProbe.restore();
}
assert.equal(app.state.waitingFor, 'verification');
assert.equal(app.state.replaying, false);
assert.equal(app.activeVerification().web.choice, null);
assert.equal(app.state.processExpanded['verification-web'], true, 'waiting verification remains expanded');
const waitingMarkup = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
assertCurrentStep(waitingMarkup, 'web-crosscheck');
assert.doesNotMatch(waitingMarkup, /data-action="choose-verification"/, 'the running timeline only records that a reply is pending');
assert.doesNotMatch(waitingMarkup, /c2-verification-followup|data-conflict-source|data-verification-source/, 'the large comparison card must not return to the timeline');
assert.match(waitingMarkup, /冲突/);
assert.doesNotMatch(waitingMarkup, /待核实差额|占首批需求|补充锁货凭证|报价没有承诺可供数量/);
assert.match(app.renderAnalysisMessage(), /<strong>证据核验<\/strong>/);
assert.doesNotMatch(app.renderAnalysisMessage(), /证据核验 · 等待回复/);
const waitingPrompt = composerPrompt(app.renderComposer()).content;
assert.match(waitingPrompt, /id="c2-verification-prompt-title">请做出选择<\/strong>/);
assert.doesNotMatch(waitingPrompt, /c2-verification-prompt-reason|<p\b|待核实差额|补充锁货凭证/, 'the composer prompt contains only its title and two source choices');
assert.match(waitingPrompt, /data-choice="procurement"/);
assert.match(waitingPrompt, /data-choice="warehouse"/);
assert.ok(waitingPrompt.includes(evidence.verificationChoiceCopy({ choice: 'procurement' })));
assert.ok(waitingPrompt.includes(evidence.verificationChoiceCopy({ choice: 'warehouse' })));
for (const option of conflict.options) assert.equal(evidence.verificationChoiceCopy({ choice: option.value }), option.label);
assert.equal((waitingPrompt.match(/data-action="choose-verification"/g) || []).length, 2);
assert.equal((waitingPrompt.match(/<button\b/g) || []).length, 2, 'choosing an option requires no extra submit or confirm button');
assert.doesNotMatch(waitingPrompt, /<input\b|<textarea\b|submit-verification-reply/);
assert.equal(evidence.renderVerificationPrompt(undefined), '');
for (const status of ['pending', 'running', 'done']) {
  assert.equal(evidence.renderVerificationPrompt({ status, choice: null }), '', `no choices should be shown while ${status}`);
}
assert.equal(evidence.renderVerificationPrompt({ status: 'waiting', choice: 'procurement' }), '', 'an accepted reply must never display options again');
const genericOptions = [
  { value: 'continue', label: '继续分析' },
  { value: 'hold', label: '暂缓处理' },
  { value: 'retain', label: '保留 A&B 的说明' }
];
const genericPrompt = evidence.renderVerificationPrompt({ status: 'waiting', choice: null }, genericOptions);
assert.equal((genericPrompt.match(/data-action="choose-verification"/g) || []).length, 3, 'the prompt must support choices unrelated to a pair of sources');
for (const option of genericOptions) assert.ok(genericPrompt.includes('data-choice="' + option.value + '"'));
assert.ok(genericPrompt.includes('继续分析'));
assert.ok(genericPrompt.includes('暂缓处理'));
assert.ok(genericPrompt.includes('保留 A&amp;B 的说明'));
assert.doesNotMatch(genericPrompt, /采用来源|2,000|1,200|吨/);
const genericChoiceDetail = evidence.renderVerificationDetailCopy({
  input: '核对审批材料', result: '等待处理', processSources: genericSources,
  conflict: { text: '审批材料的适用范围不一致' }, choiceOptions: genericOptions
}, true, { status: 'done', choice: 'hold' });
assert.ok(genericChoiceDetail.includes('已选择：暂缓处理'), 'the result uses the selected generic option instead of a source-specific template');
assert.match(genericChoiceDetail, /data-verification-result><h4>处理结果<\/h4>/, 'an accepted generic choice restores the result block');
assert.doesNotMatch(genericChoiceDetail, /继续分析|已锁定|2,000|1,200|吨/);
assert.doesNotMatch(waitingMarkup, /<input\b|<textarea\b|data-verification-reply|submit-verification-reply/);
assert.doesNotMatch(waitingMarkup, /未采用“货源已锁定”的结论/, 'the timeline must not retain the previous evidence-gap scenario');

const sourcesBeforeChoice = JSON.stringify(app.activeSources());
const beforeInvalid = JSON.stringify(app.activeVerification());
assert.equal(app.setVerificationChoice('custom', '   '), false);
assert.equal(app.setVerificationChoice('custom', '请增加一个情景'), false, 'only the two displayed reply options are accepted');
assert.equal(app.setVerificationChoice('unknown'), false);
assert.equal(app.setVerificationChoice('current'), false, 'the previous analysis-mode choice is no longer accepted');
assert.equal(app.setVerificationChoice('compare'), false, 'the previous two-scenario choice is no longer accepted');
assert.equal(JSON.stringify(app.activeVerification()), beforeInvalid);
app.openProcessDetails('verification-web');
const choiceDialog = app.state.dialog;
const choiceDialogMarkup = roots.get('dialog-root').innerHTML;
const beforeChoiceRunId = app.state.runId;
const beforeChoiceReplaying = app.state.replaying;
assert.ok(choiceDialogMarkup.length, 'the choice interaction starts with an open details drawer');
clickAction('choose-verification', { choice: 'unknown' });
assert.equal(app.state.dialog, choiceDialog, 'an invalid choice must not close the drawer');
assert.equal(roots.get('dialog-root').innerHTML, choiceDialogMarkup);
assert.equal(JSON.stringify(app.activeVerification()), beforeInvalid);
assert.equal(app.state.waitingFor, 'verification');
assert.equal(app.state.runId, beforeChoiceRunId, 'an invalid choice must not start a continuation');
assert.equal(app.state.replaying, beforeChoiceReplaying);
clickAction('choose-verification', { choice: 'procurement' });
assert.equal(app.state.dialog, null, 'accepting a displayed choice must close the details drawer');
assert.equal(roots.get('dialog-root').innerHTML, '', 'accepting a displayed choice must remove the drawer DOM');
assert.equal(app.state.runId, beforeChoiceRunId + 1, 'accepting a choice starts a new continuation run');
assert.equal(app.state.replaying, true, 'analysis must resume after the drawer closes');
assert.equal(app.state.waitingFor, null);
assert.equal(app.activeVerification().web.status, 'done');
assert.equal(app.state.processExpanded['verification-web'], false, 'accepting a reply collapses the completed verification');
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'accepting a choice must remove the composer prompt immediately');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
assert.equal(app.setVerificationChoice('warehouse'), false, 'a repeated click must not replace an accepted decision');
assert.equal(app.activeVerification().web.choice, 'procurement');
app.openProcessDetails('verification-web');
const reopenedChoiceDialog = app.state.dialog;
const reopenedChoiceMarkup = roots.get('dialog-root').innerHTML;
const beforeRepeatedChoice = JSON.stringify(app.activeVerification());
clickAction('choose-verification', { choice: 'warehouse' });
assert.equal(app.state.dialog, reopenedChoiceDialog, 'a stale repeated choice must not close a newly opened drawer');
assert.equal(roots.get('dialog-root').innerHTML, reopenedChoiceMarkup);
assert.equal(JSON.stringify(app.activeVerification()), beforeRepeatedChoice);
assert.equal(app.state.runId, beforeChoiceRunId + 1, 'a repeated choice must not restart analysis');
assert.equal(app.state.replaying, true);
clickAction('close-dialog');
// This DOM stub has no thought segments, so continuation returns before rendering.
await Promise.resolve();
app.state.replaying = beforeChoiceReplaying;
const acceptedReply = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
const acceptedDrawer = evidence.renderVerificationGroup('web', app.evidenceContext(), app.activeVerification());
assert.equal((acceptedDrawer.match(/data-verification-result/g) || []).length, 2, 'both records display results once the choice is accepted');
assert.ok(acceptedDrawer.includes('已选择：' + evidence.verificationChoiceCopy({ choice: 'procurement' })));
assert.doesNotMatch(acceptedReply + acceptedDrawer, /aria-current="step"|\bis-current\b|c2-verification-current-label/, 'accepting a choice must clear the current-step indication in both views');
assert.doesNotMatch(acceptedReply, /data-action="change-verification-choice"|>修改</, 'an accepted reply is immediately read-only');
assert.doesNotMatch(acceptedReply, /c2-verification-followup|data-conflict-source|data-verification-source/, 'the adopted choice remains a concise result without a comparison card');
assert.ok(acceptedReply.includes(evidence.verificationChoiceCopy({ choice: 'procurement' })));
assert.doesNotMatch(acceptedReply, /<strong>等待选择<\/strong>|暂停 · 需要你选择|请在输入框上方选择/);
const acceptedState = JSON.stringify(app.activeVerification());
clickAction('change-verification-choice');
assert.equal(JSON.stringify(app.activeVerification()), acceptedState, 'the removed modify action cannot reopen the decision');
assert.equal(app.state.waitingFor, null);
assertSelectedSource(app.verificationResultMarkdown(), procurement);
assertSelectedSource(app.reportBody(), procurement);
assert.equal(app.calculationContext().inputs.quantityTonnes, 2000, 'selected locked stock must not replace the contractual supply quantity');
assert.equal(JSON.stringify(app.activeSources()), sourcesBeforeChoice, 'selecting a source must not rewrite source facts');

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
assert.equal((finalWebGroup.match(/class="c2-verification-detail-section(?:\s[^"]*)?"/g) || []).length, 2);
assert.ok(finalWebGroup.includes('已选择：' + evidence.verificationChoiceCopy({ choice: 'procurement' })), 'the drawer outcome must preserve the adopted choice');
for (const source of conflict.sources) assert.ok(finalWebGroup.includes(source.excerpt), 'choosing an option must preserve original source evidence');
assert.doesNotMatch(finalWebGroup, /data-action="change-verification-choice"|data-action="choose-verification"/);
assert.doesNotMatch(finishedDisclosure.content, /data-answer-body="result"/);
assert.match(finishedDisclosure.after, /data-answer-body="result"/, 'the final answer must stay visible outside the collapsed process');
app.state.stage = preCompletedStage;

// Initial-thought editing becomes available when the thought process finishes,
// while the answer is still streaming. Opening or cancelling the editor leaves
// the current output running, but never moves the reader away from the editor.
const beforeEditingStage = app.state.stage;
const beforeEditingReplay = app.state.replaying;
const beforeEditingRunId = app.state.runId;
app.state.replaying = true;
app.state.stage = window.CHAT_DEMO_DATA.scenario.interaction.stage - 1;
assert.equal(app.thoughtEditingAvailable(), false);
assert.doesNotMatch(app.renderComposer() + app.renderAnalysisMessage(), /data-action="adjust-analysis-direction"/, 'editing is unavailable during the initial thought process');
clickAction('adjust-analysis-direction', { editOrigin: 'composer' });
assert.equal(app.state.thoughtEditorOpen, false, 'the click handler must also reject an early edit request');
assert.equal(app.state.runId, beforeEditingRunId);
assert.equal(app.state.replaying, true);

app.state.stage = window.CHAT_DEMO_DATA.scenario.interaction.stage;
assert.ok(app.state.stage < window.CHAT_DEMO_DATA.scenario.result.stage);
assert.equal(app.thoughtEditingAvailable(), true);
assert.match(app.renderComposer(), /data-action="adjust-analysis-direction"[^>]*>调整初始思考<\/button>/, 'the composer offers editing before the answer completes');
assert.match(app.renderAnalysisMessage(), /aria-label="编辑初始思考"/);
const editingPause = app.pauseReplay(500, app.state.runId);
const editingTimer = app.state.replayTimer;
clickAction('adjust-analysis-direction', { editOrigin: 'composer' });
assert.equal(app.state.thoughtEditorOpen, true);
assert.equal(app.state.thoughtEditorTarget, window.CHAT_DEMO_DATA.scenario.interaction.target);
assert.equal(app.state.thoughtEditorOrigin, 'composer');
assert.equal(app.state.runId, beforeEditingRunId, 'opening the editor must not invalidate the current output');
assert.equal(app.state.replayTimer, editingTimer, 'opening the editor must not cancel pending output');
assert.equal(app.state.replaying, true);
const editingScroller = roots.get('thread-scroll');
const beforeEditingScroll = editingScroller.scrollTop;
editingScroller.scrollTop = 0;
app.scrollToLatest(true);
assert.equal(editingScroller.scrollTop, 0, 'even forced output scrolling must pause while the user edits');
editingScroller.scrollTop = beforeEditingScroll;
assert.equal(await editingPause, true, 'output remains able to continue while the editor is open');
clickAction('cancel-thought-edit');
assert.equal(app.state.thoughtEditorOpen, false);
assert.equal(app.state.replaying, true, 'cancelling the editor must leave the current answer running');
assert.equal(app.state.runId, beforeEditingRunId);
clickAction('adjust-analysis-direction', { editOrigin: 'thought' });
assert.equal(app.state.thoughtEditorOpen, true);
assert.equal(app.state.thoughtEditorOrigin, 'thought');

const beforeDisclosureQuery = document.querySelector;
const editingDisclosure = { ...element(), open: true };
document.querySelector = (selector) => selector === '.c2-thinking-disclosure' ? editingDisclosure : beforeDisclosureQuery(selector);
try {
  app.state.stage = window.CHAT_DEMO_DATA.scenario.result.stage;
  app.state.replaying = false;
  app.updateThinkingDisclosure(true);
  assert.equal(editingDisclosure.open, true, 'answer completion must not collapse an open thought editor');
  clickAction('cancel-thought-edit');
  assert.equal(app.state.thoughtEditorOpen, false);
  app.updateThinkingDisclosure(true);
  assert.equal(editingDisclosure.open, false, 'completed thought details may collapse once editing has ended');
} finally {
  document.querySelector = beforeDisclosureQuery;
  app.state.stage = beforeEditingStage;
  app.state.replaying = beforeEditingReplay;
}

app.state.verification = app.createVerificationState(false);
const cancelledRun = app.runVerificationGroup('knowledge', app.state.runId);
app.state.runId += 1;
assert.equal(await cancelledRun, false);
assert.equal(app.activeVerification().knowledge.completed, 0, 'a cancelled run must not publish later check results');
assert.equal(await app.runVerificationGroup('web', app.state.runId - 1), false);
assert.equal(app.activeVerification().web.status, 'pending', 'stale runs must not restart verification');

app.state.verification = app.createVerificationState(true);
app.state.waitingFor = 'verification';
assert.equal(app.setVerificationChoice('warehouse'), true);
assertSelectedSource(app.verificationResultMarkdown(), warehouse);
assert.equal(app.calculationContext().inputs.quantityTonnes, 2000, 'the second source still concerns locked stock, not contractual demand');

const report = app.reportBody();
assertSelectedSource(report, warehouse);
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
assert.equal(app.setVerificationChoice('procurement'), true);
assert.equal(app.activeVerification().web.choice, 'procurement');
assert.equal(version1.verification.web.choice, 'warehouse', 'historical verification must be a separate snapshot');
assertSelectedSource(app.verificationResultMarkdown(), procurement);
assert.match(app.activeSources().find((s) => s.id === 'spot-quotes').sourceVersion, /v2/);
assert.match(app.reportBody(), /不同品牌与仓库的可交付条件存在明显差异/);
app.setAnalysisVersion('1');
assert.equal(app.activeRetrieval().knowledge.completed, 6);
assert.equal(app.activeRetrieval().web.completed, 4);
assert.equal(app.activeCalculation().status, 'done');
assert.equal(app.activeCalculation().completed, 3);
assert.equal(app.calculationContext().inputs, version1.calculationInputs);
assert.match(app.renderCalculationRow(), /至少约 188 万元/, 'historical versions must render their saved calculation inputs');
assert.equal(app.activeVerification().web.choice, 'warehouse');
assertSelectedSource(app.verificationResultMarkdown(), warehouse);
assert.equal(app.setVerificationChoice('procurement'), false, 'historical replies cannot be edited');
assert.equal(app.thoughtEditingAvailable(), false);
assert.doesNotMatch(app.renderComposer() + app.renderAnalysisMessage(), /data-action="adjust-analysis-direction"/, 'historical responses must not offer an initial-thought editor');
const historicalRunId = app.state.runId;
clickAction('adjust-analysis-direction', { editOrigin: 'composer' });
assert.equal(app.state.thoughtEditorOpen, false, 'historical thought content remains read-only even if an old edit action is clicked');
assert.equal(app.state.runId, historicalRunId);
const historicalMarkup = evidence.renderVerificationItems('web', app.evidenceContext(), app.activeVerification().web);
assert.doesNotMatch(historicalMarkup, /data-action="(?:change-verification-choice|choose-verification|submit-verification-reply)"/);
assert.doesNotMatch(historicalMarkup, /aria-current="step"|\bis-current\b|c2-verification-current-label/, 'completed historical records must not show a current step from the latest run');
const historicalPending = evidence.renderVerificationItems('web', app.evidenceContext(), app.createVerificationState(true).web);
assert.doesNotMatch(historicalPending, /data-action="(?:change-verification-choice|choose-verification|submit-verification-reply)"/);
app.state.verification = app.createVerificationState(true);
app.state.waitingFor = 'verification';
assert.match(composerPrompt(app.renderComposer()).attributes, /\bhidden\b/, 'viewing a historical response must hide even a pending current-version prompt');
assert.doesNotMatch(app.renderComposer(), /data-action="choose-verification"/);
assert.match(app.activeSources().find((s) => s.id === 'spot-quotes').sourceVersion, /v1/);
assert.doesNotMatch(app.reportBody(), /不同品牌与仓库的可交付条件存在明显差异/);
assert.equal(JSON.stringify(version1.result), JSON.stringify(window.CHAT_DEMO_DATA.scenario.result));

// Applying an edited thought supersedes the old output only after submission,
// preserving that response as history before starting the revised analysis.
app.setAnalysisVersion('latest');
assert.equal(app.setVerificationChoice('procurement'), true);
app.state.stage = window.CHAT_DEMO_DATA.scenario.interaction.stage;
app.state.replaying = true;
const beforeRevisionRunId = app.state.runId;
const beforeRevisionVersion = app.state.versionNumber;
const beforeRevisionHistory = app.state.versionHistory.length;
let cancelledStreamTasks = 0;
const oldStreamTask = {
  cancel() {
    cancelledStreamTasks += 1;
    app.state.streamTasks.delete(oldStreamTask);
  }
};
app.state.streamTasks.add(oldStreamTask);
const oldOutputPause = app.pauseReplay(500, beforeRevisionRunId);
clickAction('adjust-analysis-direction', { editOrigin: 'composer' });
assert.equal(app.state.thoughtEditorOpen, true);
assert.equal(cancelledStreamTasks, 0, 'merely opening the editor leaves current stream tasks running');
assert.ok(app.state.streamTasks.has(oldStreamTask));
document.getElementById('thought-inline-input').value = '优先核验锁货来源，再评估签约条件。';
clickAction('apply-thought-edit');
assert.equal(cancelledStreamTasks, 1, 'submitting the edit cancels the superseded stream');
assert.equal(app.state.streamTasks.size, 0);
assert.equal(await oldOutputPause, false, 'a pending old output transition must not continue after submission');
assert.equal(app.state.runId, beforeRevisionRunId + 1);
assert.equal(app.state.thoughtEditorOpen, false);
assert.equal(app.state.thoughtRevision, '优先核验锁货来源，再评估签约条件。');
assert.equal(app.state.versionNumber, beforeRevisionVersion + 1);
assert.equal(app.state.versionHistory.length, beforeRevisionHistory + 1);
assert.equal(app.state.versionHistory.at(-1).verification.web.choice, 'procurement', 'the superseded response keeps its selected evidence');
assert.equal(app.state.replaying, true, 'the edited thought starts a new analysis');
assert.equal(app.state.stage, 0);
assert.equal(app.activeVerification().web.status, 'pending');
app.cancelPendingWork();
await Promise.resolve();
app.state.replaying = false;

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
  assert.equal(result.window.location.hash, '#/chat/copper-decision');
  assert.equal(result.window.DataIntelligenceDemo.mode, 'client');
  assert.equal(result.document.documentElement.dataset.demoMode, 'client');
  assert.deepEqual(Object.keys(result.window.DataIntelligenceDemo.manifests).sort(), ['client', 'ops'], 'one client manifest owns all user-interface assets');
  const assets = result.appended.map((path) => path.split('?')[0]);
  for (const file of ['src/client/evidence.js', 'src/client/calculation.js', 'src/client/report-export.js', 'src/client/app.js', 'assets/css/client/evidence.css', 'assets/css/client/calculation.css', 'assets/css/client/process.css']) {
    assert.ok(assets.includes(file), 'the canonical client must load ' + file);
  }
  for (const dependency of ['src/client/evidence.js', 'src/client/calculation.js', 'src/client/report-export.js']) {
    assert.ok(assets.indexOf(dependency) < assets.indexOf('src/client/app.js'));
  }
  assert.ok(!assets.some((path) => /\/client2\//.test(path)), 'the canonical client must not depend on the retired asset directory');
  for (const asset of result.appended) await readFile(resolve(root, asset.split('?')[0]));
}
for (const [route, canonical, mode] of [
  ['#/chat/copper-decision', '#/chat/copper-decision', 'client'],
  ['#/agent-api', '#/agent-api', 'client'],
  ['#/knowledge', '#/knowledge', 'ops'],
  ['#/client2', '#/chat/copper-decision', 'client'],
  ['#/client2/', '#/chat/copper-decision', 'client'],
  ['#/client2/chat/new', '#/chat/new', 'client'],
  ['#/client2/chat/copper-decision', '#/chat/copper-decision', 'client'],
  ['#/client2/agent-api', '#/agent-api', 'client']
]) {
  const result = await launch(route);
  assert.equal(result.window.location.hash, canonical);
  assert.equal(result.window.DataIntelligenceDemo.mode, mode);
}

// Stop the previous mode's handler before reload, or it can rewrite the new hash.
for (const [from, to, canonical] of [
  ['#/chat/copper-decision', '#/knowledge', '#/knowledge'],
  ['#/knowledge', '#/chat/copper-decision', '#/chat/copper-decision'],
  ['#/knowledge', '#/client2/chat/copper-decision', '#/chat/copper-decision']
]) {
  const result = await launch(from);
  result.window.location.hash = to;
  let stopped = false;
  result.events.get('hashchange')({ stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, true, 'mode switch must prevent the old app from rewriting its target');
  assert.equal(result.reloads, 1);
  assert.equal(result.window.location.hash, canonical);
}
const sameMode = await launch('#/chat/copper-decision');
for (const [to, canonical] of [
  ['#/chat/new', '#/chat/new'],
  ['#/client2/chat/copper-decision', '#/chat/copper-decision'],
  ['#/client2/agent-api', '#/agent-api'],
  ['#/client2', '#/chat/copper-decision']
]) {
  sameMode.window.location.hash = to;
  sameMode.events.get('hashchange')({ stopImmediatePropagation() { throw new Error('same-client routing must not be stopped'); } });
  assert.equal(sameMode.reloads, 0);
  assert.equal(sameMode.window.location.hash, canonical, 'legacy hash changes normalize without reloading the same client');
}

console.log('client evidence flow: passed (canonical routes and aliases, ranking, progressive checks, reply pause, cancellation, report references, immutable response versions)');
