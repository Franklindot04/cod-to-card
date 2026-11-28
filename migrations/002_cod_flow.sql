alter table orders drop constraint orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('placed', 'shipped', 'delivered', 'cash_collected', 'cash_handed_over', 'refused', 'returned'));

create table order_events (
  id          bigserial primary key,
  order_id    bigint      not null references orders (id),
  from_status text        not null,
  to_status   text        not null,
  note        text        check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now()
);

create index order_events_order_id_idx on order_events (order_id, id);

create table cod_collections (
  order_id               bigint primary key references orders (id),
  courier_name           text   not null check (char_length(courier_name) between 1 and 100),
  amount_collected_minor bigint check (amount_collected_minor >= 0),
  collected_at           timestamptz,
  received_by            text   check (received_by is null or char_length(received_by) between 1 and 100),
  handed_over_at         timestamptz
);
