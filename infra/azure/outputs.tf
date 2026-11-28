output "app_url" {
  value = "https://${azurerm_container_app.app.ingress[0].fqdn}"
}

output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "container_app" {
  value = azurerm_container_app.app.name
}

output "key_vault" {
  value = azurerm_key_vault.main.name
}

output "postgres_server" {
  value = azurerm_postgresql_flexible_server.main.name
}

# marked sensitive so they never print, read them with terraform output -raw
output "github_client_id" {
  value     = azuread_application.github_deploy.client_id
  sensitive = true
}

output "tenant_id" {
  value     = data.azurerm_client_config.current.tenant_id
  sensitive = true
}

output "subscription_id" {
  value     = data.azurerm_client_config.current.subscription_id
  sensitive = true
}

# read it with: terraform output -raw admin_api_key
output "admin_api_key" {
  value     = random_password.admin_api_key.result
  sensitive = true
}
