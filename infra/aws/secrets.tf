# the stripe secrets are created empty. their values are put in with the aws cli
# and never pass through terraform.
locals {
  secret_names = ["database-url", "admin-api-key", "stripe-secret-key", "stripe-webhook-secret"]
}

resource "aws_secretsmanager_secret" "app" {
  for_each = toset(local.secret_names)
  name     = "${local.name}/${each.key}"

  # removed at once on destroy, so nothing waits out a recovery window
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.app["database-url"].id
  secret_string = "postgres://${aws_db_instance.main.username}:${random_password.db.result}@${aws_db_instance.main.address}:${aws_db_instance.main.port}/${aws_db_instance.main.db_name}?sslmode=verify-full"
}

resource "random_password" "admin_api_key" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret_version" "admin_api_key" {
  secret_id     = aws_secretsmanager_secret.app["admin-api-key"].id
  secret_string = random_password.admin_api_key.result
}
