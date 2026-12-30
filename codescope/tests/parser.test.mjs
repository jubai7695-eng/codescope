import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseSource, stripNoise, detectLanguage } from '../src/parser.mjs';

test('detectLanguage 根据扩展名识别语言', () => {
  assert.equal(detectLanguage('src/app.ts'), 'typescript');
  assert.equal(detectLanguage('x.py'), 'python');
  assert.equal(detectLanguage('README.md'), 'markdown');
  assert.equal(detectLanguage('Makefile'), null);
});

test('解析 JavaScript：函数 / 类 / 方法 / 箭头函数 + 复杂度', () => {
  const code = `
export function add(a, b) {
  if (a > b) {
    return a + b;
  }
  return b;
}

class Counter {
  constructor() {
    this.n = 0;
  }
  inc(step) {
    if (step > 1 && this.n < 10) {
      this.n += step;
    }
  }
}

const double = (x) => x * 2;
`;
  const parsed = parseSource(code, 'javascript');
  const byName = Object.fromEntries(parsed.symbols.map((s) => [s.name, s]));

  assert.equal(byName.add.kind, 'function');
  assert.equal(byName.add.params.length, 2);
  assert.equal(byName.add.complexity, 2); // 基础 1 + 一个 if

  assert.equal(byName.Counter.kind, 'class');
  assert.equal(byName.inc.kind, 'method');
  assert.equal(byName.inc.complexity, 3); // 基础 1 + if + &&

  assert.equal(byName.double.kind, 'function');
  assert.equal(byName.double.startLine, byName.double.endLine); // 单行箭头函数
});

test('解析 Python：函数 / 类 / 方法 / 复杂度 / import', () => {
  const code = `from app.core.config import LIMIT
import os


def worst(xs):
    total = 0
    for x in xs:
        if x > 0 and x < 10:
            total += x
    return total


class Store:
    def get(self, key):
        return self.data.get(key)

    def put(self, key, value):
        if key:
            self.data[key] = value
`;
  const parsed = parseSource(code, 'python');
  const byName = Object.fromEntries(parsed.symbols.map((s) => [s.name, s]));

  assert.equal(byName.worst.kind, 'function');
  assert.equal(byName.worst.complexity, 4); // 基础 1 + for + if + and
  assert.equal(byName.Store.kind, 'class');
  assert.equal(byName.get.kind, 'method');
  assert.equal(byName.put.kind, 'method');
  assert.ok(byName.put.endLine > byName.put.startLine);

  assert.ok(parsed.imports.includes('app.core.config'));
  assert.ok(parsed.imports.includes('os'));
});

test('提取 TODO/FIXME 与 stripNoise 去噪', () => {
  const code = `// TODO: refactor this
const msg = "keep me";
function f() {
  // FIXME: later
  return msg;
}
`;
  const parsed = parseSource(code, 'javascript');

  assert.equal(parsed.todos.length, 2);
  assert.deepEqual(parsed.todos.map((t) => t.tag), ['TODO', 'FIXME']);
  assert.ok(parsed.symbols.some((s) => s.name === 'f'));

  const clean = stripNoise(code, 'javascript');
  assert.ok(!clean.includes('keep me')); // 字符串内容被清空
  assert.ok(!clean.includes('refactor')); // 注释被清空
  assert.equal(clean.split('\n').length, code.split('\n').length); // 行数不变
});
