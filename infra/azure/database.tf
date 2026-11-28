resource "random_password" "db" {
  length  = 32
  special = false # keeps the connection url free of characters that need escaping
}

resource "azurerm_postgresql_flexible_server" "main" {
  name                          = "psql-cod-to-card-${random_string.suffix.result}"
  location                      = azurerm_resource_group.main.location
  resource_group_name           = azurerm_resource_group.main.name
  version                       = "17"
  sku_name                      = "B_Standard_B1ms"
  storage_mb                    = 32768
  backup_retention_days         = 7
  administrator_login           = "codadmin"
  administrator_password        = random_password.db.result
  public_network_access_enabled = true
  tags                          = local.tags

  lifecycle {
    # azure picks the zone, do not fight it on later plans
    ignore_changes = [zone]
  }
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = "cod_to_card"
  server_id = azurerm_postgresql_flexible_server.main.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

# 0.0.0.0 to 0.0.0.0 means "only services running inside Azure", not the open internet
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  name             = "allow-azure-services"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}
