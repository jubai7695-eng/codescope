import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { mkdtempSync, cpSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { buildIndex } from '../src/indexer.mjs';
import { findDuplicates } from '../src/queries.mjs';
import { planExtraction, applyExtraction } from '../src/refactor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLE = resolve(__dirname, '../sample-project');

test('重复代码检测：找出 reporting.py 的 4 行重复块（3 处）', () => {
  const index = buildIndex(SAMPLE, { force: true }).index;
  const groups = findDuplicates(index, { minLines: 4 });
  const group = groups.find((g) => g.file === 'app/services/reporting.py');

  assert.ok(group, '应检测到 reporting.py 的重复块');
  assert.equal(group.length, 4);
  assert.equal(group.occurrences.length, 3);
  assert.ok(group.normLines[0].includes('label = item.name or item.sku'));
});

test('自动重构：提取函数并替换所有重复位置', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'codescope-refactor-'));
  try {
    cpSync(SAMPLE, tmp, { recursive: true });
    const { index } = buildIndex(tmp, { force: true });

    const group = findDuplicates(index, { minLines: 4 }).find(
      (g) => g.file === 'app/services/reporting.py'
    );
    assert.ok(group);

    const planned = planExtraction(index, group);
    assert.equal(planned.ok, true);
    assert.equal(planned.plan.name, 'extracted_helper');
    assert.deepEqual(planned.plan.params, ['item', 'rows']);
    assert.equal(planned.plan.occurrences.length, 3);

    applyExtraction(index, planned.plan);

    const text = readFileSync(join(tmp, 'app/services/reporting.py'), 'utf8');
    assert.ok(text.includes('def extracted_helper(item, rows):'));
    // 3 处调用（函数定义行不算）
    assert.equal((text.match(/^\s+extracted_helper\(item, rows\)$/gm) || []).length, 3);

    // 重新索引后：重复块消失，新函数被收录
    const again = buildIndex(tmp, { force: true }).index;
    const remaining = findDuplicates(again, { minLines: 4 }).filter(
      (g) => g.file === 'app/services/reporting.py'
    );
    assert.equal(remaining.length, 0);
    const names = Object.values(again.files).flatMap((meta) => meta.symbols.map((s) => s.name));
    assert.ok(names.includes('extracted_helper'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('含 return 的重复块拒绝自动重构', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'codescope-refactor-'));
  try {
    const code = `def a(xs):
    total = 0
    for x in xs:
        total += x
        if total > 10:
            total = 10
    return total


def b(xs):
    total = 0
    for x in xs:
        total += x
        if total > 10:
            total = 10
    return total
`;
    writeFileSync(join(tmp, 'dup.py'), code);

    const { index } = buildIndex(tmp, { force: true });
    const groups = findDuplicates(index, { minLines: 4 });
    assert.ok(groups.length >= 1);

    const planned = planExtraction(index, groups[0]);
    assert.equal(planned.ok, false);
    assert.match(planned.error, /控制转移/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('JavaScript 重复块也可自动提取为函数', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'codescope-refactor-'));
  try {
    const code = `export function a(items) {
  const out = [];
  for (const item of items.filter(Boolean)) {
    const label = item.name || item.sku;
    const price = item.price * 2;
    out.push(label + price);
  }
  return ['a', out];
}

export function b(items) {
  const out = [];
  for (const item of items.slice()) {
    const label = item.name || item.sku;
    const price = item.price * 2;
    out.push(label + price);
  }
  return ['b', out];
}
`;
    writeFileSync(join(tmp, 'dup.js'), code);

    const { index } = buildIndex(tmp, { force: true });
    const groups = findDuplicates(index, { minLines: 3 });
    assert.ok(groups.length >= 1);

    const planned = planExtraction(index, groups[0]);
    assert.equal(planned.ok, true);
    assert.deepEqual(planned.plan.params, ['item', 'out']);
    assert.ok(planned.plan.functionCode.startsWith('function extractedHelper(item, out) {'));

    applyExtraction(index, planned.plan);
    const text = readFileSync(join(tmp, 'dup.js'), 'utf8');
    assert.ok(text.includes('function extractedHelper(item, out) {'));
    assert.equal((text.match(/^\s+extractedHelper\(item, out\);$/gm) || []).length, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
