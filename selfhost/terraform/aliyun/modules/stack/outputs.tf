output "site_url" {
  description = "Entry address of the instance (console at /app, MCP at /mcp)."
  value       = local.site_url
}

output "alb_dns_name" {
  description = "DNS name of the load balancer. Point the entry domain and the wildcard content domain at it with CNAME records."
  value       = alicloud_alb_load_balancer.main.dns_name
}

output "dns_records" {
  description = "CNAME records to create at your DNS provider."
  value = concat(
    var.entry_domain != null ? [{ name = var.entry_domain, type = "CNAME", value = alicloud_alb_load_balancer.main.dns_name }] : [],
    var.content_base != "" ? [{ name = "*.${var.content_base}", type = "CNAME", value = alicloud_alb_load_balancer.main.dns_name }] : [],
  )
}

output "app_instance_ids" {
  description = "ECS instance ids running the app container. Open a shell with Session Manager; no SSH port is open."
  value       = alicloud_instance.app[*].id
}

output "bootstrap_token" {
  description = "Token of the first-account bootstrap endpoint (empty when bootstrap_enabled = false). You normally do not need it: `livepage-bootstrap` on the instance reads it locally."
  value       = var.bootstrap_enabled ? random_password.bootstrap.result : ""
  sensitive   = true
}

output "ops_internal_token" {
  description = "Token of the operator endpoints /internal/ops/* (empty when ops_enabled = false). Also in /etc/livepage/space.env on the instance."
  value       = var.ops_enabled ? random_password.ops.result : ""
  sensitive   = true
}

output "bootstrap_instructions" {
  description = "How to create the first account."
  value       = <<-EOT
    The bootstrap endpoint only answers on the instance itself (never through the load balancer).

    1. Open a shell on ${alicloud_instance.app[0].id} and become root:
       ECS console > the instance > Connect > Session Manager, then `sudo -i`.
    2. Check that provisioning finished:   cat /var/lib/livepage/provision.status
         ok ...       the container is up and answers its health check
         running ...  still working (first start pulls the image and runs the database migrations)
         failed ...   see /var/log/livepage-init.log and `journalctl -u livepage`; after fixing the
                      cause, run `bash /opt/livepage/provision.sh` again
       A finished `terraform apply` does NOT mean this step succeeded: Terraform does not wait for it.
    3. Create the first user + workspace + API token:
         livepage-bootstrap "<your name>" "<workspace name>"
       The answer contains token.plain (sk-space-...). It is shown once: store it.
    4. Use it: MCP endpoint ${local.site_url}/mcp with header "Authorization: Bearer <token>".
    5. Set bootstrap_enabled = false and run terraform apply: the endpoint is no longer mounted.

    Browser login (${local.site_url}/app) uses your OIDC identity provider instead; see the README.
  EOT
}

output "oss_bucket" {
  description = "Name of the private OSS bucket holding published files."
  value       = alicloud_oss_bucket.objects.bucket
}

output "db_instance_id" {
  description = "RDS instance id (backups and restore are managed in the RDS console)."
  value       = alicloud_db_instance.main.id
}

output "redis_instance_id" {
  description = "Redis instance id."
  value       = alicloud_kvstore_instance.main.id
}

output "vpc_id" {
  description = "VPC the stack runs in."
  value       = local.vpc_id
}

output "region" {
  description = "Region the stack is deployed in (taken from the provider configuration)."
  value       = local.region
}
