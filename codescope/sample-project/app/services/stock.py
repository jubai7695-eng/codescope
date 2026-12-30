"""库存业务逻辑。"""
from app.core.config import LOW_STOCK_THRESHOLD
from app.utils.helpers import format_price, send_alert


def verify_quantity(quantity):
    """校验数量是否合法，返回 (是否合法, 错误提示)。"""
    if not isinstance(quantity, int):
        return False, "数量必须是整数"
    if quantity < 0:
        return False, "数量不能为负数"
    return True, ""


def calculate_restock(item):
    """计算某个商品的补货数量。"""
    if item.quantity >= LOW_STOCK_THRESHOLD:
        return 0
    need = LOW_STOCK_THRESHOLD * 2 - item.quantity
    if need > 100:
        # HACK: 大额补货暂不区分供应商
        need = 100
    return need


def apply_discount(price_cents, rate):
    """按折扣率计算折后价格（分）。"""
    if rate < 0 or rate > 1:
        raise ValueError("折扣率必须在 0 到 1 之间")
    if rate == 1:
        return price_cents
    return int(price_cents * rate)


def reserve_stock(item, quantity):
    """预占库存：先校验数量，再扣减。"""
    ok, message = verify_quantity(quantity)
    if not ok:
        return False, message
    if item.quantity < quantity:
        return False, "库存不足"
    item.quantity -= quantity
    return True, ""


def process_order(service, order_lines):
    """处理订单：校验、扣库存、算价并给出补货建议。"""
    total_cents = 0
    restock_hints = []
    for sku, quantity, discount in order_lines:
        item = service.find(sku)
        if item is None:
            continue
        ok, message = reserve_stock(item, quantity)
        if not ok:
            send_alert(f"订单失败: {sku} {message}")
            continue
        if discount > 0 and discount < 1:
            price = apply_discount(item.price_cents, discount)
        else:
            price = item.price_cents
        total_cents += price * quantity
        if item.quantity <= LOW_STOCK_THRESHOLD:
            hint = calculate_restock(item)
            if hint > 0:
                restock_hints.append((sku, hint))
    print("订单总额:", format_price(total_cents))
    return {"total": format_price(total_cents), "restock": restock_hints}
