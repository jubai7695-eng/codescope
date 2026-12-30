// 前端展示用的小工具（用于演示多语言混合项目）

export function formatCurrency(cents, currency = 'CNY') {
  if (cents < 0) return '0.00 ' + currency;
  return (cents / 100).toFixed(2) + ' ' + currency;
}

export function renderOrderRow(item, quantity) {
  const subtotal = item.price_cents * quantity;
  if (quantity <= 0) {
    // TODO: 负数量提示需要统一文案
    return '<tr><td colspan="3">无效数量</td></tr>';
  }
  return `<tr><td>${item.name}</td><td>${quantity}</td><td>${formatCurrency(subtotal)}</td></tr>`;
}

export function summarizeOrders(orders) {
  let total = 0;
  for (const order of orders) {
    if (!order || !order.quantity) continue;
    total += order.price_cents * order.quantity;
  }
  return formatCurrency(total);
}
