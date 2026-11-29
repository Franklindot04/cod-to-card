const Stripe = require('stripe');
const logger = require('../logger');

// card payments stay off without a key, and a live key is refused unless it is
// explicitly allowed, so a test setup can never take real money by mistake
function createStripe(secretKey) {
  if (!secretKey) {
    logger.warn('STRIPE_SECRET_KEY is not set, card payments are switched off');
    return null;
  }
  const isTestKey = secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_');
  if (!isTestKey && process.env.ALLOW_LIVE_PAYMENTS !== 'true') {
    throw new Error('refusing to start with a live Stripe key, set ALLOW_LIVE_PAYMENTS=true to allow it');
  }
  return new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 10000 });
}

// stripe hosts the card form, so card details never reach this service.
// only item names, quantities and prices are sent, no customer details
async function startCheckout(stripe, { orderId, items, publicUrl }) {
  return stripe.checkout.sessions.create(
    {
      mode: 'payment',
      // cards only, which still covers apple pay, google pay and link
      allowed_payment_method_types: ['card'],
      client_reference_id: String(orderId),
      metadata: { order_id: String(orderId) },
      payment_intent_data: { metadata: { order_id: String(orderId) } },
      line_items: items.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency: 'eur',
          unit_amount: item.unit_price_minor,
          product_data: { name: item.name },
        },
      })),
      success_url: `${publicUrl}/?order=${orderId}&paid=1`,
      cancel_url: `${publicUrl}/?order=${orderId}&cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    },
    // the same order never gets two checkout sessions, even when a request is retried
    { idempotencyKey: `checkout-order-${orderId}` },
  );
}

module.exports = { createStripe, startCheckout };
