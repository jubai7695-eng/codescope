import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { buildIndex } from '../src/indexer.mjs';
import {
  searchSymbols,
  getSymbolDetail,
  findReferences,
  impactAnalysis,
  moduleGraph,
  hotspots,
  allTodos,
  mostReferenced,
} from '../src/queries.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLE = resolve(__dirname, '../sample-project');

let index;

test.before(() => {
  index = buildIndex(SAMPLE, { force: true }).index;
});

test('索引结果包含示例项目的符号与语言统计', () => {
  assert.ok(index.files['app/services/stock.py']);
  assert.ok(index.stats.files >= 10);
  assert.equal(index.stats.languages.python, 11);
  assert.equal(index.stats.languages.javascript, 1);

  const names = Object.values(index.files)
    .flatMap((meta) => meta.symbols.map((s) => s.name));
  assert.ok(names.includes('calculate_restock'));
  assert.ok(names.includes('StockService'));
});

test('增量索引：第二次全部复用缓存', () => {
  const second = buildIndex(SAMPLE);
  assert.equal(second.meta.parsed, 0);
  assert.equal(second.meta.reused, index.stats.files);
});

test('符号搜索支持子串与 * 全量', () => {
  const hits = searchSymbols(index, 'restock');
  assert.ok(hits.some((s) => s.name === 'calculate_restock'));
  assert.ok(searchSymbols(index, '*').length > 10);
});

test('引用查找：排除定义行，覆盖调用点与测试', () => {
  const refs = findReferences(index, 'calculate_restock');
  assert.ok(refs.some((r) => r.file === 'app/services/stock.py' && r.text.includes('hint = calculate_restock')));
  assert.ok(refs.some((r) => r.file === 'app/main.py'));
  assert.ok(refs.some((r) => r.file === 'tests/test_stock.py'));
  assert.ok(!refs.some((r) => r.text.startsWith('def calculate_restock')));
});

test('影响分析：直接调用者与间接波及', () => {
  const impact = impactAnalysis(index, 'calculate_restock');
  assert.ok(impact.directCallers.includes('process_order'));
  assert.ok(impact.directCallers.includes('test_calculate_restock'));

  const all = impact.levels.flat();
  assert.ok(all.includes('create_order')); // 第 2 层：调用 process_order 的函数
  assert.equal(impact.total, 5);
});

test('模块依赖图：包含跨目录依赖边', () => {
  const graph = moduleGraph(index);
  const keys = graph.edges.map((e) => `${e.from}->${e.to}`);
  assert.ok(keys.includes('app/services->app/core'));
  assert.ok(keys.includes('app/services->app/utils'));
  assert.ok(keys.includes('tests->app/services'));
  assert.ok(graph.external.some((dep) => dep.name === 'dataclasses'));
});

test('复杂度热点与 TODO 清单', () => {
  const { byComplexity } = hotspots(index, { limit: 3 });
  assert.equal(byComplexity[0].name, 'process_order');
  assert.ok(byComplexity[0].complexity >= 6);

  const todos = allTodos(index);
  assert.ok(todos.length >= 4);
  assert.ok(todos.some((t) => t.tag === 'FIXME'));
});

test('被调用排行与符号详情', () => {
  const ranking = mostReferenced(index, { limit: 3 });
  assert.ok(ranking.some((r) => r.name === 'calculate_restock'));

  const detail = getSymbolDetail(index, 'calculate_restock');
  assert.equal(detail.length, 1);
  assert.ok(detail[0].code.includes('def calculate_restock'));
  assert.ok(detail[0].code.includes('return need'));
});
