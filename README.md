# CodeScope

本地运行的代码库分析工具链：**Agent CLI + AI Skill + Web 看板**，支持自动识别重复代码并提取为函数。零第三方依赖，只需要 Node 18+。

## 仓库结构（哪个是哪个）

| 目录 / 文件 | 角色 | 说明 |
| --- | --- | --- |
| `agent/` | **Agent** | CLI 智能体：`agent.mjs` + 分析内核 `src/` + 19 条单元测试 + 演示仓库 `sample-project/` |
| `skill/code-explorer/SKILL.md` | **Skill** | 给 Trae 的 AI 用的技能说明书（复制到 `.trae/skills/code-explorer/` 即启用） |
| `app/` | **App** | Web 看板：单文件 `index.html`（双击即用，已内嵌示例数据）+ `data.json` |

完整说明见 [agent/README.md](agent/README.md)。

## 快速开始

在仓库根目录运行（Node 18+）：

```bash
# 1. 建索引（增量）
node agent/agent.mjs index --root agent/sample-project

# 2. 提问
node agent/agent.mjs ask "谁调用了 calculate_restock" --root agent/sample-project
node agent/agent.mjs ask "修改 process_order 会影响什么" --root agent/sample-project
node agent/agent.mjs ask "模块依赖图" --root agent/sample-project
node agent/agent.mjs ask "复杂度热点" --root agent/sample-project
node agent/agent.mjs ask "有重复代码吗" --root agent/sample-project

# 3. 交互模式 / 报告 / 自动重构 / 导出看板数据
node agent/agent.mjs explore  --root agent/sample-project
node agent/agent.mjs report   --root agent/sample-project
node agent/agent.mjs refactor --root agent/sample-project          # 预览
node agent/agent.mjs refactor --root agent/sample-project --apply  # 写入
node agent/agent.mjs export   --root agent/sample-project --out app/data.json

# 4. 测试
cd agent
node --test
```

打开看板：双击 `app/index.html`，或点击右上角「导入 data.json」/ 把文件拖进页面，查看自己的项目。

分析自己的仓库：把 `--root` 换成仓库路径，例如 `node agent/agent.mjs ask "项目概览" --root /path/to/your-repo`。

## LLM 模式（可选）

默认离线可用（内置意图规划器）。加 `--llm` 并设置 `CODESCOPE_API_KEY`（或 `OPENAI_API_KEY`）、`CODESCOPE_BASE_URL`、`CODESCOPE_MODEL` 后由大模型自主选择工具。

## 支持的提问

概览 · 模块依赖图 · 复杂度热点 · TODO · 重复代码 · 引用/调用者 · 影响分析 · 调用链 · 符号详情 · 符号搜索 · 被调用排行。详见 [agent/README.md](agent/README.md)。

## 限制

- 调用关系基于标识符近似匹配，字符串拼接、反射等动态调用可能漏报
- 自动重构仅处理同一文件内无返回值的重复语句块；跨文件重复只报告不自动提取
