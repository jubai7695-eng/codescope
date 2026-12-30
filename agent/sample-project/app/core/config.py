"""全局配置常量。"""

MAX_RETRY = 3
LOW_STOCK_THRESHOLD = 5
DEFAULT_CURRENCY = "CNY"


def is_low_stock(quantity):
    """库存是否低于预警阈值。"""
    return quantity <= LOW_STOCK_THRESHOLD
