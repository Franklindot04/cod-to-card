# Security policy

## Reporting a problem

Please report security problems privately, through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue.

Include what you found, how to reproduce it, and what it affects.

## Supported versions

The latest release. The cloud stacks are no longer running, so reports concern the code, the container image and the infrastructure definitions.

## Of particular interest

- the admin key and the metrics token: how they are checked, stored and logged
- the Stripe webhook: the signature check and the handling of repeated or out-of-order events
- payment and order state changes that could be pushed into a state they should not reach
- secrets in Terraform, CI or the image, and the permissions of the deploy identities on either cloud

## Already in place

- No secrets are stored in the repository. The clouds hand secrets to the service from their own vaults, and deploys sign in with OIDC, so no cloud keys are kept in GitHub.
- Third-party actions are pinned to full commits. Every image is scanned for vulnerabilities and dependencies are audited in CI, with Dependabot keeping both up to date.
- Card details never reach the service. Customers pay on Stripe's own page.
