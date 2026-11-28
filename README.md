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
