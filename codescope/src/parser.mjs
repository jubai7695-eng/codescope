// CodeScope 解析器
// 从源码中提取：符号（函数/方法/类）及范围、圈复杂度、import、TODO 注释。
// 支持 JavaScript / TypeScript / Python；其它语言只做基础统计。

import { extname } from 'node:path';

// 扩展名 → 语言
export const EXT_LANG = new Map([
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.jsx', 'javascript'],
  ['.ts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.py', 'python'],
  ['.go', 'go'],
  ['.java', 'java'],
  ['.md', 'markdown'],
  ['.json', 'json'],
  ['.yml', 'yaml'],
  ['.yaml', 'yaml'],
  ['.css', 'css'],
  ['.html', 'html'],
  ['.vue', 'vue'],
]);

// 会被解析出符号的语言
export const CODE_LANGS = new Set(['javascript', 'typescript', 'python', 'go', 'java']);

export function detectLanguage(filePath) {
  return EXT_LANG.get(extname(filePath).toLowerCase()) || null;
}

// ---------- 去噪：把注释与字符串内容替换成空格（保持长度和换行不变） ----------
// 用于：复杂度计数量、引用匹配时避开注释和字符串里的干扰文本。

export function stripNoise(code, language) {
  if (language === 'python') return stripPython(code);
  if (language === 'javascript' || language === 'typescript' || language === 'go' || language === 'java') {
    return stripCLike(code);
  }
  return code;
}

function stripCLike(code) {
  const chars = code.split('');
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code[i];
    const d = code[i + 1];

    if (c === '/' && d === '/') {
      while (i < n && code[i] !== '\n') {
        chars[i] = ' ';
        i++;
      }
      continue;
    }

    if (c === '/' && d === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] !== '\n') chars[i] = ' ';
        i++;
      }
      if (i < n) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
      }
      continue;
    }

    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          chars[i] = ' ';
          if (i + 1 < n) chars[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i++;
          break;
        }
        if (code[i] !== '\n') chars[i] = ' ';
        i++;
      }
      continue;
    }

    i++;
  }

  // 箭头函数里的 => 被保留（不在字符串、注释里），不需要额外处理
  return chars.join('');
}

function stripPython(code) {
  const chars = code.split('');
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code[i];

    if (c === '#') {
      while (i < n && code[i] !== '\n') {
        chars[i] = ' ';
        i++;
      }
      continue;
    }

    if (code.startsWith('"""', i) || code.startsWith("'''", i)) {
      const quote = code.slice(i, i + 3);
      for (let k = 0; k < 3; k++) chars[i + k] = ' ';
      i += 3;
      while (i < n && !code.startsWith(quote, i)) {
        if (code[i] !== '\n') chars[i] = ' ';
        i++;
      }
      if (i < n) {
        for (let k = 0; k < 3; k++) chars[i + k] = ' ';
        i += 3;
      }
      continue;
    }

    if (c === '"' || c === "'") {
      const quote = c;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          chars[i] = ' ';
          if (i + 1 < n) chars[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i++;
          break;
        }
        if (code[i] !== '\n') chars[i] = ' ';
        i++;
      }
      continue;
    }

    i++;
  }

  return chars.join('');
}

// ---------- 通用工具 ----------

function normalizeNewlines(code) {
  return code.replace(/\r\n?/g, '\n');
}

// 从 openIdx 处的 '{' 开始，找到与之匹配的 '}' 的下标（跳过字符串、注释）
function findBlockEnd(code, openIdx) {
  let depth = 0;
  let i = openIdx;
  const n = code.length;

  while (i < n) {
    const c = code[i];
    const d = code[i + 1];

    if (c === '/' && d === '/') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

// 某个字符下标所在的行号（1-based）
function lineNumberOf(code, index) {
  let line = 1;
  for (let i = 0; i < index && i < code.length; i++) {
    if (code[i] === '\n') line++;
  }
  return line;
}

function indentOf(line) {
  const m = line.match(/^(\s*)/);
  return m ? m[1].length : 0;
}

// 圈复杂度：基础 1，每个分支/判断 +1（近似值，够用于排序定位）
export function countComplexity(body, language) {
  let score = 1;
  if (language === 'python') {
    score += (body.match(/\b(if|elif|for|while|except|and|or)\b/g) || []).length;
  } else {
    score += (body.match(/\b(if|for|while|case|catch)\b/g) || []).length;
    score += (body.match(/&&|\|\|/g) || []).length;
    score += (body.match(/\?(?!\.)/g) || []).length;
  }
  return score;
}

function extractTodos(lines) {
  const todos = [];
  lines.forEach((line, idx) => {
    const m = line.match(/\b(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)$/);
    if (m) todos.push({ line: idx + 1, tag: m[1], text: m[2].trim().slice(0, 120) });
  });
  return todos;
}

// ---------- JavaScript / TypeScript ----------

function extractJsImports(code) {
  const found = new Set();

  const staticImport = /^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  let m;
  while ((m = staticImport.exec(code))) found.add(m[1]);

  const requireRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = requireRe.exec(code))) found.add(m[1]);

  const dynamicImport = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynamicImport.exec(code))) found.add(m[1]);

  return [...found];
}

const JS_METHOD_RESERVED = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'else', 'do', 'try', 'with', 'return', 'function', 'class',
]);

function extractJsSymbols(code, lines, clean) {
  const cleanLines = clean.split('\n');
  const symbols = [];
  const classRanges = [];

  // 辅助：由行号求该行在 code 中的起始下标
  const lineStarts = [];
  {
    let offset = 0;
    for (const line of lines) {
      lineStarts.push(offset);
      offset += line.length + 1;
    }
  }

  // 第一遍：找 class 并记录范围
  for (let i = 0; i < cleanLines.length; i++) {
    const m = cleanLines[i].match(/^(\s*)(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
    if (!m) continue;

    const openIdx = cleanLines[i].indexOf('{', m[0].length - 1) >= 0
      ? lineStarts[i] + cleanLines[i].indexOf('{')
      : clean.indexOf('{', lineStarts[i]);
    let endLine = i + 1;
    if (openIdx >= 0 && openIdx - lineStarts[i] < cleanLines[i].length + 200) {
      const closeIdx = findBlockEnd(code, openIdx);
      if (closeIdx >= 0) endLine = lineNumberOf(code, closeIdx);
    }

    classRanges.push({ startLine: i + 1, endLine, indent: m[1].length });
    symbols.push({
      name: m[2],
      kind: 'class',
      startLine: i + 1,
      endLine,
      lines: endLine - i,
      params: [],
      exported: /\bexport\b/.test(cleanLines[i]),
      complexity: 1,
    });
    // 跳过大类内部，避免把内部行误当成顶层定义（方法在下一遍统一扫描）
  }

  // 第二遍：找 function / arrow function / method
  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i];
    let match;
    let name;
    let kind;
    let paramText = '';

    if ((match = line.match(/^(\s*)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/))) {
      name = match[2];
      kind = 'function';
      paramText = match[3];
    } else if ((match = line.match(/^(\s*)(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>/))) {
      name = match[2];
      kind = 'function';
      paramText = match[3] ?? match[4] ?? '';
    } else if ((match = line.match(/^(\s{2,})(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/))) {
      if (JS_METHOD_RESERVED.has(match[2])) continue;
      name = match[2];
      kind = 'method';
      paramText = match[3];
    } else {
      continue;
    }

    const indent = match[1].length;

    // 判断是否位于某个 class 内部
    const inClass = classRanges.some((r) => i + 1 >= r.startLine && i + 1 <= r.endLine && indent > r.indent);
    if (kind === 'method' && !inClass) kind = 'function';

    // 箭头函数表达式体（同一行内没有 {）：视为单行函数
    const isSingleLineArrow = kind === 'function' && line.includes('=>') && !line.includes('{');

    let endLine = i + 1;
    let bodyClean = line;

    if (!isSingleLineArrow) {
      // 从当前行起向后最多 20 行寻找函数体的 '{'（处理多行参数）
      let openIdx = -1;
      for (let r = i; r < Math.min(cleanLines.length, i + 20); r++) {
        const idx = cleanLines[r].indexOf('{');
        if (idx !== -1) {
          openIdx = lineStarts[r] + idx;
          break;
        }
      }

      if (openIdx !== -1) {
        const closeIdx = findBlockEnd(code, openIdx);
        if (closeIdx !== -1) {
          endLine = lineNumberOf(code, closeIdx);
          bodyClean = clean.slice(openIdx, closeIdx + 1);
        }
      }
    }

    symbols.push({
      name,
      kind,
      startLine: i + 1,
      endLine,
      lines: endLine - i,
      params: paramText.split(',').map((s) => s.trim()).filter(Boolean),
      exported: /\bexport\b/.test(line) || !line.startsWith('  '),
      complexity: countComplexity(bodyClean, 'javascript'),
    });
  }

  return symbols;
}

// ---------- Python ----------

function extractPyImports(code) {
  const found = new Set();
  for (const line of code.split('\n')) {
    let m = line.match(/^\s*import\s+([\w.]+)/);
    if (m) {
      found.add(m[1]);
      continue;
    }
    m = line.match(/^\s*from\s+([\w.]+)\s+import\b/);
    if (m) found.add(m[1]);
  }
  return [...found];
}

// Python 用缩进决定块范围：返回 0-based 的最后一行下标
function findPyBlockEnd(cleanLines, startIdx) {
  const baseIndent = indentOf(cleanLines[startIdx]);
  let end = startIdx;
  for (let j = startIdx + 1; j < cleanLines.length; j++) {
    const line = cleanLines[j];
    if (line.trim() === '') continue;
    if (indentOf(line) <= baseIndent) break;
    end = j;
  }
  return end;
}

function extractPySymbols(lines, clean) {
  const cleanLines = clean.split('\n');
  const symbols = [];
  const classRanges = [];

  // 第一遍：class
  for (let i = 0; i < cleanLines.length; i++) {
    const m = cleanLines[i].match(/^(\s*)class\s+(\w+)/);
    if (!m) continue;
    const endLine = findPyBlockEnd(cleanLines, i) + 1;
    classRanges.push({ startLine: i + 1, endLine, indent: m[1].length });
    symbols.push({
      name: m[2],
      kind: 'class',
      startLine: i + 1,
      endLine,
      lines: endLine - i,
      params: [],
      exported: !m[2].startsWith('_'),
      complexity: 1,
    });
  }

  // 第二遍：def
  for (let i = 0; i < cleanLines.length; i++) {
    const m = cleanLines[i].match(/^(\s*)(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)/);
    if (!m) continue;

    const indent = m[1].length;
    const endLine = findPyBlockEnd(cleanLines, i) + 1;
    const inClass = classRanges.some((r) => i + 1 >= r.startLine && i + 1 <= r.endLine && indent > r.indent);
    const bodyClean = cleanLines.slice(i + 1, endLine).join('\n');

    symbols.push({
      name: m[2],
      kind: inClass ? 'method' : 'function',
      startLine: i + 1,
      endLine,
      lines: endLine - i,
      params: m[3].split(',').map((s) => s.trim()).filter(Boolean),
      exported: !m[2].startsWith('_'),
      complexity: countComplexity(bodyClean, 'python'),
    });
  }

  return symbols;
}

// ---------- 对外入口 ----------

export function parseSource(rawCode, language) {
  const code = normalizeNewlines(rawCode);
  const lines = code.split('\n');
  const clean = stripNoise(code, language);

  let symbols = [];
  let imports = [];

  if (language === 'javascript' || language === 'typescript') {
    symbols = extractJsSymbols(code, lines, clean);
    imports = extractJsImports(code);
  } else if (language === 'python') {
    symbols = extractPySymbols(lines, clean);
    imports = extractPyImports(code);
  }

  return {
    lines: lines.length,
    symbols,
    imports,
    todos: extractTodos(lines),
  };
}
