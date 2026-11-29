const logger = require('./logger');
const payments = require('./payments');
const { toApi, loadOrder } = require('./order-view');

const ID = /^[1-9][0-9]{0,17}$/;

// where an order can go next from each status. cash on delivery has the cash
// steps, prepaid orders ship once paid and finish at delivery
const FLOWS = {
  cod: {
    placed: ['shipped'],
    shipped: ['delivered', 'refused'],
    delivered: ['cash_collected'],
    cash_collected: ['cash_handed_over'],
    refused: ['returned'],
    cash_handed_over: [],
    returned: [],
  },
  prepaid: {
    placed: ['shipped'],
    shipped: ['delivered', 'refused'],
    refused: ['returned'],
    delivered: [],
    returned: [],
  },
};

function flowFor(method) {
  return payments.METHODS[method]?.prepaid ? FLOWS.prepaid : FLOWS.cod;
}

const TARGETS = Object.keys(FLOWS.cod).filter((s) => s !== 'placed');

function isName(value) {
  return typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 100;
}

function validateChange(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: ['body must be a JSON object'] };
  }

  const { status, courier_name, amount_collected_minor, received_by, note } = body;
  const errors = [];

  if (!TARGETS.includes(status)) errors.push(`status must be one of ${TARGETS.join(', ')}`);
  if (status === 'shipped' && !isName(courier_name)) {
    errors.push('courier_name is required when shipping, 1 to 100 characters');
  }
  if (
    status === 'cash_collected' &&
    (!Number.isInteger(amount_collected_minor) || amount_collected_minor < 0 || amount_collected_minor > 1e12)
  ) {
    errors.push('amount_collected_minor is required when collecting cash, as a whole number of cents');
  }
  if (status === 'cash_handed_over' && !isName(received_by)) {
    errors.push('received_by is required when handing cash over, 1 to 100 characters');
  }
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    errors.push('note must be text of at most 500 characters');
  }

  if (errors.length) return { errors };

  return {
    change: {
      status,
      courier_name: courier_name?.trim(),
      amount_collected_minor,
      received_by: received_by?.trim(),
      note: note?.trim() || null,
    },
  };
}

function collectionToApi(row, orderAmount) {
  if (!row) return null;
  const collected = row.amount_collected_minor === null ? null : Number(row.amount_collected_minor);
  return {
    courier_name: row.courier_name,
    amount_collected_minor: collected,
    collected_at: row.collected_at,
    received_by: row.received_by,
    handed_over_at: row.handed_over_at,
    amount_mismatch: collected !== null && collected !== Number(orderAmount),
  };
}

function shipmentToApi(row) {
  return row ? { courier_name: row.courier_name, shipped_at: row.shipped_at } : null;
}

function codRoutes(router, pool) {
  // cash that is not in the shop's hands yet, per currency
  router.get('/outstanding-cash', async (req, res) => {
    const { rows } = await pool.query(`
      select o.currency,
             count(*) filter (where o.status in ('shipped', 'delivered'))                      as in_transit_orders,
             coalesce(sum(o.amount_minor) filter (where o.status in ('shipped', 'delivered')), 0) as in_transit_minor,
             count(*) filter (where o.status = 'cash_collected')                                as with_couriers_orders,
             coalesce(sum(c.amount_collected_minor) filter (where o.status = 'cash_collected'), 0) as with_couriers_minor,
             count(*) filter (where c.amount_collected_minor is not null
                                and c.amount_collected_minor <> o.amount_minor)                as mismatches
        from orders o
        left join cod_collections c on c.order_id = o.id
       where o.payment_method = 'cod'
         and o.status in ('shipped', 'delivered', 'cash_collected', 'cash_handed_over')
       group by o.currency
       order by o.currency`);

    res.json({
      currencies: rows.map((r) => ({
        currency: r.currency,
        in_transit: { orders: Number(r.in_transit_orders), amount_minor: Number(r.in_transit_minor) },
        with_couriers: { orders: Number(r.with_couriers_orders), amount_minor: Number(r.with_couriers_minor) },
        mismatches: Number(r.mismatches),
      })),
    });
  });

  router.post('/:id/status', async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(404).json({ error: 'not_found' });

    const { errors, change } = validateChange(req.body);
    if (errors) return res.status(400).json({ error: 'validation_failed', details: errors });

    const client = await pool.connect();
    try {
      await client.query('begin');

      // lock the order so two changes to it cannot interleave
      const found = await client.query('select * from orders where id = $1 for update', [req.params.id]);
      const order = found.rows[0];
      if (!order) {
        await client.query('rollback');
        return res.status(404).json({ error: 'not_found' });
      }

      const flow = flowFor(order.payment_method);
      const prepaid = flow === FLOWS.prepaid;
      const allowed = flow[order.status] || [];
      if (!allowed.includes(change.status)) {
        await client.query('rollback');
        return res.status(409).json({ error: 'invalid_transition', from: order.status, to: change.status, allowed });
      }

      if (prepaid && change.status === 'shipped') {
        // a prepaid order only leaves the shop once its payment is in
        const paid = await client.query('select status from payments where order_id = $1', [order.id]);
        const paymentStatus = paid.rows[0]?.status ?? null;
        if (paymentStatus !== 'paid') {
          await client.query('rollback');
          return res.status(409).json({ error: 'payment_not_received', payment_status: paymentStatus });
        }
        await client.query('insert into shipments (order_id, courier_name) values ($1, $2)', [order.id, change.courier_name]);
      } else if (change.status === 'shipped') {
        await client.query('insert into cod_collections (order_id, courier_name) values ($1, $2)', [
          order.id,
          change.courier_name,
        ]);
      } else if (change.status === 'cash_collected') {
        await client.query(
          'update cod_collections set amount_collected_minor = $2, collected_at = now() where order_id = $1',
          [order.id, change.amount_collected_minor],
        );
      } else if (change.status === 'cash_handed_over') {
        await client.query('update cod_collections set received_by = $2, handed_over_at = now() where order_id = $1', [
          order.id,
          change.received_by,
        ]);
      }

      // the cash reaching the shop settles a cash on delivery payment, a refusal ends it
      if (!prepaid && change.status === 'cash_handed_over') await payments.confirm(client, order.id);
      if (!prepaid && change.status === 'refused') await payments.fail(client, order.id);

      await client.query('update orders set status = $2, updated_at = now() where id = $1', [order.id, change.status]);
      await client.query(
        'insert into order_events (order_id, from_status, to_status, note) values ($1, $2, $3, $4)',
        [order.id, order.status, change.status, change.note],
      );
      const collected = await client.query('select * from cod_collections where order_id = $1', [order.id]);
      const shipped = await client.query('select * from shipments where order_id = $1', [order.id]);
      await client.query('commit');

      const collection = collectionToApi(collected.rows[0], order.amount_minor);
      if (change.status === 'cash_collected' && collection.amount_mismatch) {
        logger.warn('collected cash differs from the order total', {
          request_id: req.id,
          order_id: Number(order.id),
          expected_minor: Number(order.amount_minor),
          collected_minor: collection.amount_collected_minor,
        });
      }

      res.json({
        ...toApi(await loadOrder(pool, order.id)),
        collection,
        shipment: shipmentToApi(shipped.rows[0]),
      });
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  });

  router.get('/:id/history', async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(404).json({ error: 'not_found' });

    const order = await loadOrder(pool, req.params.id);
    if (!order) return res.status(404).json({ error: 'not_found' });

    const events = await pool.query(
      'select from_status, to_status, note, created_at from order_events where order_id = $1 order by id',
      [order.id],
    );
    const collected = await pool.query('select * from cod_collections where order_id = $1', [order.id]);
    const shipped = await pool.query('select * from shipments where order_id = $1', [order.id]);

    res.json({
      order: toApi(order),
      collection: collectionToApi(collected.rows[0], order.amount_minor),
      shipment: shipmentToApi(shipped.rows[0]),
      events: events.rows.map((e) => ({ from: e.from_status, to: e.to_status, note: e.note, at: e.created_at })),
    });
  });
}

module.exports = { codRoutes, FLOWS };
