# 2. A managed container service, not Kubernetes

## Context

One stateless service with one or two copies, on two clouds, run by a very small team, where idle cost matters.

## Decision

Azure Container Apps on Azure and ECS on Fargate on AWS, both running the same image.

## Why

- Both give rolling deploys, health checks, scaling, secrets from a vault and logs, with no nodes or control plane to run and upgrade.
- A managed Kubernetes cluster adds a control plane fee on some clouds, node pools to patch and an upgrade cycle, for features this service does not use: many services, custom scheduling, a mesh.
- The deploy for each cloud is a few CLI calls, which keeps one workflow readable for both.

## Alternatives

- **AKS or EKS.** Portable manifests, but more to run and pay for than the workload needs.
- **Virtual machines.** Cheapest per hour, but patching, process supervision and rollouts become our job.

## Consequences

- Deploys differ per cloud: Azure updates the container app's image, AWS registers a task definition revision. The deploy workflow hides that behind a `target`.
- Container Apps scales to zero when idle, so a cold start can take close to a minute, which the migration drill measured.
- Maintenance access goes through the platform. On AWS, ECS Exec opens tunnels to the private database.

## When to revisit

Several services that need to talk to each other, a need for a service mesh, or a team that already runs Kubernetes.
