# cod-to-card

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
