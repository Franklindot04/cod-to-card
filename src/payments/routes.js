const express = require('express');
const logger = require('../logger');
const payments = require('./index');
const { toApi, loadOrder } = require('../order-view');

const ID = /^[1-9][0-9]{0,17}$/;
const REFERENCE = /^CTC-[A-Z0-9]{8}$/;

async function inTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query(result.ok ? 'commit' : 'rollback');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function paymentsRouter(pool, { requireAdmin, stripe }) {
  const router = express.Router();
  router.use(requireAdmin);

  // the shop matches an incoming bank transfer by its reference and amount
  router.post('/bank-transfer/confirm', async (req, res) => {
    const { reference, amount_minor } = req.body || {};
    const errors = [];
    if (typeof reference !== 'string' || !REFERENCE.test(reference)) errors.push('reference must look like CTC-XXXXXXXX');
    if (!Number.isInteger(amount_minor) || amount_minor < 1) errors.push('amount_minor must be a whole number of cents');
    if (errors.length) return res.status(400).json({ error: 'validation_failed', details: errors });

    const result = await inTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `select p.order_id, p.method, p.status, o.amount_minor
           from payments p join orders o on o.id = p.order_id
          where p.reference = $1
          for update of p`,
        [reference],
      );
      const found = rows[0];
      if (!found) return { ok: false, code: 404, body: { error: 'not_found' } };
      if (found.status !== 'pending') {
        return { ok: false, code: 409, body: { error: 'invalid_payment_state', payment_status: found.status } };
      }
      if (Number(found.amount_minor) !== amount_minor) {
        logger.warn('bank transfer amount differs from the order total', {
          request_id: req.id,
          order_id: Number(found.order_id),
          expected_minor: Number(found.amount_minor),
          received_minor: amount_minor,
        });
        return {
          ok: false,
          code: 409,
          body: { error: 'amount_mismatch', expected_minor: Number(found.amount_minor), received_minor: amount_minor },
        };
      }
      await payments.confirm(db, found.order_id);
      return { ok: true, orderId: found.order_id };
    });

    if (!result.ok) return res.status(result.code).json(result.body);
    res.json(toApi(await loadOrder(pool, result.orderId)));
  });

  // fail a pending payment or refund a paid one, for methods that allow it here
  for (const action of ['fail', 'refund']) {
    router.post(`/:orderId/${action}`, async (req, res) => {
      if (!ID.test(req.params.orderId)) return res.status(404).json({ error: 'not_found' });

      const result = await inTransaction(pool, async (db) => {
        const { rows } = await db.query('select * from payments where order_id = $1 for update', [req.params.orderId]);
        const payment = rows[0];
        if (!payment) return { ok: false, code: 404, body: { error: 'not_found' } };

        const method = payments.METHODS[payment.method];
        const allowed = action === 'refund' ? method.refundable : method.confirmedBy !== 'delivery';
        if (!allowed) {
          return { ok: false, code: 409, body: { error: 'not_supported_for_method', method: payment.method } };
        }

        const needed = action === 'refund' ? 'paid' : 'pending';
        if (payment.status !== needed) {
          return { ok: false, code: 409, body: { error: 'invalid_payment_state', payment_status: payment.status } };
        }

        if (payment.method === 'card') {
          if (!stripe) return { ok: false, code: 503, body: { error: 'card_payments_unavailable' } };
          if (action === 'refund') {
            // the idempotency key means a retried request never refunds twice
            await stripe.refunds.create(
              { payment_intent: payment.provider_payment_id },
              { idempotencyKey: `refund-order-${payment.order_id}` },
            );
          } else if (payment.provider_session_id) {
            try {
              await stripe.checkout.sessions.expire(payment.provider_session_id);
            } catch (err) {
              logger.warn('could not expire the card checkout', {
                request_id: req.id,
                order_id: Number(payment.order_id),
                error: err.message,
              });
              return { ok: false, code: 409, body: { error: 'checkout_not_expirable' } };
            }
          }
        }

        await payments[action](db, payment.order_id);
        return { ok: true, orderId: payment.order_id };
      });

      if (!result.ok) return res.status(result.code).json(result.body);
      res.json(toApi(await loadOrder(pool, result.orderId)));
    });
  }

  return router;
}

module.exports = { paymentsRouter };
