// the one place that knows how an order is read and shown

const ORDER_SELECT = `
  select o.*,
         p.status    as payment_status,
         p.reference as payment_reference,
         p.paid_at   as payment_paid_at
    from orders o
    left join payments p on p.order_id = o.id`;

// bigint columns arrive as strings from the driver, the values here stay well
// inside the safe integer range
function toApi(row) {
  return {
    id: Number(row.id),
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    delivery_address: row.delivery_address,
    items: row.items,
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    payment_method: row.payment_method,
    status: row.status,
    payment: {
      method: row.payment_method,
      status: row.payment_status ?? null,
      reference: row.payment_reference ?? null,
      paid_at: row.payment_paid_at ?? null,
    },
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function loadOrder(db, id) {
  const { rows } = await db.query(`${ORDER_SELECT} where o.id = $1`, [id]);
  return rows[0];
}

module.exports = { ORDER_SELECT, toApi, loadOrder };
