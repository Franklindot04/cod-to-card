# CashMismatch

**Fires when** a courier handed over a different amount of cash than the order total.

**Impact:** money is missing, or more was collected than owed. This is not a fault in the service. It needs following up with the courier.

## Check

The orders concerned, on the local stack:

~~~bash
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
select o.id, o.amount_minor as total, c.amount_collected_minor as collected,
       o.amount_minor - c.amount_collected_minor as short_by
  from orders o join cod_collections c on c.order_id = o.id
 where o.payment_method = 'cod' and c.amount_collected_minor <> o.amount_minor;
SQL
~~~

This is the same query the metric uses. On AWS, run it through a tunnel to the database as `scripts/restore-test.sh` does.

The full story of one order, including who collected the cash and when:

~~~bash
curl -s -H "Authorization: Bearer $ADMIN_KEY" localhost:3000/orders/<id>/history | jq
~~~

Cash still on its way or with couriers is listed by `GET /orders/outstanding-cash`.

## Fix

Contact the courier with the order id, the total and the amount collected. The collection stays recorded as it happened.

## Confirm

The difference is settled outside the service.

## Afterwards

The alert stays on while any mismatched collection exists, because collections are kept as recorded. A way to mark a mismatch as settled would let the alert clear once the case is closed.
