variable "location" {
  type        = string
  description = "Azure region for the whole stack"
  default     = "northeurope"
}

variable "image_tag" {
  type        = string
  description = "Image tag for the first deploy. Later deploys are done by the pipeline."
}

variable "log_level" {
  type    = string
  default = "info"
}

variable "alert_email" {
  type        = string
  description = "Where budget alerts are sent"
}

variable "monthly_budget" {
  type        = number
  description = "Monthly budget for the resource group, in the billing currency"
  default     = 50
}

variable "github_oidc_repo" {
  type        = string
  description = "The repo as GitHub writes it in the OIDC subject: owner@owner_id/name@repo_id. Using ids keeps the trust valid across renames."
  default     = "Franklindot04@244808567/cod-to-card@1104061179"
}
