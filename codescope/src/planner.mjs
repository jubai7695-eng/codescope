// CodeScope 离线意图规划器
// 把用户的自然语言问题映射成一串工具调用计划（无需大模型也能工作）。

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'what', 'where', 'which', 'who', 'whom', 'how', 'why', 'when',
  'does', 'do', 'did', 'can', 'could', 'should', 'will', 'would',
  'in', 'of', 'to', 'and', 'or', 'for', 'this', 'that', 'these', 'those',
  'it', 'its', 'with', 'on', 'by', 'from', 'at', 'as', 'about', 'into', 'over',
  'code', 'project', 'repo', 'repository', 'file', 'files',
  'function', 'functions', 'class', 'classes', 'method', 'methods', 'symbol', 'symbols',
  'find', 'show', 'list', 'give', 'tell', 'look', 'me', 'please', 'help', 'all',
  'use', 'used', 'uses', 'using', 'called', 'call', 'calls', 'caller', 'callers',
  'reference', 'references', 'impact', 'analysis', 'change', 'changes', 'changing',
  'affect', 'affects', 'defined', 'define', 'detail', 'details', 'there', 'here',
  'they', 'them', 'their', 'not', 'no', 'yes', 'some', 'any', 'every', 'each', 'my',
]);

// 从问题中提取“像标识符”的词；优先反引号包裹的内容
export function extractIdentifiers(question) {
  const backticked = [...String(question).matchAll(/`([^`]+)`/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  if (backticked.length > 0) return backticked;

  const tokens = (String(question).match(/[A-Za-z_$][\w$]*/g) || [])
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token.toLowerCase()));

  const unique = [...new Set(tokens)];
  unique.sort((a, b) => scoreIdentifier(b) - scoreIdentifier(a) || b.length - a.length);
  return unique;
}

function scoreIdentifier(token) {
  let score = 0;
  if (token.includes('_')) score += 2; // snake_case
  if (/[a-z][A-Z]/.test(token)) score += 2; // camelCase / PascalCase
  return score;
}

// 把问题映射为工具调用计划：[{ tool, args }]
export function planQuestion(question) {
  const text = String(question || '').trim();
  const lower = text.toLowerCase();
  const ids = extractIdentifiers(text);
  const firstId = ids[0] || null;

  // 1. 重复代码
  if (/重复|duplicat|clone|冗余/.test(lower)) {
    return [{ tool: 'duplicates', args: {} }];
  }

  // 2. 模块依赖 / 架构图
  if (/依赖|模块图|架构图|dependenc|mermaid|import/.test(lower)) {
    return [{ tool: 'module_graph', args: {} }];
  }

  // 2. 复杂度热点 / 代码质量
  if (/热点|复杂|最长|最大的文件|质量|hotspot|complexity|smell/.test(lower)) {
    return [
      { tool: 'hotspots', args: {} },
      { tool: 'todos', args: {} },
    ];
  }

  // 3. TODO 清单
  if (/todo|fixme|hack|待办/.test(lower)) {
    return [{ tool: 'todos', args: {} }];
  }

  // 4. 被调用排行
  if (/被调用最多|最常被调用|最热门|most referenced|ranking/.test(lower)) {
    return [{ tool: 'most_referenced', args: {} }];
  }

  // 5. 影响分析
  if (/影响|impact|affect|改了会|修改会|改动/.test(lower) && firstId) {
    return [
      { tool: 'impact', args: { name: firstId } },
      { tool: 'references', args: { name: firstId } },
    ];
  }

  // 6. 正向调用链
  if (/调用链|调用图|call ?graph|callees/.test(lower) && firstId) {
    return [{ tool: 'call_graph', args: { name: firstId } }];
  }

  // 7. 引用 / 调用者
  if (/引用|调用|谁用|谁调|caller|\bcalls?\b|reference/.test(lower) && firstId) {
    return [
      { tool: 'references', args: { name: firstId } },
      { tool: 'impact', args: { name: firstId } },
    ];
  }

  // 8. 符号详情
  if (firstId && /在哪|定义|实现|是什么|详情|解释|看看|what is|where is|defined|detail/.test(lower)) {
    return [{ tool: 'symbol_detail', args: { name: firstId } }];
  }

  // 9. 项目概览
  if (/概览|总览|结构|简介|介绍|overview|structure|summary/.test(lower)) {
    return [{ tool: 'overview', args: {} }];
  }

  // 10. 带标识符的泛问 → 搜索 + 详情
  if (firstId) {
    return [
      { tool: 'search_symbols', args: { query: firstId } },
      { tool: 'symbol_detail', args: { name: firstId } },
    ];
  }

  // 11. 列出符号
  if (/函数|符号|列表|list|symbol/.test(lower)) {
    return [{ tool: 'search_symbols', args: { query: '*' } }];
  }

  // 12. 兜底：概览
  return [{ tool: 'overview', args: {} }];
}
