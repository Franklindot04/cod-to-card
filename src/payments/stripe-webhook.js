const logger = require('../logger');
const payments = require('./index');

async function lockBySession(db, sessionId) {
  const { rows } = await db.query(
    `select p.*, o.amount_minor, o.currency
       from payments p join orders o on o.id = p.order_id
      where p.provider_session_id = $1
      for update of p`,
    [sessionId],
  );
  return rows[0];
}

async function apply(db, event, requestId) {
  const object = event.data.object;

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      if (object.payment_status !== 'paid') return 'not_paid_yet';
      const payment = await lockBySession(db, object.id);
      if (!payment) return 'unknown_session';
      if (payment.status !== 'pending') return `already_${payment.status}`;

      const expected = Number(payment.amount_minor);
      if (object.amount_total !== expected || object.currency !== payment.currency.toLowerCase()) {
        // never mark it paid, leave it pending for someone to look at
        logger.error('card payment differs from the order total', {
          request_id: requestId,
          order_id: Number(payment.order_id),
          expected_minor: expected,
          received_minor: object.amount_total,
          received_currency: object.currency,
        });
        return 'amount_mismatch';
      }

      await db.query('update payments set provider_payment_id = $2 where order_id = $1', [
        payment.order_id,
        object.payment_intent,
      ]);
      await payments.confirm(db, payment.order_id);
      return 'paid';
    }

    case 'checkout.session.expired': {
      const payment = await lockBySession(db, object.id);
      if (!payment) return 'unknown_session';
      if (payment.status !== 'pending') return `already_${payment.status}`;
      await payments.fail(db, payment.order_id);
      return 'failed';
    }

    case 'charge.refunded': {
      if (!object.refunded) return 'partial_refund_ignored';
      const { rows } = await db.query('select * from payments where provider_payment_id = $1 for update', [
        object.payment_intent,
      ]);
      const payment = rows[0];
      if (!payment) return 'unknown_payment';
      if (payment.status !== 'paid') return `already_${payment.status}`;
      await payments.refund(db, payment.order_id);
      return 'refunded';
    }

    default:
      return 'ignored';
  }
}

// the event id is stored in the same transaction as the change, so an event is
// applied exactly once. a failure rolls both back and stripe delivers it again
async function handleEvent(pool, event, requestId) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const fresh = await client.query(
      'insert into processed_events (event_id, type) values ($1, $2) on conflict do nothing returning event_id',
      [event.id, event.type],
    );
    if (!fresh.rows.length) {
      await client.query('rollback');
      return 'duplicate';
    }
    const outcome = await apply(client, event, requestId);
    await client.query('commit');
    return outcome;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function stripeWebhook({ pool, stripe, webhookSecret }) {
  return async (req, res) => {
    if (!stripe || !webhookSecret) return res.status(503).json({ error: 'card_payments_unavailable' });

    let event;
    try {
      // checked against the exact bytes stripe sent
      event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature') || '', webhookSecret);
    } catch {
      logger.warn('stripe webhook signature check failed', { request_id: req.id });
      return res.status(400).json({ error: 'invalid_signature' });
    }

    const outcome = await handleEvent(pool, event, req.id);
    logger.info('stripe event handled', { request_id: req.id, event_id: event.id, type: event.type, outcome });
    res.json({ received: true, outcome });
  };
}

module.exports = { stripeWebhook };
