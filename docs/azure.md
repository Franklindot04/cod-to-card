# Azure environment

## What runs where

| Piece | Azure resource |
|---|---|
| service | Container App `ca-cod-to-card` on the Consumption profile, scales to zero, 0.25 CPU |
| database | Postgres 17 flexible server, burstable B1ms, 32 GB |
| secrets | Key Vault, read by the app through a user-assigned managed identity |
| logs | Log Analytics, 30 days, capped at 0.5 GB a day |
| cost guard | resource group budget with alerts at 50 and 80 percent actual, 100 percent forecast |
| state | separate resource group `rg-cod-to-card-tfstate`, Entra sign-in only, versioned |

The database only accepts connections from services inside Azure. The connection string lives in Key Vault, and the app reads it at runtime through its own identity, so no password sits in the app settings or in the repo. The password does exist in Terraform state, which is why the state storage allows Entra sign-in only and no shared keys.

## First time setup

```bash
az login
scripts/bootstrap-azure-state.sh <region>
cp infra/azure/terraform.tfvars.example infra/azure/terraform.tfvars   # then edit it
cd infra/azure
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
terraform init -backend-config=backend.hcl
terraform plan -out=azure.tfplan
terraform apply azure.tfplan
```

Azure needs MFA for management calls. If the CLI returns `AADSTS50076`, sign in again with `az login` and finish the second factor.

## Things learned on the first apply

- On the current provider, `logs_destination = "log-analytics"` must be set alongside the workspace id. Validate does not catch this, only apply does.
- Azure adds a `Consumption` workload profile to every new environment. It is declared in the code, otherwise every plan tries to remove it.

## Teardown

Destroy the stack whenever it is not needed, so nothing keeps costing money.

```bash
cd infra/azure
terraform destroy
az group delete -n rg-cod-to-card-tfstate --yes
az group list --query "[?tags.project=='cod-to-card'].name" -o tsv   # should print nothing
```

Every resource carries a `remove_by` tag, so anything left behind is easy to spot.

## Deploys

Every merge to `main` builds the image, scans it, pushes it and deploys it to Azure.

- GitHub signs in with OIDC. Azure trusts only jobs running in the repo's `azure` environment, which only protected branches can use. No password or key is stored anywhere.
- The deploy identity can read the resource group and change only the container app.
- The image carries its commit SHA, and `/health` reports it. The deploy waits until the live site reports the new SHA and `/ready` passes.
- If that does not happen within 5 minutes, the previous image is put back and the run fails.
- The tenant, subscription and client ids are stored as environment secrets so they are masked in the public logs.
- The repo variable `AZURE_DEPLOY_ENABLED` turns deploys on or off.

### Rolling back by hand

Run the **deploy to azure** workflow from the Actions tab, or:

```bash
gh workflow run deploy-azure.yml -f image_tag=<earlier commit sha>
```
