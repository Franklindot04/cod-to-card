# cod-to-card

![ci](https://github.com/Franklindot04/cod-to-card/actions/workflows/ci.yml/badge.svg)

A small cash-on-delivery order service that grows into bank transfer and card payments, built one stage at a time.

## Status

Early work in progress. The project starts with cash on delivery and adds more payment methods, containers, CI/CD, infrastructure as code and monitoring step by step. Notes for each stage will be added here as it lands.

## Running it locally

You need Node 20 or newer.

```bash
npm install
npm start
```

The server listens on port 3000. Set `PORT` to use another one.

| Route | What it does |
|---|---|
| `/` | order list page |
| `/cod.html` | new cash on delivery order page |
| `/health` | liveness check |
| `/ready` | readiness check |

## Logging

The service writes one JSON line per request to standard output, with the time, level, request id, method, path, status and duration in milliseconds. Every response carries an `x-request-id` header, taken from the incoming request when it is a safe value and generated otherwise. Query strings are not logged.

Set `LOG_LEVEL` to `error`, `warn`, `info` (the default) or `debug`. Responses with a 4xx status are logged as warnings and 5xx as errors.

## Running with Docker

Copy the example settings and set a real database password:

```bash
cp .env.example .env
```

Then start everything:

```bash
docker compose up --build
```

This starts the service on port 3000 together with a Postgres database. The `.env` file is ignored by git, so the password never gets committed. To stop everything, use `docker compose down`. Add `-v` to also delete the stored database data.

## Tests and CI

```bash
npm run lint
npm test
```

Every pull request runs lint, tests, a dependency audit, an image build and a vulnerability scan of the image. A merge to `main` also pushes the image to `ghcr.io/franklindot04/cod-to-card`, tagged with the commit and `latest`.

Every third-party action is pinned to a full commit, not a version tag, because a tag can be moved to point at different code. Dependabot keeps the pins up to date.

## Azure

The Azure side is defined in `infra/azure/` with Terraform. Setup, costs and teardown are in [docs/azure.md](docs/azure.md).

Merges to `main` deploy automatically. How that works, and how to roll back, is in [docs/azure.md](docs/azure.md#deploys).

## Orders API

| Method and path | What it does |
|---|---|
| `POST /orders` | create a cash on delivery order |
| `GET /orders?limit=20` | newest orders first, limit 1 to 100 |
| `GET /orders/:id` | one order |

Money is stored as whole minor units (bani for RON, cents for EUR), so `2500` means 25.00. The server works out the total from the items and ignores any amount sent by the caller.

```bash
curl -X POST localhost:3000/orders -H 'content-type: application/json' -d '{
  "customer_name": "Test Customer",
  "customer_phone": "+40 700 000 000",
  "delivery_address": "Test Street 1, Test City",
  "items": [{ "name": "Notebook", "quantity": 2, "unit_price_minor": 2500 }]
}'
```

Invalid requests get a `400` with every problem listed under `details`.

The service now needs Postgres. `docker compose up --build` is the easiest way to run it. Migrations in `migrations/` run on startup and are tracked in `schema_migrations`. A Postgres advisory lock keeps two replicas from running them at once. To run them on their own, use `npm run migrate`.

`/ready` checks the database and answers `503` when it cannot reach it. `/health` never touches the database, so a database problem takes a replica out of rotation without restarting it.

### Tests

The tests use a real Postgres:

```bash
docker run -d --name cod-test-db -e POSTGRES_USER=cod -e POSTGRES_PASSWORD=cod -e POSTGRES_DB=cod_test -p 5433:5432 postgres:17-alpine
npm test
```
