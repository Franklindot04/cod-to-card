alter table orders drop constraint orders_payment_method_check;
alter table orders add constraint orders_payment_method_check
  check (payment_method in ('cod', 'bank_transfer', 'card'));

alter table payments drop constraint payments_method_check;
alter table payments add constraint payments_method_check
  check (method in ('cod', 'bank_transfer', 'card'));

alter table payments add column provider_session_id text unique;
alter table payments add column provider_payment_id text unique;

-- every webhook event is recorded once, so a repeated delivery changes nothing
create table processed_events (
  event_id    text        primary key,
  type        text        not null,
  received_at timestamptz not null default now()
);

-- shipping details for prepaid orders. cash on delivery keeps the courier with
-- the cash record, because the courier is accountable for that cash
create table shipments (
  order_id     bigint      primary key references orders (id),
  courier_name text        not null check (char_length(courier_name) between 1 and 100),
  shipped_at   timestamptz not null default now()
);
