# 1. PostgreSQL for all data

## Context

An order, its payment and its status history have to change together. Placing an order writes the order and its payment in one transaction, a status change locks the order row, and a Stripe event is recorded in the same transaction as the change it causes, so a repeated delivery changes nothing. Money must be exact.

## Decision

PostgreSQL 17, with plain SQL migrations and the `pg` driver, no ORM. Money is stored as whole cents in integer columns.

## Why

- Transactions, row locks and constraints cover every rule above without extra code.
- An advisory lock keeps two replicas from running migrations at once.
- Both clouds offer the same major version as a managed service, so the same schema and the same `pg_dump` and `pg_restore` move data between them. The migration drill relied on this, and on PostgreSQL's read-only mode to freeze writes.

## Alternatives

- **A cloud document or key-value store.** Tied to one cloud, and multi-record transactions of this shape are harder or missing.
- **MySQL.** Would work. PostgreSQL's transactional schema changes and read-only database setting made migrations and the drill simpler.

## Consequences

- The managed database is one of the largest idle costs on each cloud.
- The service must cope with a read-only database on start, which the frozen-side incident showed.
