// CodeScope 工具层
// 把查询函数包装成 Agent 可调用的工具：统一返回 { ok, text, data } 或 { ok: false, error }

import * as Q from './queries.mjs';

function ok(text, data) {
  return { ok: true, text, data };
}

function fail(error) {
  return { ok: false, error };
}

function toMermaid(graph) {
  const ids = new Map();
  let seq = 0;
  const idOf = (label) => {
    if (!ids.has(label)) {
      seq++;
      ids.set(label, 'n' + seq);
    }
    return ids.get(label);
  };

  graph.nodes.forEach((node) => idOf(node));

  const lines = ['graph LR'];
  for (const node of graph.nodes) {
    const label = node === '.' ? '(root)' : node;
    lines.push(`  ${idOf(node)}["${label}"]`);
  }
  for (const edge of graph.edges) {
    lines.push(`  ${idOf(edge.from)} --> ${idOf(edge.to)}`);
  }
  return lines.join('\n');
}

export const TOOLS = {
  overview: {
    description: '项目概览：文件数、语言分布、符号数、平均圈复杂度',
    run({ index }) {
      const info = Q.overview(index);
      const stats = info.stats;
      const langText = Object.entries(stats.languages)
        .map(([lang, count]) => `${lang} ${count}`)
        .join('，');

      const lines = [
        '## 项目概览',
        `- 根目录：${index.root}`,
        `- 源码文件：${stats.files} 个（${langText || '无'}）`,
        `- 总行数：${stats.lines}`,
        `- 符号：${stats.symbols} 个（函数/方法 ${info.functions}，类 ${info.classes}）`,
        `- 圈复杂度：平均 ${info.avgComplexity}，最高 ${info.maxComplexity}`,
        `- 跳过的非代码文件：${stats.skipped}`,
      ];
      return ok(lines.join('\n'), info);
    },
  },

  search_symbols: {
    description: '按名称搜索函数/方法/类（query 子串匹配，* 表示列出全部）',
    run({ index }, { query = '*' } = {}) {
      const list = Q.searchSymbols(index, query, { limit: 30 });
      if (list.length === 0) return ok(`没有找到与 "${query}" 匹配的符号。`, []);

      const lines = [`## 匹配 "${query}" 的符号（${list.length} 个）`, ''];
      list.forEach((sym, i) => {
        lines.push(
          `${i + 1}. \`${sym.name}\` (${sym.kind}) — ${sym.file}:${sym.startLine}-${sym.endLine} · 圈复杂度 ${sym.complexity}`
        );
      });
      return ok(lines.join('\n'), list);
    },
  },

  symbol_detail: {
    description: '查看某个符号的定义源码与元信息',
    run({ index }, { name } = {}) {
      if (!name) return fail('缺少参数 name');
      const list = Q.getSymbolDetail(index, name);
      if (list.length === 0) return fail(`没有找到名为 ${name} 的定义`);

      const parts = list.map((sym) => {
        const head = [
          `## \`${sym.name}\` (${sym.kind})`,
          `- 位置：${sym.file}:${sym.startLine}-${sym.endLine}（${sym.lines} 行）`,
          `- 语言：${sym.language} · 圈复杂度：${sym.complexity}` +
            (sym.params.length ? ` · 参数：${sym.params.join(', ')}` : ''),
        ].join('\n');
        return head + '\n\n```' + sym.language + '\n' + sym.code + '\n```';
      });
      return ok(parts.join('\n\n'), list);
    },
  },

  references: {
    description: '查找某个符号在仓库中的所有引用（不含定义行）',
    run({ index }, { name } = {}) {
      if (!name) return fail('缺少参数 name');
      const refs = Q.findReferences(index, name);
      if (refs.length === 0) {
        return ok(`没有找到 \`${name}\` 的引用（可能未被使用，或只出现在注释/字符串中）。`, []);
      }

      const lines = [`## \`${name}\` 的引用（${refs.length} 处，不含定义）`, ''];
      for (const ref of refs) {
        lines.push(`- ${ref.file}:${ref.line}  \`${ref.text}\``);
      }
      return ok(lines.join('\n'), refs);
    },
  },

  impact: {
    description: '影响分析：修改某个符号会波及哪些上游调用者（按层级）',
    run({ index }, { name } = {}) {
      if (!name) return fail('缺少参数 name');
      const result = Q.impactAnalysis(index, name);
      if (result.total === 0) {
        return ok(`修改 \`${name}\` 不会影响其它函数（没有检测到调用者）。`, result);
      }

      const lines = [`## 修改 \`${name}\` 的影响面（共 ${result.total} 个函数）`, ''];
      result.levels.forEach((level, i) => {
        const label = i === 0 ? '直接调用者' : `第 ${i + 1} 层影响`;
        lines.push(`- ${label}：${level.map((n) => '`' + n + '`').join('、')}`);
      });
      lines.push('', '> 基于标识符近似匹配，字符串拼接/反射等动态调用可能漏报。');
      return ok(lines.join('\n'), result);
    },
  },

  call_graph: {
    description: '正向调用链：某个函数会直接/间接调用哪些函数',
    run({ index }, { name, depth = 2 } = {}) {
      if (!name) return fail('缺少参数 name');
      const result = Q.callGraphForward(index, name, depth);
      if (result.levels.length === 0) {
        return ok(`\`${name}\` 没有检测到向下调用其它函数。`, result);
      }

      const lines = [`## \`${name}\` 的调用链`, ''];
      result.levels.forEach((level, i) => {
        lines.push(`- 第 ${i + 1} 层：${level.map((n) => '`' + n + '`').join('、')}`);
      });
      return ok(lines.join('\n'), result);
    },
  },

  most_referenced: {
    description: '被调用次数最多的函数排行',
    run({ index }, { limit = 5 } = {}) {
      const list = Q.mostReferenced(index, { limit });
      if (list.length === 0) return ok('没有检测到函数调用关系。', []);

      const lines = ['## 被调用最多的函数', ''];
      list.forEach((item, i) => {
        lines.push(`${i + 1}. \`${item.name}\` — 被 ${item.callers} 个函数调用`);
      });
      return ok(lines.join('\n'), list);
    },
  },

  module_graph: {
    description: '模块依赖图（Mermaid）与外部依赖列表',
    run({ index }) {
      const graph = Q.moduleGraph(index);
      if (graph.nodes.length === 0) return ok('没有检测到模块之间的内部依赖。', graph);

      const lines = ['## 模块依赖图', '', '```mermaid', toMermaid(graph), '```'];
      if (graph.external.length > 0) {
        lines.push('', '### 外部依赖 / 标准库');
        for (const dep of graph.external) {
          lines.push(`- ${dep.name}（import ${dep.count} 次）`);
        }
      }
      return ok(lines.join('\n'), graph);
    },
  },

  hotspots: {
    description: '复杂度热点：最复杂的函数、最大的文件',
    run({ index }, { limit = 10 } = {}) {
      const { byComplexity, filesByLines } = Q.hotspots(index, { limit });

      const lines = ['## 复杂度热点（函数）', '', '| 函数 | 圈复杂度 | 行数 | 位置 |', '| --- | --- | --- | --- |'];
      for (const sym of byComplexity) {
        lines.push(`| \`${sym.name}\` | ${sym.complexity} | ${sym.lines} | ${sym.file}:${sym.startLine} |`);
      }

      lines.push('', '## 大文件 Top', '', '| 文件 | 行数 | 符号数 | 语言 |', '| --- | --- | --- | --- |');
      for (const file of filesByLines) {
        lines.push(`| ${file.file} | ${file.lines} | ${file.symbols} | ${file.language} |`);
      }
      return ok(lines.join('\n'), { byComplexity, filesByLines });
    },
  },

  todos: {
    description: '汇总仓库里的 TODO / FIXME / HACK 注释',
    run({ index }) {
      const list = Q.allTodos(index);
      if (list.length === 0) return ok('没有发现 TODO / FIXME / HACK 注释。', []);

      const lines = [`## TODO 清单（${list.length} 条）`, ''];
      for (const item of list) {
        lines.push(`- [${item.tag}] ${item.file}:${item.line} — ${item.text}`);
      }
      return ok(lines.join('\n'), list);
    },
  },

  duplicates: {
    description: '重复代码检测：找出文件内连续重复的代码块，可提示提取为函数',
    run({ index }, { minLines = 4 } = {}) {
      const groups = Q.findDuplicates(index, { minLines });
      if (groups.length === 0) return ok(`没有发现 ${minLines} 行以上的重复代码块。`, []);

      const lines = [`## 发现 ${groups.length} 组重复代码块`, ''];
      groups.forEach((group, i) => {
        lines.push(`### 重复块 ${i + 1}：${group.length} 行 × ${group.occurrences.length} 处（${group.file}）`);
        lines.push('```' + group.language);
        lines.push(group.normLines.join('\n'));
        lines.push('```');
        lines.push('出现位置：' + group.occurrences.map((o) => `${group.file}:${o.startLine}-${o.endLine}`).join('、'));
        lines.push('');
      });
      lines.push('可运行 `node codescope/agent.mjs refactor --root <dir>` 预览自动提取，加 `--apply` 应用。');
      return ok(lines.join('\n'), groups);
    },
  },
};
