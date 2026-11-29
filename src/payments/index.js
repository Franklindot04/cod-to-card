const crypto = require('crypto');

// the operations every payment method shares: start, confirm, fail, refund.
// each method only describes what is specific to it
const METHODS = {
  cod: {
    // settled by the delivery flow when the cash reaches the shop
    reference: () => null,
    confirmedBy: 'delivery',
    refundable: false,
    prepaid: false,
  },
  bank_transfer: {
    // the customer puts this reference on the transfer
    reference: () => newReference(),
    confirmedBy: 'reference',
    refundable: true,
    prepaid: true,
  },
  card: {
    // confirmed by the payment provider through its webhook
    reference: () => null,
    confirmedBy: 'provider',
    refundable: true,
    prepaid: true,
  },
};

const METHOD_NAMES = Object.keys(METHODS);

// letters and digits that are hard to mix up when read from a bank statement
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newReference() {
  // 32 symbols, so every byte maps evenly
  return 'CTC-' + Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
}

class PaymentStateError extends Error {
  constructor(status, wanted) {
    super(`payment is ${status}, it must be ${wanted}`);
    this.paymentStatus = status;
  }
}

async function start(db, order) {
  const method = METHODS[order.payment_method];
  // a reference collision is very unlikely, but a retry costs nothing
  for (let attempt = 1; ; attempt++) {
    try {
      await db.query('insert into payments (order_id, method, reference) values ($1, $2, $3)', [
        order.id,
        order.payment_method,
        method.reference(),
      ]);
      return;
    } catch (err) {
      if (err.code !== '23505' || attempt >= 3) throw err;
    }
  }
}

async function move(db, orderId, from, to) {
  const { rows } = await db.query(
    `update payments
        set status = $3,
            paid_at = case when $3 = 'paid' then now() else paid_at end,
            updated_at = now()
      where order_id = $1 and status = $2
      returning *`,
    [orderId, from, to],
  );
  if (rows.length) return rows[0];
  const current = await db.query('select status from payments where order_id = $1', [orderId]);
  throw new PaymentStateError(current.rows[0]?.status ?? 'missing', from);
}

const confirm = (db, orderId) => move(db, orderId, 'pending', 'paid');
const fail = (db, orderId) => move(db, orderId, 'pending', 'failed');
const refund = (db, orderId) => move(db, orderId, 'paid', 'refunded');

module.exports = { METHODS, METHOD_NAMES, PaymentStateError, start, confirm, fail, refund };
