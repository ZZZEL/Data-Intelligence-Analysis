(function defineClient2Evidence(global) {
  'use strict';

  // Entry 2 owns these fixtures. They must never patch the original client data.
  // All dates refer to the same historical decision window for CU2401.
  var decisionDate = '2023-12-05';
  var currentPolicy = '2023-06 生效版';

  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function safeUrl(value) {
    return /^https?:\/\//i.test(String(value || '').trim()) ? String(value).trim() : '';
  }

  function icon(name) {
    var paths = {
      search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      alert: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3h.01"/>',
      layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
      arrow: '<path d="m9 5 7 7-7 7"/>',
      link: '<path d="M14 3h7v7M21 3l-9 9M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
      shield: '<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
      pause: '<circle cx="12" cy="12" r="9"/><path d="M9 8v8M15 8v8"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
    };
    return '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.check) + '</svg>';
  }

  function sourceDefaults() {
    var data = global.CHAT_DEMO_DATA;
    return data && data.scenario && data.scenario.result && data.scenario.result.sources || [];
  }

  function contextSources(input) {
    if (Array.isArray(input)) return input;
    return input && Array.isArray(input.sources) ? input.sources : sourceDefaults();
  }

  function normalizeSources(sources) {
    return contextSources(sources).map(function normalize(source) {
      var copy = Object.assign({}, source);
      var revised = /v2|复核|10:28/.test(String(source.sourceVersion || '') + String(source.retrievedAt || ''));
      copy.decisionDate = source.decisionDate || decisionDate;
      // Preserve frozen version data. Only the original fixture's future dates
      // or its relative upload labels receive a consistent case timestamp.
      copy.retrievedAt = /202[0-3]-\d\d-\d\d/.test(String(source.retrievedAt || ''))
        ? source.retrievedAt : decisionDate + (revised ? ' 10:28' : ' 10:26');
      copy.evidenceChunks = [];
      if (copy.id === 'bid-notice') {
        copy.evidencePurpose = '确定首批供货数量、中标价格与收入测算口径。';
        copy.evidenceChunks.push({ id: 'bid-award', label: '中标结果', locator: copy.locator, text: copy.excerpt });
      } else if (copy.id === 'bid-terms') {
        copy.evidencePurpose = '确定签约期限、弃标责任与客户准入影响。';
        copy.evidenceChunks.push({ id: 'bid-obligations', label: '签约与违约', locator: copy.locator, text: copy.excerpt });
      } else if (copy.id === 'position-ledger') {
        copy.evidencePurpose = '核对套保数量，并计算当前期货浮盈。';
        copy.evidenceChunks.push({
          id: 'position-snapshot', label: '持仓快照', locator: copy.locator, text: copy.excerpt,
          table: /400\s*手/.test(copy.excerpt) && /68,440/.test(copy.excerpt) && /68,500/.test(copy.excerpt) ? { headers: ['持仓字段', '本次引用值'], rows: [
            ['合约 / 方向', 'CU2401 / 多头'], ['手数 / 合约单位', '400 手 / 5 吨每手'],
            ['成交均价 / 当前价', '68,440 / 68,500 元每吨'], ['对应数量 / 浮盈', '2,000 吨 / 12 万元']
          ] } : null
        });
      } else if (copy.id === 'spot-quotes') {
        copy.evidencePurpose = '测算采购成本下限，并保留货源与履约条件的不确定性。';
        copy.evidenceChunks.push({
          id: 'spot-quote-snapshot', label: '华东报价', locator: copy.locator, text: copy.excerpt,
          table: /69,500/.test(copy.excerpt) ? { headers: ['报价字段', '本次引用值'], rows: [
            ['区域 / 品类', '华东 / 电解铜'], ['有效报盘', '超过 69,500 元/吨'],
            ['指定规格', '部分规格断档'], ['锁量与交付条件', '尚待逐笔确认']
          ] } : null
        });
      } else if (copy.id === 'internal-rules') {
        copy.sourceVersion = /2026/.test(String(source.sourceVersion || '')) || !source.sourceVersion ? currentPolicy : source.sourceVersion;
        copy.effectiveDate = source.effectiveDate || '2023-06-01';
        copy.evidencePurpose = '约束不同签约方案下的头寸处置，并明确交割前置审批。';
        copy.evidenceChunks.push({ id: 'policy-4-2', label: '套保头寸调整', locator: '第 4.2 条', text: copy.excerpt });
        copy.evidenceChunks.push({ id: 'policy-7-1', label: '交割审批', locator: '第 7.1 条', text: '申请交割前，应完成交割品资格、仓库和资金审批。' });
      } else if (copy.id === 'market-signal') {
        // This is a retained synthesis record, not a verbatim quotation from any
        // of the public landing pages. Keep that distinction in the document.
        copy.evidencePurpose = '作为区域货源趋紧的市场背景；不替代可成交、可交付的实盘报价。';
        copy.sourceVersion = source.sourceVersion || (revised ? '检索记录 v2' : '检索记录 v1');
        copy.evidenceChunks.push({ id: 'market-review', label: '本次检索整理', locator: copy.locator, text: copy.excerpt });
        copy.evidenceLinks = [
          { title: '上海期货交易所 · 铜仓单数据', url: 'https://www.shfe.com.cn/reports/tradedata/dailyandweeklydata/' },
          { title: 'SMM · 铜市场信息', url: 'https://www.smm.cn/copper' }
        ];
      } else {
        copy.evidencePurpose = source.evidencePurpose || '用于支持本次分析中的相关判断。';
        copy.evidenceChunks.push({ id: copy.id + '-excerpt', label: '引用片段', locator: copy.locator, text: copy.excerpt || '' });
      }
      if (Array.isArray(source.evidenceChunks) && source.evidenceChunks.length) {
        copy.evidenceChunks = JSON.parse(JSON.stringify(source.evidenceChunks));
      }
      if (source.evidencePurpose) copy.evidencePurpose = source.evidencePurpose;
      if (Array.isArray(source.evidenceLinks)) copy.evidenceLinks = JSON.parse(JSON.stringify(source.evidenceLinks));
      return copy;
    });
  }

  function findSource(sources, id) {
    return sources.find(function find(item) { return item.id === id; }) || {};
  }

  function evidenceItems(sources) {
    var normalized = normalizeSources(sources);
    var definitions = [
      { id: 'bid-terms', chunk: 'bid-obligations', score: 97 },
      { id: 'internal-rules', chunk: 'policy-4-2', score: 94 },
      { id: 'internal-rules', chunk: 'policy-7-1', score: 92 },
      { id: 'position-ledger', chunk: 'position-snapshot', score: 91 },
      { id: 'spot-quotes', chunk: 'spot-quote-snapshot', score: 89 },
      { id: 'bid-notice', chunk: 'bid-award', score: 86 }
    ];
    return definitions.map(function build(definition) {
      var source = findSource(normalized, definition.id);
      var chunk = (source.evidenceChunks || []).find(function find(item) { return item.id === definition.chunk; });
      return chunk ? { id: definition.chunk, source: source, chunk: chunk, score: definition.score } : null;
    }).filter(Boolean);
  }

  function renderRetrieval(sources, limit) {
    var allItems = evidenceItems(sources);
    var items = typeof limit === 'number' ? allItems.slice(0, limit) : allItems;
    // Two duplicate policy hits and one superseded policy version are excluded
    // from the case's candidates, consistently with the verification records.
    var excludedCount = items.some(function policy(item) { return item.source.id === 'internal-rules'; }) ? 3 : 0;
    var summary = items.length < allItems.length ? '已检索到 <strong>' + items.length + '</strong> 条相关片段，正在继续检索。' : '从知识库检索到 <strong>' + (items.length + excludedCount) + '</strong> 条候选片段，最终选取 <strong>' + items.length + '</strong> 条作为本次分析依据。';
    return '<div class="c2-evidence-panel"><div class="c2-retrieval-stats">' + summary + '</div>' +
      '<ol class="c2-evidence-list">' + items.map(function renderItem(item, index) {
        var kind = item.source.kind === 'web' ? '联网搜索' : '内部数据';
        return '<li class="c2-evidence-card"><div class="c2-evidence-card__top"><span class="c2-evidence-rank">' + String(index + 1).padStart(2, '0') + '</span><div class="c2-evidence-card__heading"><div class="c2-evidence-card__title-row"><h4>' + esc(item.source.title) + '</h4><span class="c2-kind-chip">' + kind + '</span></div><p>' + esc(item.chunk.locator) + '</p></div><div class="c2-match" title="与本次检索目标的相关程度"><strong>' + item.score + '<span>%</span></strong><small>匹配度</small></div></div>' +
          '<blockquote>' + esc(item.chunk.text) + '</blockquote></li>';
      }).join('') + '</ol></div>';
  }

  function verificationRecords(sources) {
    var normalized = normalizeSources(sources);
    var rules = findSource(normalized, 'internal-rules');
    var conflict = verificationConflict();
    var rulesTitle = rules.title || '期现套保与投标履约管理办法';
    var policyContent = '第 4.2 条：' + (rules.excerpt || '套保头寸应与真实现货风险保持对应；平仓、移仓或申请交割需要完成内部授权。') + '\n第 7.1 条：申请交割前，应完成交割品资格、仓库和资金审批。';
    var webCapability = (global.CHAT_DEMO_DATA.scenario.capabilities || []).find(function capability(item) { return item.id === 'web'; });
    var searchResults = sources && Array.isArray(sources.searchResults) ? sources.searchResults : webCapability && webCapability.searchResults || [];
    return [
      {
        id: 'knowledge-duplicates', group: 'knowledge', category: '信息去重', title: '合并重复制度片段',
        input: '同一制度的第 4.2、7.1 条被重复检索命中。',
        result: '合并 2 条重复命中，9 条候选剩余 7 条，保留条款原始出处。',
        processSources: [
          { id: 'policy-keyword', title: rulesTitle, locator: '关键词检索命中 · 第 4.2、7.1 条', content: policyContent },
          { id: 'policy-semantic', title: rulesTitle, locator: '语义检索命中 · 第 4.2、7.1 条', content: policyContent }
        ],
        sources: [{ id: 'internal-rules', label: '期现套保与投标履约管理办法 · 第 4.2、7.1 条' }]
      },
      {
        id: 'knowledge-version', group: 'knowledge', category: '版本选择', title: '采用本次业务适用的制度',
        input: '《期现套保与投标履约管理办法》存在 2022、2023 两个版本。',
        result: '采用' + (rules.sourceVersion || currentPolicy) + '，排除 1 条旧版片段，最终保留 6 条。',
        processSources: [
          { id: 'policy-previous', title: rulesTitle + ' · 2022 年版', locator: '版本状态', content: '已被 2023 年版替代，不适用于本次业务时点。' },
          { id: 'policy-current', title: rulesTitle + ' · ' + (rules.sourceVersion || currentPolicy), locator: '版本状态 · 第 4.2、7.1 条', content: '本次业务时点已生效。\n' + policyContent }
        ],
        sources: [{ id: 'internal-rules', label: '期现套保与投标履约管理办法 · 2022 年版、2023 年版' }]
      },
      {
        id: 'web-duplicates', group: 'web', category: '信息去重', title: '核对网页原始出处',
        input: '检查仓单、升贴水、期货行情、库存到货这 4 条网页结果。',
        result: '未发现重复转载，4 条结果分别保留；相同发布方不重复计为独立来源。',
        processSources: searchResults.map(function webSource(source) { return { id: source.id, title: source.title, locator: source.source + ' · 本轮检索摘要', content: source.snippet }; }),
        sources: [{ id: 'market-signal', label: '上海期货交易所、SMM · 本轮 4 条检索结果' }]
      },
      {
        id: 'web-crosscheck', group: 'web', category: '多源比对', title: '比对首批货物的锁定数量',
        input: '正在比对采购台账与仓库确认单的已锁定数量。',
        result: '发现 1 处冲突：两份记录的已锁定数量不一致。',
        processSources: conflict.sources.map(function sourceDetail(source) { return { id: source.choice, title: source.title, locator: source.locator, content: source.excerpt }; }),
        conflict: { text: conflict.title },
        choiceOptions: conflict.options,
        sources: conflict.sources.map(function sourceReference(source) { return { id: source.choice, label: source.title }; })
      }
    ].map(function recordDetails(record) {
      record.details = record.processSources.map(function detail(source) { return source.content; });
      return record;
    });
  }

  function verificationProgress(records, progress) {
    return progress || { status: 'done', completed: records.length, choice: null, reply: '' };
  }

  function visibleVerificationRecords(records, group, progress) {
    var entries = records.filter(function inGroup(item) { return item.group === group; });
    var current = verificationProgress(entries, progress);
    if (current.status === 'pending') return [];
    var count = Math.max(0, Number(current.completed) || 0);
    if (current.status === 'running') count += 1;
    return entries.slice(0, Math.min(entries.length, count));
  }

  function verificationConflict() {
    return global.CHAT_DEMO_DATA.scenario.verificationConflict || { title: '', sources: [], options: [] };
  }

  function verificationChoiceCopy(progress) {
    var option = (verificationConflict().options || []).find(function selected(item) { return item.value === progress.choice; });
    return option ? option.label : progress.reply || '';
  }

  function selectedRecordChoice(item, progress) {
    return (item.choiceOptions || []).find(function selected(option) { return option.value === progress.choice; });
  }

  function isCurrentVerificationRecord(item, progress, index) {
    if (progress.status === 'running') return index === progress.completed;
    return progress.status === 'waiting' && !progress.choice && Boolean(item.choiceOptions && item.choiceOptions.length);
  }

  function currentVerificationLabel(current) {
    return current ? '<span class="c2-verification-current-label">当前步骤</span>' : '';
  }

  function renderVerificationSources(sources) {
    return '<ol class="c2-verification-sources">' + sources.map(function sourceRow(source, index) {
      return '<li class="c2-verification-source" data-verification-source="' + esc(source.id || index + 1) + '"><div class="c2-verification-source__heading"><span class="c2-verification-source__label">来源' + (index + 1) + '</span><strong>' + esc(source.title) + '</strong></div>' +
        (source.locator ? '<small class="c2-verification-source__locator">' + esc(source.locator) + '</small>' : '') +
        '<p class="c2-verification-source__content">' + esc(source.content) + '</p></li>';
    }).join('') + '</ol>';
  }

  function renderVerificationItems(group, sources, progress) {
    var records = verificationRecords(sources).filter(function inGroup(item) { return item.group === group; });
    var current = verificationProgress(records, progress);
    if (current.status === 'pending') return '';
    return visibleVerificationRecords(records, group, current).map(function stepRecord(item, index) {
      var complete = index < current.completed;
      var isConflict = complete && Boolean(item.conflict);
      var selected = selectedRecordChoice(item, current);
      var currentStep = isCurrentVerificationRecord(item, current, index);
      var result = selected ? '已选择：' + selected.label : item.result;
      var body = '<p class="c2-verification-item__result">' + (complete ? esc(result) : '正在核验：' + esc(item.input)) + '</p>';
      return '<div class="c2-verification-item ' + (complete ? 'is-complete' : 'is-checking') + (isConflict && !selected ? ' has-conflict' : '') + (currentStep ? ' is-current' : '') + '" data-verification-record="' + item.id + '"' + (currentStep ? ' aria-current="step"' : '') + '><span class="c2-verification-item__status" aria-hidden="true">' + icon(isConflict && !selected ? 'alert' : complete ? 'check' : 'search') + '</span><div><strong>' + esc(item.category) + '</strong>' + currentVerificationLabel(currentStep) + body + '</div></div>';
    }).join('');
  }

  function renderVerificationPrompt(progress, options) {
    if (!progress || progress.status !== 'waiting' || progress.choice) return '';
    var choices = options || verificationConflict().options || [];
    return '<strong id="c2-verification-prompt-title">请做出选择</strong>' +
      '<div class="c2-verification-options">' + choices.map(function option(choice, index) {
        return '<button type="button" data-action="choose-verification" data-choice="' + esc(choice.value) + '"><span class="c2-verification-option-number" aria-hidden="true">' + (index + 1) + '</span><span>' + esc(choice.label) + '</span>' + icon('arrow') + '</button>';
      }).join('') + '</div>';
  }

  function renderVerificationStep(group, sources, progress) {
    var records = verificationRecords(sources).filter(function inGroup(item) { return item.group === group; });
    var current = verificationProgress(records, progress);
    if (current.status === 'pending') return '';
    var running = current.status === 'running';
    var waiting = current.status === 'waiting';
    var title = running ? '证据核验中' : waiting ? '证据核验' : '证据核验完成';
    return '<details class="c2-verification-step ' + (running ? 'is-running' : waiting ? 'is-waiting' : 'is-done') + '"' + (running || waiting ? ' open' : '') + '><summary>' +
      '<span class="c2-verification-step__icon">' + icon(running ? 'search' : waiting ? 'clock' : 'shield') + '</span><strong>' + title + '</strong>' + icon('arrow') + '</summary>' +
      '<div class="c2-verification-step__body">' + renderVerificationItems(group, sources, current) + '</div></details>';
  }

  function renderVerification(sources, progressMap, group) {
    var records = verificationRecords(sources);
    var selected = group ? records.filter(function inGroup(item) { return item.group === group; }) : records;
    var cards = selected.map(function renderRecord(item, index) {
      var entries = records.filter(function inGroup(record) { return record.group === item.group; });
      var progress = verificationProgress(entries, progressMap && progressMap[item.group]);
      var shown = visibleVerificationRecords(records, item.group, progress);
      if (!shown.some(function visible(record) { return record.id === item.id; })) return '';
      var complete = entries.indexOf(item) < progress.completed;
      var detailId = 'c2-verification-details-' + item.id;
      return '<article class="c2-verification-card" role="button" tabindex="0" data-action="locate-verification" data-verification-id="' + item.id + '" data-verification-group="' + item.group + '" aria-label="' + esc(item.category) + '" aria-expanded="false" aria-controls="' + detailId + '"><div class="c2-verification-card__top"><span class="c2-verification-number">' + String(index + 1).padStart(2, '0') + '</span><span class="c2-verification-category">' + esc(item.category) + '</span>' + icon('arrow') + '</div>' +
        '<div class="c2-verification-details" id="' + detailId + '" hidden>' + renderVerificationDetailCopy(item, complete, progress, sources) + '</div></article>';
    }).join('');
    return '<div class="c2-evidence-panel c2-verification-overview">' + cards + '</div>';
  }

  function renderVerificationDetailCopy(item, complete, progress, sources) {
    if (!complete) return '<div class="c2-verification-detail-process"><h4>处理过程</h4><p>' + esc(item.input) + '</p><p>正在核验…</p></div>';
    var process = item.processSources && item.processSources.length ? renderVerificationSources(item.processSources) : (item.details || []).map(function detail(value) { return '<p>' + esc(value) + '</p>'; }).join('');
    var selected = selectedRecordChoice(item, progress || {});
    var needsChoice = Boolean(item.choiceOptions && item.choiceOptions.length);
    var result = selected ? '已选择：' + selected.label : item.result;
    return '<div class="c2-verification-detail-process"><h4>处理过程</h4>' + process + '</div>' +
      (item.conflict && item.conflict.text ? '<div class="c2-conflict-highlight"><span class="c2-conflict-highlight__icon">' + icon('alert') + '</span><p><strong>冲突点：</strong>' + esc(item.conflict.text) + '</p></div>' : '') +
      (needsChoice && !selected ? '' : '<div class="c2-verification-detail-result" data-verification-result><h4>处理结果</h4><p>' + esc(result) + '</p></div>');
  }

  function renderVerificationGroup(group, sources, progressMap) {
    if (!['knowledge', 'web'].includes(group)) return '';
    var records = verificationRecords(sources).filter(function inGroup(item) { return item.group === group; });
    var progress = verificationProgress(records, progressMap && progressMap[group]);
    var shown = visibleVerificationRecords(records, group, progress);
    return '<div class="c2-evidence-panel c2-verification-group-details">' + shown.map(function recordSection(item, index) {
      var complete = index < progress.completed;
      var currentStep = isCurrentVerificationRecord(item, progress, index);
      return '<section class="c2-verification-detail-section' + (currentStep ? ' is-current' : '') + '" data-verification-record="' + item.id + '"' + (currentStep ? ' aria-current="step"' : '') + '><header><span class="c2-verification-number">' + String(index + 1).padStart(2, '0') + '</span><h3 class="c2-verification-category">' + esc(item.category) + '</h3>' + currentVerificationLabel(currentStep) + '</header><div class="c2-verification-detail-copy">' + renderVerificationDetailCopy(item, complete, progress, sources) + '</div></section>';
    }).join('') + '</div>';
  }

  function renderReportReferences(sources) {
    var normalized = normalizeSources(sources);
    if (!normalized.length) return '';
    return '<section class="report-reference-list c2-report-references" aria-labelledby="report-reference-title"><h2 id="report-reference-title">八、引用证据</h2><ol>' + normalized.map(function reference(source, index) {
      var url = safeUrl(source.url);
      var title = url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(source.title) + icon('link') + '</a>' : '<strong>' + esc(source.title) + '</strong>';
      return '<li id="report-reference-' + (index + 1) + '" tabindex="-1"><span class="report-reference-number">[' + (index + 1) + ']</span><div class="report-reference-copy">' + title + source.evidenceChunks.map(function chunk(item) {
        return '<div class="c2-reference-chunk"><h3>' + esc(item.locator || item.label) + '</h3><blockquote>' + esc(item.text) + '</blockquote></div>';
      }).join('') + '</div></li>';
    }).join('') + '</ol></section>';
  }

  global.Client2Evidence = Object.freeze({
    decisionDate: decisionDate,
    normalizeSources: normalizeSources,
    evidenceItems: evidenceItems,
    verificationRecords: verificationRecords,
    verificationChoiceCopy: verificationChoiceCopy,
    renderRetrieval: renderRetrieval,
    renderVerification: renderVerification,
    renderVerificationGroup: renderVerificationGroup,
    renderVerificationDetailCopy: renderVerificationDetailCopy,
    renderVerificationItems: renderVerificationItems,
    renderVerificationStep: renderVerificationStep,
    renderVerificationPrompt: renderVerificationPrompt,
    renderReportReferences: renderReportReferences
  });
})(window);
