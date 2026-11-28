terraform {
  required_version = ">= 1.9"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.0"
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # settings come from backend.hcl
  backend "azurerm" {}
}

provider "azurerm" {
  features {
    key_vault {
      # remove the vault completely on destroy so nothing is left behind
      purge_soft_delete_on_destroy = true
    }
  }
}

provider "azuread" {}
