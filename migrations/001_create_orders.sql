create table orders (
  id               bigserial primary key,
  customer_name    text        not null check (char_length(customer_name) between 1 and 200),
  customer_phone   text        not null check (char_length(customer_phone) between 6 and 20),
  delivery_address text        not null check (char_length(delivery_address) between 5 and 500),
  items            jsonb       not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  amount_minor     bigint      not null check (amount_minor > 0),
  currency         char(3)     not null default 'RON' check (currency in ('RON', 'EUR')),
  payment_method   text        not null default 'cod' check (payment_method in ('cod')),
  status           text        not null default 'placed' check (status in ('placed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index orders_created_at_idx on orders (created_at desc);
