# cod-to-card

![ci](https://github.com/Franklindot04/cod-to-card/actions/workflows/ci.yml/badge.svg)

An order service for a shop that starts with cash on delivery and grows into bank transfer and card payments. It runs on Azure and AWS from the same image, can move between them with its data, and comes with metrics, alerts, service level objectives, runbooks and a tested restore.

**Status:** complete at v1.0.0. Both cloud stacks were taken down after the final drills, and can be rebuilt from `infra/` with the steps in [docs/azure.md](docs/azure.md) and [docs/aws.md](docs/aws.md).

## How it grew

The project was built in stages, each one a pull request with its own issue, and most of them a release:

1. An orders API on PostgreSQL, with migrations and health checks.
2. Cash on delivery, with a courier flow that tracks the money until it reaches the shop and flags short collections.
3. Containers, CI with tests, image scanning and pinned actions, and releases that reuse the image CI already built and scanned.
4. Azure with Terraform, keyless deploys, smoke tests and automatic rollback.
5. An admin key, a rate limit on orders, and prices in euro.
6. A payments layer with bank transfer, then card payments through Stripe Checkout.
7. Metrics, Prometheus alerts with tests, and a Grafana dashboard.
8. The same service on AWS, and one pipeline that deploys to both clouds.
9. A migration drill: the live service moved between clouds with its data, and back, with the downtime measured.
10. Service level objectives with an error budget alert, a runbook for every alert, a tested restore, and two postmortems.

Every release is listed on the [releases page](https://github.com/Franklindot04/cod-to-card/releases).

## Architecture

~~~mermaid
flowchart LR
  customer([Customer]) --> cf[CloudFront<br/>stable address]
  stripe([Stripe]) -->|webhooks| cf
  cf -->|live origin: aws| alb[Load balancer]
  cf -.->|live origin: azure| aca[Container Apps]

  subgraph AWS
    alb --> ecs[ECS on Fargate]
    ecs --> rds[(RDS PostgreSQL)]
    sm[Secrets Manager] -.-> ecs
  end

  subgraph Azure
    aca --> pg[(PostgreSQL flexible server)]
    kv[Key Vault] -.-> aca
  end

  ecs -->|checkout and refunds| stripe
  gha[GitHub Actions] -->|one image per commit| ghcr[GHCR]
  gha -->|OIDC deploy| ecs
  gha -->|OIDC deploy| aca
~~~

- One image runs unchanged on both clouds. Only settings differ.
- CloudFront is the single address users and Stripe reach. Its origin decides which cloud serves traffic, and a move switches it.
- Each database is private to its cloud. Secrets come from each cloud's vault, and no deploy key is stored anywhere.
- Prometheus and Grafana run with the local stack.

Why it is built this way is in [docs/decisions](docs/decisions).

## Quick start

You need Docker and `openssl`. This starts the service, PostgreSQL, Prometheus and Grafana, with fresh random settings:

~~~bash
git clone https://github.com/Franklindot04/cod-to-card.git
cd cod-to-card

cp .env.example .env
for key in POSTGRES_PASSWORD ADMIN_API_KEY METRICS_TOKEN GRAFANA_ADMIN_PASSWORD; do
  sed -i.bak "s/^$key=.*/$key=$(openssl rand -hex 16)/" .env
done
rm -f .env.bak

docker compose up -d --build
sleep 30
curl -s localhost:3000/ready
~~~

Place an order, then list orders with the admin key:

~~~bash
curl -s -X POST localhost:3000/orders -H 'content-type: application/json' -d '{
  "customer_name": "Test Customer",
  "customer_phone": "+40 700 000 000",
  "delivery_address": "Test Street 1, Test City",
  "items": [{ "name": "Notebook", "quantity": 2, "unit_price_minor": 2500 }]
}'

ADMIN_API_KEY=$(grep '^ADMIN_API_KEY=' .env | cut -d= -f2-)
curl -s -H "authorization: Bearer $ADMIN_API_KEY" localhost:3000/orders
~~~

| Address | What it is |
|---|---|
| http://localhost:3000 | the order list page |
| http://localhost:3000/cod.html | a new cash on delivery order |
| http://localhost:3001 | Grafana, user `admin`, password `GRAFANA_ADMIN_PASSWORD` from `.env` |
| http://localhost:9090 | Prometheus, with the alerts |

`docker compose down` stops everything. Add `-v` to also delete the data. The `.env` file is ignored by git.

Card payments are optional and need Stripe test keys, see [Card payments](#card-payments).

### Without Docker

You need Node 24 and a PostgreSQL to point `DATABASE_URL` at.

~~~bash
npm install
npm start
~~~

### Tests

The tests use a real PostgreSQL:

~~~bash
docker run -d --name cod-test-db -e POSTGRES_USER=cod -e POSTGRES_PASSWORD=cod -e POSTGRES_DB=cod_test -p 5433:5432 postgres:17-alpine
npm run lint
npm test
~~~

## API

| Method and path | What it does | Key |
|---|---|---|
| `GET /health` | liveness, with the running version | |
| `GET /ready` | readiness, `503` when the database cannot be reached | |
| `GET /metrics` | Prometheus metrics | metrics token |
| `POST /orders` | place an order | |
| `GET /orders?limit=20` | newest orders first, limit 1 to 100 | admin |
| `GET /orders/:id` | one order | admin |
| `POST /orders/:id/status` | move an order to its next status | admin |
| `GET /orders/:id/history` | every status change and the cash record | admin |
| `GET /orders/outstanding-cash` | cash not in the shop's hands yet | admin |
| `POST /payments/bank-transfer/confirm` | confirm a transfer with `reference` and `amount_minor` | admin |
| `POST /payments/:orderId/fail` | fail a pending payment | admin |
| `POST /payments/:orderId/refund` | refund a paid payment | admin |
| `POST /payments/stripe/webhook` | events from Stripe, checked by signature | |

Every order is priced in euro. Money is stored as whole cents, so `2500` means €25.00. The server works out the total from the items and ignores any amount sent by the caller. Invalid requests get a `400` with every problem listed under `details`.

### Cash on delivery flow

~~~
placed -> shipped -> delivered -> cash_collected -> cash_handed_over
             \-> refused -> returned
~~~

| Moving to | Needs |
|---|---|
| `shipped` | `courier_name` |
| `cash_collected` | `amount_collected_minor`, the amount actually collected |
| `cash_handed_over` | `received_by` |

Any status change can carry an optional `note`. A move that skips a step or goes backwards gets a `409` with the moves allowed from the current status. Each status change runs in one transaction that locks the order row, so two changes to the same order cannot interleave.

When the collected amount differs from the order total, the order shows `amount_mismatch: true`, the outstanding cash summary counts it, a warning is logged, and the `CashMismatch` alert fires. The summary splits money into `in_transit`, shipped or delivered but not collected yet, and `with_couriers`, collected but not handed over yet.

### Payments

Every order has a payment with a method and a status: `pending`, `paid`, `failed` or `refunded`. The order and its payment are created in one transaction.

| Method | How it is settled |
|---|---|
| `cod` (default) | paid when the cash is handed over to the shop, failed when the delivery is refused |
| `bank_transfer` | the customer gets a reference such as `CTC-7K4QX2MP` and puts it on the transfer, the shop confirms it by reference and exact amount |
| `card` | paid through Stripe Checkout |

All methods share the same four operations: start, confirm, fail and refund. A transfer with a different amount is refused with `409`. Cash on delivery payments only change through the delivery flow. Prepaid orders, by card or bank transfer, can only be shipped once paid.

### Card payments

Placing an order with `"payment_method": "card"` returns a `checkout_url`, where the customer pays on Stripe's page. Card details never reach this service.

| Event from Stripe | What happens |
|---|---|
| `checkout.session.completed` | the payment is marked paid, if the amount and currency match the order |
| `checkout.session.expired` | a pending payment is marked failed |
| `charge.refunded` | a paid payment is marked refunded, unless it already is |

- The webhook checks Stripe's signature against the raw request body.
- Every event id is stored in the same transaction as the change it makes, so a repeated delivery changes nothing.
- Stripe calls that create or change something carry an idempotency key, so a retry never charges or refunds twice.
- The service refuses to start with a live Stripe key unless `ALLOW_LIVE_PAYMENTS=true` is set.

To try it locally, put a Stripe test secret key in `.env` as `STRIPE_SECRET_KEY` and forward Stripe's events:

~~~bash
stripe listen --forward-to localhost:3000/payments/stripe/webhook \
  --events checkout.session.completed,checkout.session.expired,charge.refunded
~~~

`stripe listen --print-secret` gives the signing secret for `STRIPE_WEBHOOK_SECRET`. Pay with the test card `4242 4242 4242 4242`, any future expiry and any CVC.

## Security

- Placing an order is open, because customers check out without an account. Every other route needs the admin key, compared in constant time and never logged. New routes are admin-only unless deliberately placed otherwise.
- Without a configured key, admin routes refuse everything.
- Orders are limited to 10 a minute per client address. The service trusts a set number of proxy hops to find that address: 1 on Azure, 2 on AWS behind CloudFront.
- `/metrics` needs its own token, so monitoring never holds admin rights. Without a token the endpoint does not exist.
- Database connections are encrypted and the server certificate is verified, on both clouds.
- CI pins every third-party action to a full commit, scans the image for vulnerabilities and audits dependencies. Deploys sign in with OIDC, so no cloud keys are stored in GitHub.
- Each request is logged as one JSON line with a request id, which every response also returns in `x-request-id`. Query strings are not logged.

## Deploying

Every merge to `main` builds one image, tagged with the commit, and deploys it to each enabled cloud with a smoke test and automatic rollback. See [docs/deploy.md](docs/deploy.md).

| Cloud | Setup, costs and teardown |
|---|---|
| Azure | [docs/azure.md](docs/azure.md) |
| AWS | [docs/aws.md](docs/aws.md) |

Releases follow semantic versioning. A release is a tag on a commit already on `main`. The release workflow does not rebuild anything: it adds the version to the image CI already built and scanned, and checks the digests match. The release page is then created with `scripts/release-page.sh <tag>`. To deploy or roll back to any commit:

~~~bash
gh workflow run deploy.yml -f target=aws -f image_tag=<commit sha>
~~~

## Running it

| Topic | Where |
|---|---|
| metrics, alerts and the dashboard | [docs/observability.md](docs/observability.md) |
| service level objectives and the error budget | [docs/slos.md](docs/slos.md) |
| a runbook for every alert | [docs/runbooks](docs/runbooks/README.md) |
| backups, a tested restore and the recovery time | [docs/backup-restore.md](docs/backup-restore.md) |
| moving the live service between clouds | [docs/migration.md](docs/migration.md) |
| postmortems | [docs/postmortems](docs/postmortems) |
| decisions and why | [docs/decisions](docs/decisions) |

## Cost notes

- The local stack costs nothing.
- On AWS the stack costs about 55 USD a month while idle, mostly the load balancer, the database and public IPv4 addresses. There is no NAT gateway, which would be the largest single item. CloudFront stays within its free allowance at this traffic.
- On Azure the container app scales to zero when idle, so the database is most of the cost. Details are in [docs/azure.md](docs/azure.md).
- Each cloud has a budget with email alerts, and everything is removed with `terraform destroy`, following the teardown steps in each cloud's page.

## Repository

| Path | What it holds |
|---|---|
| `src/` | the service |
| `migrations/` | SQL migrations, applied on start |
| `test/` | tests against a real PostgreSQL |
| `public/` | the order pages |
| `infra/azure/`, `infra/aws/` | Terraform for each cloud, with the same inputs and outputs |
| `observability/` | Prometheus config and tested alert rules, Grafana provisioning and dashboard |
| `scripts/` | state bootstrap, release page, link check, restore test, migration drill |
| `.github/workflows/` | CI, deploys to either cloud, releases |
| `docs/` | everything above in detail |

## License

MIT, see [LICENSE](LICENSE). To report a security problem, see [SECURITY.md](SECURITY.md).
