resource "azurerm_container_app" "app" {
  name                         = "ca-cod-to-card"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.main.name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  # pulled from key vault at runtime, never stored in the app settings
  secret {
    name                = "database-url"
    key_vault_secret_id = azurerm_key_vault_secret.database_url.versionless_id
    identity            = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "admin-api-key"
    key_vault_secret_id = azurerm_key_vault_secret.admin_api_key.versionless_id
    identity            = azurerm_user_assigned_identity.app.id
  }

  # stored with az keyvault secret set, so terraform never handles the values
  secret {
    name                = "stripe-secret-key"
    key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/stripe-secret-key"
    identity            = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "stripe-webhook-secret"
    key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/stripe-webhook-secret"
    identity            = azurerm_user_assigned_identity.app.id
  }

  ingress {
    external_enabled = true
    target_port      = 3000

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 0
    max_replicas = 2

    container {
      name   = "app"
      image  = "ghcr.io/franklindot04/cod-to-card:${var.image_tag}"
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "PORT"
        value = "3000"
      }

      env {
        name  = "LOG_LEVEL"
        value = var.log_level
      }

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }

      env {
        name        = "ADMIN_API_KEY"
        secret_name = "admin-api-key"
      }

      # azure container apps ingress is the one proxy in front of the app
      env {
        name  = "TRUST_PROXY_HOPS"
        value = "1"
      }

      env {
        name  = "ORDER_RATE_LIMIT"
        value = "10"
      }

      env {
        name        = "STRIPE_SECRET_KEY"
        secret_name = "stripe-secret-key"
      }

      env {
        name        = "STRIPE_WEBHOOK_SECRET"
        secret_name = "stripe-webhook-secret"
      }

      # where stripe sends the customer back after checkout
      env {
        name  = "PUBLIC_URL"
        value = "https://ca-cod-to-card.${azurerm_container_app_environment.main.default_domain}"
      }

      liveness_probe {
        transport = "HTTP"
        path      = "/health"
        port      = 3000
      }

      readiness_probe {
        transport = "HTTP"
        path      = "/ready"
        port      = 3000
      }
    }
  }

  lifecycle {
    # after the first deploy the pipeline owns the image tag
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [azurerm_role_assignment.app_reads_secrets]
}
