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
