import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planQuestion, extractIdentifiers } from '../src/planner.mjs';

test('提取标识符：反引号优先，其次 snake_case / camelCase', () => {
  assert.deepEqual(extractIdentifiers('看看 `process_order` 这个函数'), ['process_order']);
  assert.equal(extractIdentifiers('谁调用了 calculate_restock')[0], 'calculate_restock');
  assert.equal(extractIdentifiers('where is formatPrice defined')[0], 'formatPrice');
});

test('意图规划：常见问题映射到正确工具', () => {
  assert.equal(planQuestion('项目结构怎么样')[0].tool, 'overview');
  assert.equal(planQuestion('模块依赖图')[0].tool, 'module_graph');
  assert.equal(planQuestion('复杂度热点')[0].tool, 'hotspots');
  assert.equal(planQuestion('有哪些 TODO')[0].tool, 'todos');
  assert.equal(planQuestion('被调用最多的函数')[0].tool, 'most_referenced');
  assert.equal(planQuestion('有重复代码吗')[0].tool, 'duplicates');
});

test('意图规划：带符号名的引用与影响分析', () => {
  const refs = planQuestion('谁调用了 calculate_restock');
  assert.deepEqual(refs.map((s) => s.tool), ['references', 'impact']);
  assert.equal(refs[0].args.name, 'calculate_restock');

  const impact = planQuestion('修改 `process_order` 会影响什么');
  assert.equal(impact[0].tool, 'impact');
  assert.equal(impact[0].args.name, 'process_order');

  const detail = planQuestion('calculate_restock 在哪定义');
  assert.deepEqual(detail.map((s) => s.tool), ['symbol_detail']);
  assert.equal(detail[0].args.name, 'calculate_restock');

  const chain = planQuestion('process_order 的调用链');
  assert.deepEqual(chain.map((s) => s.tool), ['call_graph']);
});
