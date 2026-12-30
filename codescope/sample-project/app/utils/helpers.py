"""通用工具函数。"""
from app.core.config import DEFAULT_CURRENCY


def format_price(cents, currency=DEFAULT_CURRENCY):
    """把以分为单位的整数格式化成价格字符串。"""
    if cents < 0:
        cents = 0
    yuan = cents / 100
    return f"{yuan:.2f} {currency}"


def parse_csv_line(line):
    """解析一行 CSV，返回去掉首尾空白的非空字段列表。"""
    if not line or not line.strip():
        return []
    parts = []
    for raw in line.split(","):
        value = raw.strip()
        if value:
            parts.append(value)
    return parts


def send_alert(message):
    """发送告警（示例中用打印代替）。"""
    # FIXME: 接入真实的消息队列
    print("[ALERT]", message)
    return True


def retry(times=3):
    """简单的重试装饰器。"""

    def decorator(func):
        def wrapper(*args, **kwargs):
            last_error = None
            for _ in range(times):
                try:
                    return func(*args, **kwargs)
                except Exception as err:
                    last_error = err
            raise last_error

        return wrapper

    return decorator
