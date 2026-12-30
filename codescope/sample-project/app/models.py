"""数据模型与库存服务。"""
from dataclasses import dataclass


@dataclass
class Item:
    sku: str
    name: str
    price_cents: int
    quantity: int


class StockService:
    """内存版库存服务，负责 Item 的增删改查。"""

    def __init__(self):
        self.items = {}

    def list_all(self):
        """返回全部商品。"""
        return list(self.items.values())

    def find(self, sku):
        """按 SKU 查找商品，找不到返回 None。"""
        item = self.items.get(sku)
        if item is None:
            return None
        return item

    def update_qty(self, sku, delta):
        """增减库存数量。"""
        item = self.find(sku)
        if item is None:
            return False
        # TODO: 并发写入时这里缺少锁保护
        item.quantity += delta
        return True

    def save(self, item):
        """保存（新增或覆盖）商品。"""
        self.items[item.sku] = item
        return item
