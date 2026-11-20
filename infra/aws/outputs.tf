output "load_balancer_dns" {
  description = "Point the domain's DNS record here"
  value       = aws_lb.main.dns_name
}

output "ecr_repository" {
  description = "Push the image here: docker push <this>:<image_tag>"
  value       = aws_ecr_repository.app.repository_url
}

output "anchor_bucket" {
  value = aws_s3_bucket.anchors.bucket
}

output "app_secret" {
  description = "Secrets Manager entry holding the database URL and signing secrets"
  value       = aws_secretsmanager_secret.app.name
}
