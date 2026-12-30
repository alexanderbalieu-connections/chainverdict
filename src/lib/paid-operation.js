// x402scan OpenAPI discovery uses decimal USD prices, unlike runtime USDC atomic units.
// No separate API key is required. The signed payment is supplied on retry only.
export function paidOperation(route, price) {
  return {
    operationId: route.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_$/, ''),
    security: [],
    'x-payment-info': {
      price: { mode: 'fixed', currency: 'USD', amount: price.replace('$', '') },
      protocols: [{ x402: {} }],
    },
  };
}
