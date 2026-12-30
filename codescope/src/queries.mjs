// CodeScope 查询与分析
// 基于索引完成：符号搜索、定义详情、引用查找、调用图、影响分析、模块依赖图、复杂度热点。

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripNoise } from './parser.mjs';
import { resolveImportSpec, isExternalSpec } from './indexer.mjs';

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dirOf(file) {
  const idx = file.lastIndexOf('/');
  return idx === -1 ? '.' : file.slice(0, idx);
}

// 读取文件并去掉注释/字符串内容，返回按行数组（缓存于调用方）
function cleanLinesOf(index, file, cache) {
  if (cache && cache.has(file)) return cache.get(file);
  const meta = index.files[file];
  let lines = [];
  try {
    const text = readFileSync(join(index.root, file), 'utf8').replace(/\r\n?/g, '\n');
    lines = stripNoise(text, meta.language).split('\n');
  } catch {
    lines = [];
  }
  if (cache) cache.set(file, lines);
  return lines;
}

// 把索引里的全部符号摊平，附上 file / language
export function flattenSymbols(index) {
  const out = [];
  for (const [file, meta] of Object.entries(index.files)) {
    for (const sym of meta.symbols) {
      out.push({ ...sym, file, language: meta.language });
    }
  }
  return out;
}

export function searchSymbols(index, query, { limit = 30 } = {}) {
  const all = flattenSymbols(index);
  const q = String(query || '').trim().toLowerCase();

  // '*' 或不带关键词时返回全部符号
  if (!q || q === '*') {
    return [...all].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
  }

  const scored = [];
  for (const sym of all) {
    const name = sym.name.toLowerCase();
    if (name === q) scored.push([3, sym]);
    else if (name.startsWith(q)) scored.push([2, sym]);
    else if (name.includes(q)) scored.push([1, sym]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  return scored.slice(0, limit).map(([, sym]) => sym);
}

// 按名字精确查找定义，附带代码片段（最多 80 行）
export function getSymbolDetail(index, name) {
  const matches = flattenSymbols(index).filter((sym) => sym.name === name);
  if (matches.length === 0) return [];

  return matches.map((sym) => {
    let code = '';
    try {
      const text = readFileSync(join(index.root, sym.file), 'utf8').replace(/\r\n?/g, '\n');
      const lines = text.split('\n');
      code = lines
        .slice(sym.startLine - 1, Math.min(sym.endLine, sym.startLine - 1 + 80))
        .join('\n');
    } catch {
      code = '';
    }
    return { ...sym, code };
  });
}

// 在仓库所有源码中查找某个符号的引用（排除定义行，忽略注释和字符串里的文字）
export function findReferences(index, name, { limit = 120 } = {}) {
  const re = new RegExp('\\b' + escapeRegExp(name) + '\\b');
  const refs = [];

  for (const [file, meta] of Object.entries(index.files)) {
    let text;
    try {
      text = readFileSync(join(index.root, file), 'utf8').replace(/\r\n?/g, '\n');
    } catch {
      continue;
    }
    const cleanLines = stripNoise(text, meta.language).split('\n');
    const rawLines = text.split('\n');
    const defLines = new Set(meta.symbols.filter((s) => s.name === name).map((s) => s.startLine));

    cleanLines.forEach((cleanLine, idx) => {
      if (!re.test(cleanLine)) return;
      const lineNo = idx + 1;
      if (defLines.has(lineNo)) return; // 定义行本身不算引用
      refs.push({ file, line: lineNo, text: (rawLines[idx] || '').trim().slice(0, 140) });
    });
  }

  return refs.slice(0, limit);
}

// 构建近似调用图：某个函数的函数体里出现了另一个已知函数名 → 认为存在调用
// 说明：基于标识符匹配，对动态调用（反射、字符串拼接）会漏报
export function buildCallGraph(index) {
  const fns = flattenSymbols(index).filter((s) => s.kind === 'function' || s.kind === 'method');
  const nameSet = new Set(fns.map((s) => s.name));
  const cache = new Map();
  const edges = [];

  for (const sym of fns) {
    const lines = cleanLinesOf(index, sym.file, cache);
    // 函数体：跳过定义行（1-based startLine → 数组下标 startLine）
    const body = lines.slice(sym.startLine, sym.endLine).join('\n');
    const tokens = new Set(body.match(/[A-Za-z_$][\w$]*/g) || []);

    for (const token of tokens) {
      if (token === sym.name) continue;
      if (nameSet.has(token)) {
        edges.push({ from: sym.name, to: token, file: sym.file, line: sym.startLine });
      }
    }
  }

  return { nodes: [...nameSet].sort(), edges };
}

// 影响分析：修改某个符号，会波及哪些“上游”函数（逐层向上找调用者）
export function impactAnalysis(index, name) {
  const { edges } = buildCallGraph(index);
  const callersOf = new Map();
  for (const edge of edges) {
    if (!callersOf.has(edge.to)) callersOf.set(edge.to, new Set());
    callersOf.get(edge.to).add(edge.from);
  }

  const seen = new Set([name]);
  const levels = [];
  let frontier = [name];

  while (frontier.length > 0) {
    const next = [];
    for (const current of frontier) {
      for (const caller of callersOf.get(current) || []) {
        if (seen.has(caller)) continue;
        seen.add(caller);
        next.push(caller);
      }
    }
    if (next.length === 0) break;
    levels.push(next.sort());
    frontier = next;
  }

  return {
    directCallers: levels[0] || [],
    levels,
    total: seen.size - 1,
  };
}

// 正向调用链：某个函数会直接/间接用到哪些函数
export function callGraphForward(index, name, depth = 2) {
  const { edges } = buildCallGraph(index);
  const calleesOf = new Map();
  for (const edge of edges) {
    if (!calleesOf.has(edge.from)) calleesOf.set(edge.from, new Set());
    calleesOf.get(edge.from).add(edge.to);
  }

  const seen = new Set([name]);
  const levels = [];
  let frontier = [name];

  for (let d = 0; d < depth && frontier.length > 0; d++) {
    const next = [];
    for (const current of frontier) {
      for (const callee of calleesOf.get(current) || []) {
        if (seen.has(callee)) continue;
        seen.add(callee);
        next.push(callee);
      }
    }
    if (next.length === 0) break;
    levels.push(next.sort());
    frontier = next;
  }

  return { directCallees: levels[0] || [], levels };
}

// 被调用次数最多的函数排行榜
export function mostReferenced(index, { limit = 5 } = {}) {
  const { edges } = buildCallGraph(index);
  const counts = new Map();
  for (const edge of edges) {
    counts.set(edge.to, (counts.get(edge.to) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, callers]) => ({ name, callers }));
}

// 复杂度热点：函数按圈复杂度排序 + 文件按行数排序
export function hotspots(index, { limit = 10 } = {}) {
  const fns = flattenSymbols(index).filter((s) => s.kind === 'function' || s.kind === 'method');

  const byComplexity = [...fns]
    .sort((a, b) => b.complexity - a.complexity || b.lines - a.lines || a.name.localeCompare(b.name))
    .slice(0, limit);

  const filesByLines = Object.entries(index.files)
    .map(([file, meta]) => ({
      file,
      lines: meta.lines,
      language: meta.language,
      symbols: meta.symbols.length,
    }))
    .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))
    .slice(0, limit);

  return { byComplexity, filesByLines };
}

export function allTodos(index) {
  const out = [];
  for (const [file, meta] of Object.entries(index.files)) {
    for (const todo of meta.todos) {
      out.push({ file, ...todo });
    }
  }
  return out;
}

// 模块依赖图：按目录聚合文件级 import
export function moduleGraph(index) {
  const fileSet = new Set(Object.keys(index.files));
  const edgeKeys = new Set();
  const external = new Map();

  for (const [file, meta] of Object.entries(index.files)) {
    const from = dirOf(file);
    for (const spec of meta.imports) {
      const target = resolveImportSpec(file, spec, fileSet);
      if (target) {
        const to = dirOf(target);
        if (to !== from) edgeKeys.add(from + '\u0000' + to);
      } else if (isExternalSpec(spec)) {
        external.set(spec, (external.get(spec) || 0) + 1);
      }
    }
  }

  const edges = [...edgeKeys]
    .map((key) => {
      const [from, to] = key.split('\u0000');
      return { from, to };
    })
    .sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to));

  const nodes = [...new Set(edges.flatMap((e) => [e.from, e.to]))].sort();

  const externalList = [...external.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return { nodes, edges, external: externalList };
}

// 概览统计
export function overview(index) {
  const all = flattenSymbols(index);
  const fns = all.filter((s) => s.kind === 'function' || s.kind === 'method');
  const classes = all.filter((s) => s.kind === 'class');
  const avgComplexity = fns.length
    ? Number((fns.reduce((sum, s) => sum + s.complexity, 0) / fns.length).toFixed(2))
    : 0;
  const maxComplexity = fns.reduce((max, s) => Math.max(max, s.complexity), fns.length ? 1 : 0);

  return {
    stats: index.stats,
    functions: fns.length,
    classes: classes.length,
    avgComplexity,
    maxComplexity,
    generatedAt: index.generatedAt,
  };
}

// 重复代码检测（单文件内）：找出连续 minLines 行完全相同的代码块（忽略缩进与多余空白）
// 返回每组重复块：文件、语言、块行数、规范化后的行、各处出现的行号范围
export function findDuplicates(index, { minLines = 4, limit = 20 } = {}) {
  const groups = [];

  for (const [file, meta] of Object.entries(index.files)) {
    let text;
    try {
      text = readFileSync(join(index.root, file), 'utf8').replace(/\r\n?/g, '\n');
    } catch {
      continue;
    }

    // 有效行：去掉空行、纯注释行和文档字符串
    const meaningful = [];
    text.split('\n').forEach((raw, idx) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      if (/^(#|\/\/|\/\*|\*|\*\/|"""|''')/.test(trimmed)) return;
      if (/^[}\])]+[;,]*$/.test(trimmed)) return; // 纯闭合括号行不参与匹配，避免把块尾部吞进来
      meaningful.push({ rawIndex: idx, norm: trimmed.replace(/\s+/g, ' ') });
    });

    if (meaningful.length < minLines * 2) continue;

    // 1) 按长度 minLines 的滑动窗口分组（key 为窗口内各规范化行拼接）
    const windows = new Map();
    for (let i = 0; i + minLines <= meaningful.length; i++) {
      const key = meaningful.slice(i, i + minLines).map((m) => m.norm).join('\n');
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push(i);
    }

    // 2) 对重复窗口向后扩展成最大块
    const candidates = [];
    for (const starts of windows.values()) {
      if (starts.length < 2) continue;
      const base = starts[0];
      let length = minLines;

      while (true) {
        if (starts.some((s) => s + length >= meaningful.length)) break;
        const expected = meaningful[base + length].norm;
        if (!starts.every((s) => meaningful[s + length].norm === expected)) break;
        length++;
      }

      const occurrences = starts.map((s) => ({
        startLine: meaningful[s].rawIndex + 1,
        endLine: meaningful[s + length - 1].rawIndex + 1,
      }));

      // 同一个块内若出现相互重叠，跳过
      const overlapped = occurrences.some((a, i) =>
        occurrences.some((b, j) => i < j && a.endLine >= b.startLine && b.endLine >= a.startLine)
      );
      if (overlapped) continue;

      candidates.push({
        file,
        language: meta.language,
        length,
        normLines: meaningful.slice(base, base + length).map((m) => m.norm),
        occurrences,
      });
    }

    // 3) 去重：被更长且出现位置完全覆盖的候选块丢弃
    candidates.sort((a, b) => b.length - a.length);
    const kept = [];
    for (const cand of candidates) {
      const covered = kept.some(
        (k) =>
          k.occurrences.length === cand.occurrences.length &&
          cand.occurrences.every((o) =>
            k.occurrences.some((ko) => ko.startLine <= o.startLine && ko.endLine >= o.endLine)
          )
      );
      if (!covered) kept.push(cand);
    }
    groups.push(...kept);
  }

  groups.sort((a, b) => b.length * b.occurrences.length - a.length * a.occurrences.length);
  return groups.slice(0, limit);
}

// 生成给 Web Dashboard 使用的数据快照（单文件 JSON，可直接导入网页 App）
export function buildDashboardData(index) {
  const fileCache = new Map();
  const readLines = (file) => {
    if (!fileCache.has(file)) {
      try {
        const text = readFileSync(join(index.root, file), 'utf8').replace(/\r\n?/g, '\n');
        fileCache.set(file, text.split('\n'));
      } catch {
        fileCache.set(file, []);
      }
    }
    return fileCache.get(file);
  };

  const symbols = flattenSymbols(index)
    .sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file))
    .slice(0, 500)
    .map((sym) => {
      const lines = readLines(sym.file);
      const code = lines.slice(sym.startLine - 1, Math.min(sym.endLine, sym.startLine - 1 + 40)).join('\n');
      return { ...sym, code };
    });

  const duplicates = findDuplicates(index, { minLines: 4 }).map((group) => {
    const lines = readLines(group.file);
    const first = group.occurrences[0];
    return { ...group, sampleCode: lines.slice(first.startLine - 1, first.endLine).join('\n') };
  });

  const project = index.root.split(/[\\/]/).filter(Boolean).pop() || 'project';

  return {
    tool: 'codescope',
    version: 1,
    generatedAt: new Date().toISOString(),
    project,
    overview: overview(index),
    symbols,
    hotspots: hotspots(index, { limit: 10 }),
    duplicates,
    todos: allTodos(index),
    moduleGraph: moduleGraph(index),
    mostReferenced: mostReferenced(index, { limit: 8 }),
  };
}
