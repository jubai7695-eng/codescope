# CodeScope

本地运行的代码库分析工具链：**分析代码、回答结构问题、生成报告、可视化看板、自动重构**。不依赖任何第三方包，只需要 Node 18+。

## 这个项目是干嘛的

拿到一个陌生 / 老项目时，不用满仓库翻文件：

- 问「`calculate_restock` 在哪定义、被谁调用？」
- 问「修改 `process_order` 会影响哪些函数？」
- 问「项目结构怎么样 / 模块依赖图 / 复杂度热点 / 有哪些 TODO / 有没有重复代码」
- 一键生成 Markdown 分析报告
- 识别重复代码，**自动提取为函数**（默认只预览，`--apply` 才改文件）
- 打开 Web 看板直观查看全部结果

支持语言：JavaScript / TypeScript / Python（其它语言只做文件统计）。代码全部为纯 Node 内置模块，零依赖、跨平台。

## 项目组成

| 目录 | 说明 |
| --- | --- |
| `codescope/`（本目录） | **Agent**：CLI 智能体 `agent.mjs` + 分析内核 `src/` + 单元测试 `tests/` |
| `codescope/sample-project/` | 演示仓库（Python + JS 混合小库存系统，内置重复代码 / 复杂度热点 / TODO，用来体验全部功能） |
| `codescope-app/index.html` | **Dashboard 看板**：单文件 Web App，双击即可打开；已内嵌示例数据 |
| `codescope-app/data.json` | 看板的数据文件（由 `agent.mjs export` 生成） |
| `.trae/skills/code-explorer/SKILL.md` | **AI Skill**：告诉 Trae 里的 AI 何时、怎么调用 CodeScope（保持 `codescope/` 在工作区根目录即可） |

## 快速开始

在本目录（`codescope/`）下运行：

```bash
# 1. 建索引（增量，第二次起很快）
node agent.mjs index --root sample-project

# 2. 自然语言提问（离线可用，无需 API Key）
node agent.mjs ask "项目概览" --root sample-project
node agent.mjs ask "谁调用了 calculate_restock" --root sample-project
node agent.mjs ask "修改 process_order 会影响什么" --root sample-project
node agent.mjs ask "模块依赖图" --root sample-project
node agent.mjs ask "复杂度热点" --root sample-project
node agent.mjs ask "有重复代码吗" --root sample-project

# 3. 交互模式
node agent.mjs explore --root sample-project

# 4. 生成 Markdown 报告
node agent.mjs report --root sample-project

# 5. 重复代码自动重构（先预览，确认后加 --apply）
node agent.mjs refactor --root sample-project
node agent.mjs refactor --root sample-project --apply

# 6. 导出数据给 Web 看板
node agent.mjs export --root sample-project --out ../codescope-app/data.json

# 7. 跑单元测试
node --test
```

Web 看板：直接双击打开 `../codescope-app/index.html`，或点击页面右上角「导入 data.json」/ 把 data.json 拖进页面，查看自己的项目。

## 分析你自己的项目

把 `--root` 换成你的仓库路径即可：

```bash
node codescope/agent.mjs index --root /path/to/your-repo
node codescope/agent.mjs ask "谁调用了 某函数" --root /path/to/your-repo
node codescope/agent.mjs report --root /path/to/your-repo
node codescope/agent.mjs export --root /path/to/your-repo --out data.json
```

索引保存在 `<root>/.codescope/index.json`，按文件 mtime + size 增量更新；仓库被移动或复制到新路径时会自动重建索引。

## 命令速查

| 命令 | 用途 | 常用选项 |
| --- | --- | --- |
| `index` | 建立 / 更新索引 | `--root <dir>`、`--force` |
| `ask "<问题>"` | 单次提问：意图规划 → 调用工具 → 输出结果 | `--root <dir>`、`--llm` |
| `report` | 生成完整 Markdown 分析报告 | `--root <dir>`、`--out <file>` |
| `explore` | 交互式 REPL（`/help` 看命令） | `--root <dir>`、`--llm` |
| `refactor` | 重复代码检测 + 自动提取函数 | `--root <dir>`、`--min-lines N`、`--name <fn>`、`--file <path>`、`--apply` |
| `export` | 导出 Dashboard 数据 JSON | `--root <dir>`、`--out <file>` |

`--root` 不传时默认为当前工作目录。`node agent.mjs --help` 查看完整帮助。

### `ask` 支持的问题类型

- 概览：`项目概览` / `项目结构`
- 模块依赖：`模块依赖图`
- 复杂度热点：`复杂度热点`（同时列出 TODO）
- TODO：`有哪些 TODO`
- 重复代码：`有重复代码吗`
- 引用 / 调用者：`谁调用了 xxx` / `xxx 被谁引用`
- 影响分析：`修改 xxx 会影响什么`
- 正向调用链：`xxx 的调用链`
- 符号详情：`xxx 在哪定义`
- 符号搜索：`有哪些函数`
- 被调用排行：`被调用最多的函数`

符号名可用反引号包起来（如 `` `process_order` ``）以避免歧义。

## 自动重构（refactor）

1. `findDuplicates` 在单个文件内找连续 ≥4 行完全相同的代码块（忽略缩进、空白、注释、空行）；
2. 近似数据流分析推导参数：块内使用的自由变量作为参数（文件顶层已有的 import / 常量 / 函数名不用传参）；
3. 生成辅助函数（Python `def` / JS `function`），并把每处重复块替换为函数调用，新函数追加到文件末尾。

安全校验（不满足则拒绝自动重构并提示手动处理）：

- 重复块内包含 `return` / `yield` / `raise` / `throw` / `break` / `continue`；
- JS 块依赖 `this`；
- 块内定义的局部变量在块外仍被使用（提取后会丢变量）。

默认**只预览不改文件**，加 `--apply` 才写入。目前只处理**同一文件内**的重复块（跨文件重复只报告不自动提取）。

## 可视化看板（codescope-app）

- 概览：KPI 卡片（文件数 / 行数 / 符号数 / 平均圈复杂度）、语言分布、被调用最多的函数、大文件 Top
- 符号：搜索 + 类型筛选 + 点击查看定义位置、参数、复杂度、代码片段
- 复杂度热点：圈复杂度条形图 + 大文件表
- 重复代码：重复块 + 出现位置
- 依赖图：按目录聚合的模块依赖 SVG 图（自研力导向布局，悬停高亮关联边）+ 外部依赖
- TODO：按 tag 配色的清单

## LLM 模式（可选）

不加 `--llm` 时用内置离线意图规划器，完全离线可用。加上 `--llm` 并配置环境变量后，由大模型自主选择工具组成 Agent 循环：

```bash
# 环境变量（OpenAI 兼容接口）
export CODESCOPE_API_KEY=sk-...        # 或 OPENAI_API_KEY
export CODESCOPE_BASE_URL=https://api.openai.com/v1   # 可改为兼容接口地址
export CODESCOPE_MODEL=gpt-4o-mini
node agent.mjs ask "帮我看看这个项目哪里有问题" --root sample-project --llm
```

## 目录结构

```
codescope/
├── agent.mjs            # CLI 入口：index / ask / report / explore / refactor / export
├── package.json
├── src/
│   ├── parser.mjs       # 去噪扫描、符号提取（函数/方法/类）、圈复杂度、import、TODO
│   ├── indexer.mjs      # 目录遍历、增量索引、.codescope/index.json、导入路径解析
│   ├── queries.mjs      # 符号搜索、引用、调用图、影响分析、依赖图、热点、重复检测、看板数据
│   ├── tools.mjs        # 10+ 个工具的统一封装 + 中文格式化输出
│   ├── planner.mjs      # 离线意图规划器（问题 → 工具调用计划）
│   └── refactor.mjs     # 重复块提取方案生成、安全校验、写回文件
├── sample-project/      # 演示仓库
└── tests/               # node --test 单元测试（19 条）
```

## 工作原理（简述）

1. `parser` 逐行扫描源码，剥离注释与字符串内容（保留行结构），提取函数/方法/类的行范围、圈复杂度（分支判断计数）、import 和 TODO；
2. `indexer` 缓存解析结果，按 mtime + size 增量复用；
3. `queries` 在索引上做分析：引用搜索（排除定义行）、近似调用图（函数体内出现的已知函数名）、影响面（沿调用者逐层 BFS）、模块依赖图（import 路径解析成文件后按目录聚合）；
4. `agent` 把问题映射成工具调用计划并依次执行，输出「计划 → 步骤 → 观察」；`--llm` 时改由大模型输出 JSON 选择工具。

## 已知限制

- 调用关系基于**标识符近似匹配**，字符串拼接、反射、动态调用可能漏报；
- Python 多行参数定义的函数不会被识别为符号；JS 解构变量声明不做参数推导；
- 重复代码检测目前只在单个文件内进行；
- 仅自动重构无返回值的语句块，复杂控制流请手动处理。

## 测试

```bash
cd codescope
node --test
```

包含解析器、查询分析、意图规划、自动重构共 19 条用例。
