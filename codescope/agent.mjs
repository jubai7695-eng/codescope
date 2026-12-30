#!/usr/bin/env node
// CodeScope Agent —— 代码库分析智能体
//
// 子命令：
//   index    建立/增量更新索引
//   ask      单次提问：规划 → 调用工具 → 输出答案
//   report   生成完整的 Markdown 分析报告
//   explore  交互式 REPL
//
// 默认使用离线意图规划器；加 --llm 并配置 API Key 后，由大模型自主选择工具。

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

import { buildIndex, loadIndex } from './src/indexer.mjs';
import { TOOLS } from './src/tools.mjs';
import { planQuestion } from './src/planner.mjs';
import { allTodos, hotspots, mostReferenced, findDuplicates, buildDashboardData } from './src/queries.mjs';
import { planExtraction, applyExtraction, formatPlanPreview } from './src/refactor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const C = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
};

// ---------- 参数解析 ----------

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
        flags[key] = argv[++i];
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

function normalizePath(p) {
  const abs = resolve(p || '');
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function formatArgs(args) {
  if (!args || Object.keys(args).length === 0) return '';
  return Object.entries(args)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? JSON.stringify(value) : value}`)
    .join(', ');
}

function printHelp() {
  console.log(`CodeScope Agent —— 代码库分析智能体

用法:
  node codescope/agent.mjs index   [--root <dir>] [--force]        建立/更新索引
  node codescope/agent.mjs ask     "<问题>" [--root <dir>] [--llm]  分析并回答问题
  node codescope/agent.mjs report  [--root <dir>] [--out <file>]    生成 Markdown 分析报告
  node codescope/agent.mjs explore [--root <dir>] [--llm]           进入交互模式
  node codescope/agent.mjs refactor [--root <dir>] [--min-lines N] [--name <fn>] [--file <path>] [--apply]
                                                                     自动重构：识别重复代码并提取为函数
                                                                     （默认只预览，加 --apply 才修改文件）
  node codescope/agent.mjs export  [--root <dir>] [--out <file>]    导出 Dashboard 数据 JSON（给 codescope-app 使用）

示例:
  node codescope/agent.mjs index --root codescope/sample-project
  node codescope/agent.mjs ask "谁调用了 calculate_restock" --root codescope/sample-project
  node codescope/agent.mjs ask "模块依赖图" --root codescope/sample-project
  node codescope/agent.mjs report --root codescope/sample-project
  node codescope/agent.mjs refactor --root codescope/sample-project
  node codescope/agent.mjs refactor --root codescope/sample-project --apply
  node codescope/agent.mjs export --root codescope/sample-project --out codescope-app/data.json

环境变量（仅 --llm 时可选）:
  CODESCOPE_API_KEY / OPENAI_API_KEY   大模型 API Key
  CODESCOPE_BASE_URL                   OpenAI 兼容接口（默认 https://api.openai.com/v1）
  CODESCOPE_MODEL                      模型名（默认 gpt-4o-mini）`);
}

// ---------- LLM 调用（可选） ----------

function hasLlmKey() {
  return Boolean(process.env.CODESCOPE_API_KEY || process.env.OPENAI_API_KEY);
}

async function chatCompletion(messages) {
  const apiKey = process.env.CODESCOPE_API_KEY || process.env.OPENAI_API_KEY;
  const baseUrl = (process.env.CODESCOPE_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.CODESCOPE_MODEL || 'gpt-4o-mini';

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, temperature: 0.2, messages }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

// 从大模型回复中提取 JSON 对象（容忍 ```json 代码块包裹）
function parseJsonObject(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

// ---------- Agent ----------

class Agent {
  constructor({ root, llm = false }) {
    this.root = root;
    this.llm = llm;
    this.index = null;
  }

  ensureIndex() {
    let index = loadIndex(this.root);
    if (!index) {
      const { index: built, meta } = buildIndex(this.root);
      index = built;
      console.log(`${C.dim}未找到索引，已自动建立（解析 ${meta.parsed} 个文件）。${C.reset}`);
    } else if (normalizePath(index.root) !== normalizePath(this.root)) {
      // 仓库被移动/复制到新路径时，旧索引里记录的绝对路径已失效，自动重建
      const { index: built } = buildIndex(this.root);
      index = built;
      console.log(`${C.dim}索引路径已变化，已自动重建索引。${C.reset}`);
    }
    this.index = index;
    return index;
  }

  async runTool(name, args = {}) {
    const tool = TOOLS[name];
    if (!tool) return { ok: false, error: `未知工具 ${name}` };
    try {
      return await tool.run({ index: this.index, root: this.root }, args);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  // 单次提问：LLM 自主规划（可选）→ 离线规划 → 依次执行工具
  async ask(question) {
    this.ensureIndex();
    console.log(`\n${C.bold}问题${C.reset} ${question}`);

    if (this.llm) {
      const answer = await this.llmLoop(question);
      if (answer) return answer;
      console.log(`${C.dim}LLM 模式不可用，改用离线规划器。${C.reset}`);
    }

    const plan = planQuestion(question);
    const planText = plan
      .map((step) => `${step.tool}(${formatArgs(step.args)})`)
      .join(' → ');
    console.log(`${C.magenta}计划${C.reset} ${planText}`);

    const outputs = [];
    for (let i = 0; i < plan.length; i++) {
      const step = plan[i];
      console.log(`\n${C.cyan}▸ 步骤 ${i + 1}${C.reset} ${C.yellow}${step.tool}(${formatArgs(step.args)})${C.reset}`);

      const result = await this.runTool(step.tool, step.args);
      if (!result.ok) {
        console.log(`${C.dim}  工具报错：${result.error}${C.reset}`);
        continue;
      }
      console.log(result.text);
      outputs.push(result.text);
    }

    return outputs.join('\n\n');
  }

  // 大模型 tool-loop：模型每轮返回一个 JSON（调用工具或给最终答案）
  async llmLoop(question) {
    if (!hasLlmKey()) return null;

    const catalog = Object.entries(TOOLS)
      .map(([name, tool]) => `- ${name}: ${tool.description}`)
      .join('\n');

    const messages = [
      {
        role: 'system',
        content: [
          '你是 CodeScope 代码库分析 Agent，只能通过调用工具来获取信息。',
          '可用工具：',
          catalog,
          '',
          '每次只回复一个 JSON 对象，不要输出其它文字。格式二选一：',
          '{"thought": "你的思考", "tool": "工具名", "args": {...}}',
          '{"thought": "你的思考", "final_answer": "给用户的中文最终回答"}',
          '最多调用 6 次工具，信息足够后必须给出 final_answer。',
        ].join('\n'),
      },
      { role: 'user', content: `问题：${question}` },
    ];

    try {
      for (let step = 0; step < 6; step++) {
        const reply = await chatCompletion(messages);
        const parsed = parseJsonObject(reply);
        if (!parsed) return null;

        if (parsed.thought) console.log(`${C.magenta}思考${C.reset} ${parsed.thought}`);

        if (parsed.final_answer) {
          console.log(`\n${C.bold}回答${C.reset}\n${parsed.final_answer}`);
          return parsed.final_answer;
        }
        if (!parsed.tool) return null;

        console.log(`\n${C.cyan}▸ 步骤 ${step + 1}${C.reset} ${C.yellow}${parsed.tool}(${formatArgs(parsed.args || {})})${C.reset}`);
        const result = await this.runTool(parsed.tool, parsed.args || {});
        console.log(result.ok ? result.text : `工具报错：${result.error}`);

        messages.push({ role: 'assistant', content: reply });
        messages.push({
          role: 'user',
          content: result.ok
            ? `工具 ${parsed.tool} 的输出：\n${result.text}`
            : `工具 ${parsed.tool} 出错：${result.error}`,
        });
      }
    } catch (err) {
      console.log(`${C.dim}LLM 调用失败：${err.message}${C.reset}`);
      return null;
    }
    return null;
  }
}

// ---------- index 子命令 ----------

function indexCommand(argv) {
  const { flags } = parseArgs(argv);
  const root = resolve(flags.root || process.cwd());
  const force = flags.force === true;

  console.log(`${C.bold}CodeScope 索引${C.reset}  ${C.dim}${root}${C.reset}`);

  const { index, meta } = buildIndex(root, { force });
  const stats = index.stats;
  const langText = Object.entries(stats.languages)
    .map(([lang, count]) => `${lang} ${count}`)
    .join('，');

  console.log(`\n${C.green}✓ 索引完成${C.reset}`);
  console.log(`  文件：${stats.files} 个源码文件（${langText || '无'}），跳过 ${stats.skipped} 个非代码文件`);
  console.log(`  规模：${stats.lines} 行，${stats.symbols} 个符号`);
  console.log(`  增量：新解析 ${meta.parsed}，复用缓存 ${meta.reused}`);
  console.log(`  索引：${meta.indexFile}`);
  return index;
}

// ---------- report 子命令 ----------

function buildReportAdvice(index) {
  const tips = [];

  const todos = allTodos(index);
  if (todos.length > 0) {
    const fixme = todos.filter((t) => t.tag === 'FIXME').length;
    tips.push(`清理 ${todos.length} 条 TODO/FIXME${fixme > 0 ? `（其中 ${fixme} 条 FIXME 建议优先处理）` : ''}。`);
  }

  const { byComplexity } = hotspots(index, { limit: 3 });
  const worst = byComplexity[0];
  if (worst && worst.complexity >= 6) {
    tips.push(`函数 \`${worst.name}\` 圈复杂度为 ${worst.complexity}（${worst.file}:${worst.startLine}），建议拆分。`);
  }

  const ranking = mostReferenced(index, { limit: 1 });
  if (ranking.length > 0) {
    tips.push(`\`${ranking[0].name}\` 被 ${ranking[0].callers} 个函数调用，是核心依赖点，修改前先用影响分析评估。`);
  }

  if (tips.length === 0) tips.push('暂未发现明显的复杂度或待办风险。');
  return tips;
}

async function reportCommand(argv) {
  const { flags } = parseArgs(argv);
  const root = resolve(flags.root || process.cwd());
  const agent = new Agent({ root });
  agent.ensureIndex();

  const steps = [
    ['overview', {}],
    ['hotspots', { limit: 8 }],
    ['most_referenced', { limit: 5 }],
    ['module_graph', {}],
    ['todos', {}],
  ];

  const sections = [];
  for (const [tool, toolArgs] of steps) {
    console.log(`${C.cyan}▸${C.reset} 收集 ${tool}`);
    const result = await agent.runTool(tool, toolArgs);
    sections.push(result.ok ? result.text : `## ${tool}\n\n获取失败：${result.error}`);
  }

  const advice = buildReportAdvice(agent.index);
  const now = new Date();
  const dateLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const timeLabel = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

  const markdown = [
    '# CodeScope 代码库分析报告',
    '',
    `> 生成时间：${now.toLocaleString('zh-CN')} · 根目录：${root}`,
    '',
    sections.join('\n\n'),
    '',
    '## 改进建议',
    '',
    ...advice.map((tip) => `- ${tip}`),
    '',
  ].join('\n');

  const outFile = flags.out
    ? resolve(flags.out)
    : join(__dirname, 'reports', `report-${dateLabel}-${timeLabel}.md`);
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, markdown, 'utf8');

  console.log(`\n${C.green}✓ 报告已生成：${outFile}${C.reset}`);
  return outFile;
}

// ---------- refactor 子命令 ----------

async function refactorCommand(argv) {
  const { flags } = parseArgs(argv);
  const root = resolve(flags.root || process.cwd());
  const agent = new Agent({ root });
  agent.ensureIndex();

  const minLines = flags['min-lines'] ? Number(flags['min-lines']) : 4;
  console.log(`${C.bold}CodeScope 自动重构${C.reset}  ${C.dim}${root}${C.reset}`);
  console.log(`${C.cyan}▸${C.reset} 扫描重复代码（至少 ${minLines} 行）`);

  const groups = findDuplicates(agent.index, { minLines });
  console.log(`  发现 ${groups.length} 组重复代码块`);

  if (groups.length === 0) {
    console.log('没有发现可提取的重复代码块。');
    return;
  }

  const group = flags.file ? groups.find((g) => g.file === flags.file) : groups[0];
  if (!group) {
    console.error(`没有在 ${flags.file} 中找到重复代码块。`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n${C.cyan}▸${C.reset} 生成重构方案（${group.file}）`);
  const planned = planExtraction(agent.index, group, { name: flags.name });

  if (!planned.ok) {
    console.error(`无法自动重构：${planned.error}`);
    process.exitCode = 1;
    return;
  }

  console.log(formatPlanPreview(planned.plan));

  if (flags.apply === true) {
    applyExtraction(agent.index, planned.plan);
    const { meta } = buildIndex(root);
    console.log(`\n${C.green}✓ 已应用重构${C.reset} → ${planned.plan.file}`);
    console.log(`${C.dim}索引已更新（解析 ${meta.parsed} 个文件，复用 ${meta.reused} 个）${C.reset}`);
  } else {
    console.log(`\n${C.dim}当前为预览模式，未修改文件。确认无误后加 --apply 应用重构。${C.reset}`);
  }
}

// ---------- export 子命令 ----------

function exportCommand(argv) {
  const { flags } = parseArgs(argv);
  const root = resolve(flags.root || process.cwd());
  const agent = new Agent({ root });
  agent.ensureIndex();

  const data = buildDashboardData(agent.index);
  const outFile = flags.out
    ? resolve(flags.out)
    : join(__dirname, 'reports', 'dashboard-data.json');
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(data, null, 2) + '\n', 'utf8');

  console.log(`${C.green}✓ 已导出 Dashboard 数据：${outFile}${C.reset}`);
  console.log(
    `  ${C.dim}${data.symbols.length} 个符号 · ${data.duplicates.length} 组重复块 · ${data.todos.length} 条 TODO${C.reset}`
  );
  console.log(`\n下一步：打开 codescope-app/index.html，点击“导入 data.json”或把文件拖进页面。`);
  return outFile;
}

// ---------- explore 子命令 ----------

function printExploreHelp() {
  console.log(`${C.bold}交互命令${C.reset}
  <自然语言问题>   交给 Agent 分析，例如：谁调用了 calculate_restock
  /overview       项目概览
  /symbols        列出全部符号
  /hotspots       复杂度热点
  /todos          TODO 清单
  /index          强制重建索引
  /help           显示本帮助
  /quit           退出`);
}

async function exploreCommand(argv) {
  const { flags } = parseArgs(argv);
  const root = resolve(flags.root || process.cwd());
  const agent = new Agent({ root, llm: flags.llm === true });
  agent.ensureIndex();

  console.log(`${C.bold}CodeScope 交互模式${C.reset}  ${C.dim}${root}${C.reset}`);
  console.log(`${C.dim}输入 /help 查看命令，/quit 退出${C.reset}`);

  const rl = createInterface({ input, output });
  try {
    while (true) {
      let line;
      try {
        line = (await rl.question(`${C.cyan}codescope>${C.reset} `)).trim();
      } catch {
        break;
      }
      if (!line) continue;
      if (line === '/quit' || line === '/exit') break;
      if (line === '/help') {
        printExploreHelp();
        continue;
      }
      if (line === '/index') {
        indexCommand(['--root', root, '--force']);
        continue;
      }
      if (line === '/overview') {
        const r = await agent.runTool('overview', {});
        console.log(r.ok ? r.text : r.error);
        continue;
      }
      if (line === '/symbols') {
        const r = await agent.runTool('search_symbols', { query: '*' });
        console.log(r.ok ? r.text : r.error);
        continue;
      }
      if (line === '/hotspots') {
        const r = await agent.runTool('hotspots', {});
        console.log(r.ok ? r.text : r.error);
        continue;
      }
      if (line === '/todos') {
        const r = await agent.runTool('todos', {});
        console.log(r.ok ? r.text : r.error);
        continue;
      }
      if (line.startsWith('/')) {
        console.log(`未知命令 ${line}，输入 /help 查看可用命令。`);
        continue;
      }
      await agent.ask(line);
    }
  } finally {
    rl.close();
  }
}

// ---------- 入口 ----------

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return;
  }

  if (command === 'index') {
    indexCommand(rest);
    return;
  }

  if (command === 'ask') {
    const { flags, positional } = parseArgs(rest);
    const question = positional.join(' ').trim();
    if (!question) {
      console.error('请提供问题，例如：node codescope/agent.mjs ask "谁调用了 calculate_restock"');
      process.exitCode = 1;
      return;
    }
    const agent = new Agent({ root: resolve(flags.root || process.cwd()), llm: flags.llm === true });
    await agent.ask(question);
    return;
  }

  if (command === 'report') {
    await reportCommand(rest);
    return;
  }

  if (command === 'explore') {
    await exploreCommand(rest);
    return;
  }

  if (command === 'refactor') {
    await refactorCommand(rest);
    return;
  }

  if (command === 'export') {
    exportCommand(rest);
    return;
  }

  console.error(`未知命令：${command}`);
  console.error('使用 --help 查看帮助。');
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
