locals {
  tags = {
    project    = "cod-to-card"
    managed_by = "terraform"
    remove_by  = "2026-12-03"
  }
}

# keeps globally unique names (vault, database) unique
resource "random_string" "suffix" {
  length  = 6
  upper   = false
  special = false
}

resource "azurerm_resource_group" "main" {
  name     = "rg-cod-to-card"
  location = var.location
  tags     = local.tags
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-cod-to-card"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.5
  tags                = local.tags
}

resource "azurerm_container_app_environment" "main" {
  name                       = "cae-cod-to-card"
  location                   = azurerm_resource_group.main.location
  logs_destination           = "log-analytics"
  resource_group_name        = azurerm_resource_group.main.name
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  # azure adds this serverless profile to every new environment, so declare it
  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }

  tags = local.tags
}

# the identity the app uses to read its secrets
resource "azurerm_user_assigned_identity" "app" {
  name                = "id-cod-to-card-app"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  tags                = local.tags
}
