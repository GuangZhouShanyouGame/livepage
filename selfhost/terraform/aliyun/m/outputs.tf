output "site_url" {
  description = "Entry address of the instance."
  value       = module.livepage.site_url
}

output "alb_dns_name" {
  description = "DNS name of the load balancer."
  value       = module.livepage.alb_dns_name
}

output "dns_records" {
  description = "CNAME records to create at your DNS provider."
  value       = module.livepage.dns_records
}

output "app_instance_ids" {
  description = "ECS instance ids running the app container."
  value       = module.livepage.app_instance_ids
}

output "bootstrap_instructions" {
  description = "How to create the first account."
  value       = module.livepage.bootstrap_instructions
}

output "bootstrap_token" {
  description = "Bootstrap token: terraform output -raw bootstrap_token"
  value       = module.livepage.bootstrap_token
  sensitive   = true
}

output "ops_internal_token" {
  description = "Operator token: terraform output -raw ops_internal_token"
  value       = module.livepage.ops_internal_token
  sensitive   = true
}

output "oss_bucket" {
  description = "Name of the OSS bucket holding published files."
  value       = module.livepage.oss_bucket
}
