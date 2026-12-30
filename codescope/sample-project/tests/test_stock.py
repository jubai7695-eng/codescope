"""库存服务单元测试（示例）。"""
from app.models import Item, StockService
from app.services.stock import apply_discount, calculate_restock, process_order, reserve_stock


def make_item(quantity=1, price_cents=1000):
    return Item(sku="A1", name="铅笔", price_cents=price_cents, quantity=quantity)


def test_calculate_restock():
    item = make_item(quantity=2)
    assert calculate_restock(item) > 0


def test_reserve_stock_ok():
    item = make_item(quantity=5)
    ok, _ = reserve_stock(item, 3)
    assert ok is True
    assert item.quantity == 2


def test_process_order():
    service = StockService()
    service.save(make_item(quantity=10))
    # TODO: 增加折扣分支的用例
    result = process_order(service, [("A1", 2, 1)])
    assert "total" in result


def test_apply_discount_rejects_bad_rate():
    try:
        apply_discount(1000, 2)
        assert False
    except ValueError:
        assert True
