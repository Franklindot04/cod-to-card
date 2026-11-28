# GitHub Actions signs in to Azure with a short-lived OIDC token, no stored secret.
# Only jobs running in the repo's "azure" environment are trusted.

resource "azuread_application" "github_deploy" {
  display_name = "github-cod-to-card-deploy"
}

resource "azuread_service_principal" "github_deploy" {
  client_id = azuread_application.github_deploy.client_id
}

resource "azuread_application_federated_identity_credential" "github_azure_env" {
  application_id = azuread_application.github_deploy.id
  display_name   = "github-environment-azure"
  description    = "Deploys from the azure environment of the GitHub repo"
  audiences      = ["api://AzureADTokenExchange"]
  issuer         = "https://token.actions.githubusercontent.com"
  subject        = "repo:${var.github_oidc_repo}:environment:azure"
}

# read the resource group, change only the container app
resource "azurerm_role_assignment" "github_reads_group" {
  scope                = azurerm_resource_group.main.id
  role_definition_name = "Reader"
  principal_id         = azuread_service_principal.github_deploy.object_id
}

resource "azurerm_role_assignment" "github_updates_app" {
  scope                = azurerm_container_app.app.id
  role_definition_name = "Contributor"
  principal_id         = azuread_service_principal.github_deploy.object_id
}

# updating the app re-submits its identity, which needs this permission
resource "azurerm_role_assignment" "github_uses_app_identity" {
  scope                = azurerm_user_assigned_identity.app.id
  role_definition_name = "Managed Identity Operator"
  principal_id         = azuread_service_principal.github_deploy.object_id
}
