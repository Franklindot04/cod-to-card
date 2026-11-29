# 3. One image and a shared interface per cloud, rather than one shared module

## Context

The service runs on Azure and AWS and has to move between them.

## Decision

- **One container image for every cloud.** Differences are settings, never code: `DATABASE_CA_CERT`, `TRUST_PROXY_HOPS`, `PUBLIC_URL`.
- **Each cloud has its own Terraform folder** with the same inputs (`image_tag`, `log_level`, `alert_email`, `monthly_budget`, `github_oidc_repo`) and matching outputs (`app_url`, the deploy identity, the admin key).
- **No shared module that tries to cover both clouds.**

## Why

- The clouds' building blocks do not map one to one. Container Apps covers what takes ECS, a load balancer and CloudFront on AWS. Key Vault and Secrets Manager hand secrets over differently. A shared module would be either the lowest common denominator or full of switches.
- A shared interface is what the pipeline and the operator need: the same inputs to build a stack, the same outputs to deploy to it and check it.
- Keeping the image identical is what made the moves between clouds safe. Only data and traffic move, never code.

## Consequences

- Two sets of Terraform to maintain, and their differences are written down in `docs/aws.md`.
- Adding a third cloud means a new folder with the same interface and a new `target` in the deploy workflow.
