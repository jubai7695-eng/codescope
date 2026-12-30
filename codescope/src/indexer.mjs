// CodeScope 索引器
// 遍历仓库 → 解析代码文件 → 生成可增量更新的索引（.codescope/index.json）

import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { detectLanguage, parseSource, CODE_LANGS } from './parser.mjs';

export const INDEX_DIR = '.codescope';
export const INDEX_FILE = 'index.json';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.nuxt',
  '.venv', 'venv', '__pycache__', '.codescope', '.idea', '.vscode', '.pytest_cache',
]);

// 遍历仓库所有文件，返回 POSIX 风格相对路径（稳定排序）
export function walkFiles(root) {
  const files = [];
  const dirs = [''];

  while (dirs.length > 0) {
    const rel = dirs.pop();
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const childRel = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        dirs.push(childRel);
      } else if (entry.isFile()) {
        files.push(childRel);
      }
    }
  }

  return files.sort();
}

function safeReadJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function loadIndex(root) {
  const file = join(root, INDEX_DIR, INDEX_FILE);
  if (!existsSync(file)) return null;
  return safeReadJson(file);
}

// 构建索引。force 为 true 时忽略旧索引全量重建
export function buildIndex(root, { force = false } = {}) {
  const absRoot = resolve(root);
  const indexDir = join(absRoot, INDEX_DIR);
  const indexFile = join(indexDir, INDEX_FILE);

  const old = force ? null : safeReadJson(indexFile);
  const oldFiles = old && old.files ? old.files : {};

  const allFiles = walkFiles(absRoot);
  const files = {};
  let parsedCount = 0;
  let reusedCount = 0;
  let skippedCount = 0;

  for (const rel of allFiles) {
    const language = detectLanguage(rel);
    if (!language || !CODE_LANGS.has(language)) {
      skippedCount++;
      continue;
    }

    const abs = join(absRoot, rel);
    let stat;
    try {
      stat = statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    // 增量：mtime 和 size 都没变则直接复用旧解析结果
    const prev = oldFiles[rel];
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
      files[rel] = prev;
      reusedCount++;
      continue;
    }

    const code = readFileSync(abs, 'utf8');
    const parsed = parseSource(code, language);

    files[rel] = {
      language,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      lines: parsed.lines,
      imports: parsed.imports,
      symbols: parsed.symbols,
      todos: parsed.todos,
    };
    parsedCount++;
  }

  // 汇总统计
  const languages = {};
  let totalLines = 0;
  let totalSymbols = 0;
  for (const meta of Object.values(files)) {
    languages[meta.language] = (languages[meta.language] || 0) + 1;
    totalLines += meta.lines;
    totalSymbols += meta.symbols.length;
  }

  const index = {
    version: 1,
    root: absRoot,
    generatedAt: new Date().toISOString(),
    stats: {
      files: Object.keys(files).length,
      skipped: skippedCount,
      lines: totalLines,
      symbols: totalSymbols,
      languages,
    },
    files,
  };

  mkdirSync(indexDir, { recursive: true });
  writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n', 'utf8');

  return {
    index,
    meta: { parsed: parsedCount, reused: reusedCount, skipped: skippedCount, indexFile },
  };
}

// 把 import 的模块说明符解析为仓库内部的相对文件；解析不到返回 null
export function resolveImportSpec(fromFile, spec, fileSet) {
  if (!spec) return null;

  // 相对路径导入：./x、../y、.foo（Python 相对导入不常见，简单忽略）
  if (spec.startsWith('.')) {
    const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
    const joined = normalizePosix(dir ? dir + '/' + spec : spec);
    if (fileSet.has(joined)) return joined;
    for (const ext of ['.js', '.ts', '.jsx', '.tsx', '.mjs', '/index.js', '/index.ts']) {
      if (fileSet.has(joined + ext)) return joined + ext;
    }
    return null;
  }

  // Python 模块路径：app.services.stock → app/services/stock.py
  if (!spec.includes('/')) {
    const path = spec.replace(/\./g, '/');
    for (const candidate of [path + '.py', path + '/__init__.py']) {
      if (fileSet.has(candidate)) return candidate;
    }
  }

  return null;
}

export function isExternalSpec(spec) {
  if (!spec) return false;
  if (spec.startsWith('.')) return false; // 相对导入，解析不到内部文件时不归为外部
  return true;
}

// 归一化 POSIX 路径中的 ./ 和 ../
function normalizePosix(path) {
  const parts = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}
