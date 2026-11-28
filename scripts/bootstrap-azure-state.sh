#!/usr/bin/env bash
# Creates the storage that holds Terraform state for the Azure stack.
# Run once from the repo root before the first terraform init. Safe to re-run.
set -euo pipefail

LOCATION="${1:?usage: scripts/bootstrap-azure-state.sh <azure region>}"
RG="rg-cod-to-card-tfstate"
CONTAINER="tfstate"

echo "registering resource providers (can take a few minutes the first time)"
for p in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL \
         Microsoft.KeyVault Microsoft.Storage Microsoft.ManagedIdentity Microsoft.Consumption; do
  az provider register --namespace "$p" --wait -o none
  echo "  $p registered"
done

az group create -n "$RG" -l "$LOCATION" --tags project=cod-to-card purpose=terraform-state -o none

SA=$(az storage account list -g "$RG" --query "[0].name" -o tsv)
if [ -z "$SA" ]; then
  SA="codtocardtf$(openssl rand -hex 4)"
  echo "creating storage account $SA"
  az storage account create -n "$SA" -g "$RG" -l "$LOCATION" \
    --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 \
    --allow-blob-public-access false --allow-shared-key-access false -o none
fi

az storage account blob-service-properties update \
  --account-name "$SA" -g "$RG" --enable-versioning true -o none

ME=$(az ad signed-in-user show --query id -o tsv)
SCOPE=$(az storage account show -n "$SA" -g "$RG" --query id -o tsv)
az role assignment create --assignee-object-id "$ME" --assignee-principal-type User \
  --role "Storage Blob Data Contributor" --scope "$SCOPE" -o none 2>/dev/null || true

for i in $(seq 1 18); do
  if az storage container create --name "$CONTAINER" --account-name "$SA" --auth-mode login -o none 2>/dev/null; then
    break
  fi
  echo "waiting for the role assignment to take effect ($i)"
  sleep 10
done

cat > infra/azure/backend.hcl <<HCL
resource_group_name  = "$RG"
storage_account_name = "$SA"
container_name       = "$CONTAINER"
key                  = "azure.tfstate"
use_azuread_auth     = true
HCL

echo "state storage ready: $SA, backend settings written to infra/azure/backend.hcl"
