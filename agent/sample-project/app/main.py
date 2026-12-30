"""HTTP 入口（示例用普通函数模拟路由）。"""
from app.core.config import LOW_STOCK_THRESHOLD
from app.models import Item, StockService
from app.services.stock import calculate_restock, process_order
from app.utils.helpers import format_price, parse_csv_line, send_alert

service = StockService()


def create_item(sku, name, price_cents, quantity):
    """创建商品并写入库存服务。"""
    item = Item(sku=sku, name=name, price_cents=price_cents, quantity=quantity)
    return service.save(item)


def list_items():
    """返回全部商品及补货提示。"""
    rows = []
    for item in service.list_all():
        hint = calculate_restock(item)
        rows.append({
            "sku": item.sku,
            "name": item.name,
            "price": format_price(item.price_cents),
            "quantity": item.quantity,
            "restock": hint,
        })
    return rows


def create_order(order_lines):
    """处理一张订单。"""
    result = process_order(service, order_lines)
    return result


def import_items(csv_text):
    """从 CSV 文本批量导入商品。"""
    created = 0
    for line in csv_text.splitlines():
        parts = parse_csv_line(line)
        if len(parts) < 4:
            continue
        try:
            create_item(parts[0], parts[1], int(parts[2]), int(parts[3]))
            created += 1
        except ValueError:
            send_alert(f"跳过非法行: {line}")
    return created


def build_report():
    """生成库存报告摘要。"""
    items = service.list_all()
    low = [item for item in items if item.quantity <= LOW_STOCK_THRESHOLD]
    total_value = sum(item.price_cents * item.quantity for item in items)
    return {
        "items": len(items),
        "low_stock": [item.sku for item in low],
        "value": format_price(total_value),
    }
