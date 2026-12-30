# Inventory Lite（示例项目）

CodeScope 的演示仓库：一个小型库存 / 订单服务，用来展示跨文件的符号、引用和依赖关系。

## 结构

- `app/main.py` — 模拟 HTTP 路由的入口函数
- `app/models.py` — 数据模型（Item）与内存库存服务（StockService）
- `app/services/stock.py` — 库存业务逻辑（补货、折扣、预占、下单）
- `app/services/reporting.py` — 报表导出（含重复代码块，用于演示自动重构）
- `app/utils/helpers.py` — 价格格式化、CSV 解析、告警、重试装饰器
- `app/core/config.py` — 配置常量
- `tests/test_stock.py` — 单元测试
- `web/format.js` — 前端展示用的小工具（演示多语言混合项目）
