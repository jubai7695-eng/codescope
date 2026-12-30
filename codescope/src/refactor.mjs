// CodeScope 自动重构：把重复代码块提取为函数
// 流程：检测重复块（queries.findDuplicates）→ 近似数据流分析出参数 → 生成辅助函数
//       → 把每处重复块替换为函数调用（applyExtraction 才真正写文件，默认只预览）

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripNoise } from './parser.mjs';
import { flattenSymbols } from './queries.mjs';

const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'True', 'False', 'None',
]);

const PY_BUILTINS = new Set([
  'f', 'b', 'r', 'u', 'print', 'len', 'str', 'int', 'float', 'bool', 'range', 'enumerate', 'zip',
  'sum', 'min', 'max', 'sorted', 'list', 'dict', 'set', 'tuple', 'isinstance', 'open', 'abs',
  'round', 'any', 'all', 'map', 'filter',
]);

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in',
  'instanceof', 'let', 'new', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'try',
  'typeof', 'var', 'void', 'while', 'with', 'yield', 'true', 'false', 'null', 'undefined',
  'console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Set', 'Map', 'Promise',
]);

// 去掉公共前导缩进
function dedent(lines) {
  const indents = lines
    .filter((line) => line.trim() !== '')
    .map((line) => line.match(/^\s*/)[0].length);
  const min = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => (line.trim() === '' ? '' : line.slice(min)));
}

// 收集代码块内“被赋值/定义”的局部变量名
function collectDefinedNames(dedentedLines, language) {
  const defined = new Set();
  for (const line of dedentedLines) {
    if (language === 'python') {
      const assign = line.match(/^\s*([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/);
      if (assign) defined.add(assign[1]);
      const loop = line.match(/^\s*for\s+(.+?)\s+in\b/);
      if (loop) {
        for (const name of loop[1].match(/[A-Za-z_]\w*/g) || []) defined.add(name);
      }
      const withAs = line.match(/\bas\s+([A-Za-z_]\w*)\s*:/);
      if (withAs) defined.add(withAs[1]);
    } else {
      const decl = line.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
      if (decl) defined.add(decl[1]);
      const fn = line.match(/^\s*function\s+([A-Za-z_$][\w$]*)/);
      if (fn) defined.add(fn[1]);
    }
  }
  return defined;
}

// 收集文件顶层已有的名字（import、顶层函数/类/常量），这些在提取出的函数里可直接用，不用当参数
function collectTopLevelNames(rawLines, language) {
  const names = new Set();

  for (const line of rawLines) {
    if (!line || /^\s/.test(line)) continue; // 只看顶格行

    if (language === 'python') {
      let m = line.match(/^from\s+\S+\s+import\s+(.+)$/);
      if (m) {
        for (const part of m[1].replace(/[()]/g, '').split(',')) {
          const seg = part.trim().split(/\s+as\s+/);
          const name = (seg[1] || seg[0]).trim();
          if (name) names.add(name);
        }
        continue;
      }
      m = line.match(/^import\s+(.+)$/);
      if (m) {
        for (const part of m[1].split(',')) {
          const seg = part.trim().split(/\s+as\s+/);
          const raw = (seg[1] || seg[0]).trim();
          names.add(raw.split('.')[0]);
        }
        continue;
      }
      m = line.match(/^(?:def|class)\s+([A-Za-z_]\w*)/);
      if (m) {
        names.add(m[1]);
        continue;
      }
      m = line.match(/^([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/);
      if (m) names.add(m[1]);
    } else {
      let m = line.match(/^import\s+\{([^}]*)\}/);
      if (m) {
        for (const part of m[1].split(',')) {
          const seg = part.trim().split(/\s+as\s+/);
          const name = (seg[1] || seg[0]).trim();
          if (name) names.add(name);
        }
        continue;
      }
      m = line.match(/^import\s+([A-Za-z_$][\w$]*)/);
      if (m) {
        names.add(m[1]);
        continue;
      }
      m = line.match(/^(?:export\s+)?(?:default\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/);
      if (m) names.add(m[1]);
    }
  }

  return names;
}

// 近似自由变量分析：块内使用、但未在块内定义的标识符 → 需要作为函数参数
export function analyzeFreeVariables(dedentedLines, language, rawFileLines) {
  const defined = collectDefinedNames(dedentedLines, language);
  const topLevel = collectTopLevelNames(rawFileLines, language);
  const keywords = language === 'python' ? PY_KEYWORDS : JS_KEYWORDS;
  const builtins = language === 'python' ? PY_BUILTINS : new Set(['parseInt', 'parseFloat', 'isNaN']);

  // 去掉注释/字符串内容，并剔除成员访问（如 item.name 中的 name），只留变量本身
  const clean = stripNoise(dedentedLines.join('\n'), language).replace(/\.[A-Za-z_$][\w$]*/g, ' ');
  const tokens = clean.match(/[A-Za-z_$][\w$]*/g) || [];

  const params = [];
  for (const token of tokens) {
    if (defined.has(token) || keywords.has(token) || builtins.has(token) || topLevel.has(token)) continue;
    if (!params.includes(token)) params.push(token);
  }
  return params;
}

function buildFunctionCode({ name, params, lines, language }) {
  if (language === 'python') {
    const body = lines.map((line) => (line.trim() === '' ? '' : '    ' + line)).join('\n');
    return `def ${name}(${params.join(', ')}):\n${body}`;
  }
  const body = lines.map((line) => (line.trim() === '' ? '' : '  ' + line)).join('\n');
  return `function ${name}(${params.join(', ')}) {\n${body}\n}`;
}

// 根据一组重复块生成重构方案（不修改文件）
export function planExtraction(index, group, { name } = {}) {
  const { file, language, occurrences } = group;
  const absFile = join(index.root, file);
  const rawText = readFileSync(absFile, 'utf8').replace(/\r\n?/g, '\n');
  const rawLines = rawText.split('\n');

  const blockLines = rawLines.slice(occurrences[0].startLine - 1, occurrences[0].endLine);
  const dedented = dedent(blockLines);

  // 安全校验 1：块内不能有 return / raise / break 等控制转移语句
  const jump = dedented.find((line) => /^\s*(return|yield|raise|throw|break|continue)\b/.test(line));
  if (jump) {
    return { ok: false, error: `重复块包含控制转移语句（${jump.trim()}），暂不支持自动提取，请手动重构。` };
  }

  // 安全校验 2：JS 块依赖 this 时提取为普通函数会改变语义
  if (language !== 'python' && /\bthis\b/.test(stripNoise(dedented.join('\n'), language))) {
    return { ok: false, error: '重复块依赖 this，提取为普通函数会改变语义，请手动重构。' };
  }

  // 安全校验 3：块内定义的局部变量若在块之外仍被使用，提取后会丢失 → 中止
  const defined = collectDefinedNames(dedented, language);
  const fileSymbols = index.files[file].symbols.filter((s) => s.kind !== 'class');
  for (const occ of occurrences) {
    const enclosing = fileSymbols.find((s) => occ.startLine > s.startLine && occ.endLine <= s.endLine);
    if (!enclosing) continue;
    for (let ln = enclosing.startLine; ln <= enclosing.endLine; ln++) {
      if (ln >= occ.startLine && ln <= occ.endLine) continue;
      const line = rawLines[ln - 1] || '';
      for (const varName of defined) {
        if (new RegExp('\\b' + varName + '\\b').test(line)) {
          return {
            ok: false,
            error: `局部变量 ${varName} 在重复块之外仍被使用（第 ${ln} 行），自动提取会改变语义，请手动重构。`,
          };
        }
      }
    }
  }

  const params = analyzeFreeVariables(dedented, language, rawLines);
  const isJs = language !== 'python';

  // 生成不与现有符号冲突的函数名
  const existing = new Set(flattenSymbols(index).map((s) => s.name));
  let helperName = name || (isJs ? 'extractedHelper' : 'extracted_helper');
  if (existing.has(helperName)) {
    let suffix = 2;
    while (existing.has(`${helperName}_${suffix}`)) suffix++;
    helperName = `${helperName}_${suffix}`;
  }

  const functionCode = buildFunctionCode({ name: helperName, params, lines: dedented, language });

  const replacements = occurrences.map((occ) => {
    const indent = rawLines[occ.startLine - 1].match(/^(\s*)/)[1];
    const callText = isJs
      ? `${indent}${helperName}(${params.join(', ')});`
      : `${indent}${helperName}(${params.join(', ')})`;
    return {
      startLine: occ.startLine,
      endLine: occ.endLine,
      indent,
      callText,
    };
  });

  return {
    ok: true,
    plan: {
      file,
      language,
      name: helperName,
      params,
      lines: group.length,
      occurrences: replacements,
      functionCode,
    },
  };
}

// 把方案真正写回文件：倒序替换各重复块为函数调用，并把新函数追加到文件末尾
export function applyExtraction(index, plan) {
  const absFile = join(index.root, plan.file);
  const text = readFileSync(absFile, 'utf8').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  const sorted = [...plan.occurrences].sort((a, b) => b.startLine - a.startLine);
  for (const occ of sorted) {
    lines.splice(occ.startLine - 1, occ.endLine - occ.startLine + 1, occ.callText);
  }

  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  lines.push('', ...plan.functionCode.split('\n'), '');
  writeFileSync(absFile, lines.join('\n'), 'utf8');
  return absFile;
}

// 人类可读的重构预览
export function formatPlanPreview(plan) {
  const out = [];
  out.push(`将 ${plan.lines} 行重复代码提取为函数 \`${plan.name}(${plan.params.join(', ')})\`（${plan.file}）`);
  out.push('');
  out.push(`替换 ${plan.occurrences.length} 处重复代码：`);
  for (const occ of plan.occurrences) {
    out.push(`  - 第 ${occ.startLine}-${occ.endLine} 行 → ${occ.callText.trim()}`);
  }
  out.push('');
  out.push('新增函数（追加到文件末尾）：');
  out.push('```' + plan.language);
  out.push(plan.functionCode);
  out.push('```');
  return out.join('\n');
}
