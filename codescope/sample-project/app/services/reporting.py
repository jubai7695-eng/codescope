"""报表导出（包含重复代码块，用于演示自动重构）。"""
from app.core.config import LOW_STOCK_THRESHOLD
from app.utils.helpers import format_price


def build_low_stock_rows(items):
    """低库存商品的 CSV 行。"""
    rows = []
    for item in items:
        if item.quantity <= LOW_STOCK_THRESHOLD:
            label = item.name or item.sku
            price = format_price(item.price_cents)
            row = f"{item.sku},{label},{item.quantity},{price}"
            rows.append(row)
    return "low_stock", rows


def build_full_rows(items):
    """全部有货商品的 CSV 行。"""
    rows = []
    for item in items:
        if item.quantity > 0:
            label = item.name or item.sku
            price = format_price(item.price_cents)
            row = f"{item.sku},{label},{item.quantity},{price}"
            rows.append(row)
    return "full", rows


def build_missing_rows(items):
    """缺货商品的 CSV 行。"""
    rows = []
    for item in items:
        if item.quantity == 0:
            label = item.name or item.sku
            price = format_price(item.price_cents)
            row = f"{item.sku},{label},{item.quantity},{price}"
            rows.append(row)
    return "missing", rows
