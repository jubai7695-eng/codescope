# CodeScope

本地运行的代码库分析工具链：**Agent CLI + AI Skill + Web 看板**，支持自动识别重复代码并提取为函数。零第三方依赖，只需要 Node 18+。

## 能做什么

- 自然语言提问代码库：谁定义了 X、谁调用了 X、修改 X 会影响谁、模块依赖图、复杂度热点、TODO、重复代码
- 生成 Markdown 分析报告
- 自动重构：识别重复代码块并提取为函数（默认预览，`--apply` 写入）
- Web 看板：符号搜索、复杂度图表、重复代码、SVG 依赖图、TODO

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `codescope/` | **Agent**：CLI 智能体（`agent.mjs`）+ 分析内核 `src/` + 19 条单元测试 + 演示仓库 `sample-project/` |
| `.trae/skills/code-explorer/SKILL.md` | **Skill**：让 Trae 里的 AI 自动调用 CodeScope 的说明书 |
| `codescope-app/` | **Web 看板**：单文件 `index.html`（双击即用，已内嵌示例数据）+ `data.json` |

完整说明见 [codescope/README.md](codescope/README.md)。

## 快速开始

在仓库根目录运行（Node 18+）：

```bash
# 1. 建索引（增量）
node codescope/agent.mjs index --root codescope/sample-project

# 2. 提问
node codescope/agent.mjs ask "谁调用了 calculate_restock" --root codescope/sample-project
node codescope/agent.mjs ask "修改 process_order 会影响什么" --root codescope/sample-project
node codescope/agent.mjs ask "模块依赖图" --root codescope/sample-project
node codescope/agent.mjs ask "复杂度热点" --root codescope/sample-project
node codescope/agent.mjs ask "有重复代码吗" --root codescope/sample-project

# 3. 交互模式 / 报告 / 自动重构 / 导出看板数据
node codescope/agent.mjs explore  --root codescope/sample-project
node codescope/agent.mjs report   --root codescope/sample-project
node codescope/agent.mjs refactor --root codescope/sample-project          # 预览
node codescope/agent.mjs refactor --root codescope/sample-project --apply  # 写入
node codescope/agent.mjs export   --root codescope/sample-project --out codescope-app/data.json

# 4. 测试
cd codescope
node --test
```

打开看板：双击 `codescope-app/index.html`，或点击右上角「导入 data.json」/ 把文件拖进页面，查看自己的项目。

分析自己的仓库：把 `--root` 换成仓库路径，例如 `node codescope/agent.mjs ask "项目概览" --root /path/to/your-repo`。

## LLM 模式（可选）

默认离线可用（内置意图规划器）。加 `--llm` 并设置 `CODESCOPE_API_KEY`（或 `OPENAI_API_KEY`）、`CODESCOPE_BASE_URL`、`CODESCOPE_MODEL` 后由大模型自主选择工具。

## 支持的提问

概览 · 模块依赖图 · 复杂度热点 · TODO · 重复代码 · 引用/调用者 · 影响分析 · 调用链 · 符号详情 · 符号搜索 · 被调用排行。详见 [codescope/README.md](codescope/README.md)。

## 限制

- 调用关系基于标识符近似匹配，字符串拼接、反射等动态调用可能漏报
- 自动重构仅处理同一文件内无返回值的重复语句块；跨文件重复只报告不自动提取
