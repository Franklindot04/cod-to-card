output "app_url" {
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "cluster" {
  value = aws_ecs_cluster.main.name
}

output "service" {
  value = aws_ecs_service.app.name
}

output "secrets" {
  value = "${local.name}/"
}

output "postgres_server" {
  value = aws_db_instance.main.identifier
}

output "github_role_arn" {
  value     = aws_iam_role.github_deploy.arn
  sensitive = true
}

output "admin_api_key" {
  value     = random_password.admin_api_key.result
  sensitive = true
}
