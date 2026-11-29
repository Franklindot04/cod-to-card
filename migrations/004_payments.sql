alter table orders drop constraint orders_payment_method_check;
alter table orders add constraint orders_payment_method_check
  check (payment_method in ('cod', 'bank_transfer'));

create table payments (
  order_id   bigint      primary key references orders (id),
  method     text        not null check (method in ('cod', 'bank_transfer')),
  status     text        not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  reference  text        unique check (reference is null or reference ~ '^CTC-[A-Z0-9]{8}$'),
  paid_at    timestamptz,
  updated_at timestamptz not null default now()
);

-- every existing order gets a payment that matches where it is in the delivery flow
insert into payments (order_id, method, status, paid_at)
select id,
       payment_method,
       case when status = 'cash_handed_over' then 'paid'
            when status in ('refused', 'returned') then 'failed'
            else 'pending' end,
       case when status = 'cash_handed_over' then updated_at end
  from orders;
