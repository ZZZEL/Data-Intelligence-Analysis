(function defineClient2Calculation(global) {
  'use strict';

  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function icon(name) {
    var paths = {
      calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h1m3 0h1m3 0h.01M8 15h1m3 0h1m3 0h.01M8 18h1m3 0h1m3 0h.01"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      activity: '<circle cx="12" cy="12" r="8" stroke-dasharray="28 22"/>',
      arrow: '<path d="m9 5 7 7-7 7"/>'
    };
    return '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.calculator) + '</svg>';
  }

  function number(value) {
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);
  }

  function wan(value) {
    return number(value / 10000) + ' 万元';
  }

  function evaluate(inputs) {
    var values = inputs || {};
    var keys = ['quantityTonnes', 'contractPrice', 'spotPriceLowerBound', 'futuresLots', 'tonnesPerLot', 'futuresEntryPrice', 'futuresMarkPrice'];
    var copy = {};
    var invalid = keys.filter(function validate(key) {
      copy[key] = values[key];
      return typeof values[key] !== 'number' || !Number.isFinite(values[key]) || values[key] < 0 ||
        (['quantityTonnes', 'tonnesPerLot'].includes(key) && values[key] === 0);
    });
    var result = {
      valid: invalid.length === 0,
      invalidFields: invalid,
      inputs: copy,
      coveredTonnes: null,
      quantityMatches: false,
      salesRevenue: null,
      spotPurchaseLowerBound: null,
      cashSpreadLossLowerBound: null,
      futuresGain: null,
      netLossLowerBound: null
    };
    if (!result.valid) return result;
    result.coveredTonnes = values.futuresLots * values.tonnesPerLot;
    result.quantityMatches = Math.abs(result.coveredTonnes - values.quantityTonnes) < 0.000001;
    result.salesRevenue = values.quantityTonnes * values.contractPrice;
    result.spotPurchaseLowerBound = values.quantityTonnes * values.spotPriceLowerBound;
    result.cashSpreadLossLowerBound = result.spotPurchaseLowerBound - result.salesRevenue;
    result.futuresGain = (values.futuresMarkPrice - values.futuresEntryPrice) * result.coveredTonnes;
    result.netLossLowerBound = result.cashSpreadLossLowerBound - result.futuresGain;
    return result;
  }

  function sourceLabel(context, id, fallback) {
    var source = (context.sources || []).find(function match(item) { return item.id === id; });
    return source ? source.title + (source.locator ? ' · ' + source.locator : '') : fallback;
  }

  function records(context) {
    var current = context || {};
    var calculation = evaluate(current.inputs);
    var values = calculation.inputs;
    if (!calculation.valid) {
      return [
        { id: 'calculation-inputs', title: '核对输入数据', working: '正在核对计算所需的数据…', lines: [], result: '计算数据不完整，需确认数量、价格与持仓后继续。' },
        { id: 'calculation-basis', title: '统一计算口径', working: '等待输入数据确认。', lines: [], result: '输入数据尚未确认。' },
        { id: 'calculation-result', title: '计算并复核', working: '等待输入数据确认。', lines: [], result: '暂不输出计算结果。' }
      ];
    }
    return [
      {
        id: 'calculation-inputs', title: '核对输入数据', working: '正在核对数量、报价与期货持仓…',
        lines: [
          { text: '首批 ' + number(values.quantityTonnes) + ' 吨；中标价 ' + number(values.contractPrice) + ' 元/吨。', source: sourceLabel(current, 'bid-notice', '中标通知书.pdf') },
          { text: '现货报盘超过 ' + number(values.spotPriceLowerBound) + ' 元/吨，按该下限测算。', source: sourceLabel(current, 'spot-quotes', '华东现货报价汇总.xlsx') },
          { text: '期货多头 ' + number(values.futuresLots) + ' 手；成交均价 ' + number(values.futuresEntryPrice) + '，当前价 ' + number(values.futuresMarkPrice) + ' 元/吨。', source: sourceLabel(current, 'position-ledger', 'CU2401持仓明细.xlsx') }
        ],
        result: '已核对首批 ' + number(values.quantityTonnes) + ' 吨、合同价与现货报盘，以及 ' + number(values.futuresLots) + ' 手期货持仓。'
      },
      {
        id: 'calculation-basis', title: '统一计算口径', working: '正在统一手数、吨数与测算范围…',
        lines: [
          { text: number(values.futuresLots) + ' 手 × ' + number(values.tonnesPerLot) + ' 吨/手 = ' + number(calculation.coveredTonnes) + ' 吨；' + (calculation.quantityMatches ? '与首批供货量一致。' : '与首批供货量不一致，期货收益按实际持仓单独计算。') },
          { text: '只测算首批供货，价格沿用本轮报价与持仓快照；不外推全年损益。' },
          { text: '仓储、运输、交割和资金占用等费用尚未计入。' }
        ],
        result: number(values.futuresLots) + ' 手折合 ' + number(calculation.coveredTonnes) + ' 吨，' + (calculation.quantityMatches ? '与首批供货量匹配。' : '与首批供货量不同，按实际持仓计算期货浮盈。')
      },
      {
        id: 'calculation-result', title: '计算并复核', working: '正在计算现货价差、期货浮盈与净损益…',
        lines: [
          { text: '现货价差下限：(' + number(values.spotPriceLowerBound) + ' − ' + number(values.contractPrice) + ') × ' + number(values.quantityTonnes) + ' = ' + wan(calculation.cashSpreadLossLowerBound) },
          { text: '期货浮盈：(' + number(values.futuresMarkPrice) + ' − ' + number(values.futuresEntryPrice) + ') × ' + number(calculation.coveredTonnes) + ' = ' + wan(calculation.futuresGain) },
          { text: '可见净亏损下限：' + wan(calculation.cashSpreadLossLowerBound) + ' − ' + wan(calculation.futuresGain) + ' = ' + wan(calculation.netLossLowerBound) }
        ],
        result: '按报盘下限测算，首批可见净亏损至少约 ' + wan(calculation.netLossLowerBound) + '。'
      }
    ];
  }

  function renderRecords(context, progress, detailed) {
    var current = progress || { status: 'pending', completed: 0 };
    if (current.status === 'pending') return '';
    var steps = records(context);
    var running = current.status === 'running';
    var completed = Math.max(0, Math.min(steps.length, Number(current.completed) || 0));
    var shown = steps.slice(0, Math.min(steps.length, completed + (running ? 1 : 0)));
    return shown.map(function renderRecord(record, index) {
        var complete = index < completed;
        return '<div class="c2-calculation-item ' + (complete ? 'is-complete' : 'is-checking') + '" data-calculation-record="' + record.id + '"><span class="c2-calculation-item__status">' + icon(complete ? 'check' : 'activity') + '</span><div><strong>' + record.title + '</strong>' +
          (complete ? (detailed ? record.lines.map(function line(item) { return '<p>' + esc(item.text) + (item.source ? '<small>' + esc(item.source) + '</small>' : '') + '</p>'; }).join('') : '') + '<p class="c2-calculation-item__result">' + esc(record.result) + '</p>' : '<p>' + esc(record.working) + '</p>') + '</div></div>';
      }).join('');
  }

  function renderItems(context, progress) {
    return renderRecords(context, progress, false);
  }

  function renderDetails(context, progress) {
    var items = renderRecords(context, progress, true);
    return items ? '<div class="c2-calculation-details"><div class="c2-calculation-step__body">' + items + '</div></div>' : '';
  }

  function renderStep(context, progress) {
    var current = progress || { status: 'pending', completed: 0 };
    if (current.status === 'pending') return '';
    var running = current.status === 'running';
    var title = running ? '数值计算中' : '数值计算完成';
    return '<details class="c2-calculation-step ' + (running ? 'is-running' : 'is-done') + '"' + (running ? ' open' : '') + '><summary><span class="c2-calculation-step__icon">' + icon('calculator') + '</span><strong>' + title + '</strong>' + icon('arrow') + '</summary><div class="c2-calculation-step__body">' + renderItems(context, current) + '</div></details>';
  }

  global.Client2Calculation = Object.freeze({ evaluate: evaluate, records: records, renderItems: renderItems, renderDetails: renderDetails, renderStep: renderStep });
})(window);
