---
name: code-explorer
description: Explore a codebase with CodeScope. Index a repo, search symbols, trace callers, analyze impact and generate reports. Use when asked about project structure, symbol definitions or references, or change impact. Do not use for code edits.
---

# Code Explorer

用 CodeScope 分析代码仓库并回答问题：项目结构、符号定义、引用与调用关系、修改影响面、复杂度热点、依赖图。

## When to use

- 用户想了解一个仓库的结构、语言分布、复杂度热点
- 用户问某个函数 / 类在哪里定义、被谁引用或调用
- 用户想评估修改某个符号会波及哪些函数
- 用户需要一份代码库分析报告

## Workflow

1. 确定仓库根目录（默认当前目录，可用 `--root <dir>` 指定）。
2. 建立或刷新索引：`node codescope/agent.mjs index --root <dir>`
3. 用 `ask` 让 agent 规划并调用工具：
   - `node codescope/agent.mjs ask "<问题>" --root <dir>`
4. 需要整体报告时：`node codescope/agent.mjs report --root <dir>`
5. 根据 agent 输出的工具结果，用简洁中文向用户转述，并附上关键文件与行号。

## Command cheatsheet

| 目的 | 命令 |
| --- | --- |
| 建索引（增量） | `node codescope/agent.mjs index --root .` |
| 强制重建 | `node codescope/agent.mjs index --root . --force` |
| 单次提问 | `node codescope/agent.mjs ask "谁调用了 calculate_restock" --root .` |
| 生成报告 | `node codescope/agent.mjs report --root .` |
| 交互探索 | `node codescope/agent.mjs explore --root .` |
| 重复代码预览 | `node codescope/agent.mjs refactor --root .` |
| 应用自动重构 | `node codescope/agent.mjs refactor --root . --apply` |

## 提问示例

- `项目概览` / `模块依赖图` / `复杂度热点` / `有哪些 TODO`
- `calculate_restock 在哪定义`
- `谁调用了 calculate_restock`
- `修改 process_order 会影响什么`
- `process_order 的调用链`

## Notes

- 索引保存在 `<root>/.codescope/index.json`，按 mtime + size 增量更新。
- 引用与调用分析基于标识符的近似匹配，字符串拼接、反射等动态调用可能漏报，回答时要说明。
- 配置了 `CODESCOPE_API_KEY` 或 `OPENAI_API_KEY` 时，可在 `ask` / `explore` 后加 `--llm`，由大模型自主选择工具。
- `refactor` 默认只预览不改文件，确认方案后加 `--apply` 才写入；包含 `return`/`break`/`this` 或局部变量在块外仍被使用的重复块会被安全拒绝。
- 除 `refactor --apply` 外，本 skill 只做只读分析，不修改任何源码。
