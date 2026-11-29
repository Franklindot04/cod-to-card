-- every order is priced in euro. orders stored before this change were test orders
update orders set currency = 'EUR' where currency <> 'EUR';
alter table orders alter column currency set default 'EUR';
alter table orders drop constraint orders_currency_check;
alter table orders add constraint orders_currency_check check (currency = 'EUR');
