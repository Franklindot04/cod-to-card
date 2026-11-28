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
