# ── Destroy guard ────────────────────────────────────────────────────────────
#
# Cloud-side protection is not enough on its own: with RDS deletion protection on, `terraform destroy`
# still works its way down the dependency chain (instances, the grant, the DATABASE, the account) and only
# fails when it reaches the protected RDS instance. By then the data is gone.
#
# Terraform's own `prevent_destroy` cannot depend on a variable, so it cannot serve both a production stack
# and a throw-away test stack. This resource does: it depends on everything else, so a destroy has to
# remove it first, and its destroy-time step fails while deletion_protection is true. Terraform stops
# there, before touching any real resource.
#
#   To destroy a stack: set deletion_protection = false, `terraform apply`, then `terraform destroy`.
#
# Limits: a destroy-time provisioner only runs while this resource is still in the configuration. Deleting
# the whole module block and applying, or `terraform destroy -target=...` on a single resource, goes past
# the guard. It needs a shell on the machine that runs Terraform (sh, or cmd on Windows).

resource "terraform_data" "deletion_guard" {
  input = var.deletion_protection

  provisioner "local-exec" {
    when    = destroy
    command = self.input ? "echo \"deletion_protection is true: refusing to destroy this LivePage stack. Nothing has been destroyed. Set deletion_protection = false, run terraform apply, then destroy again.\" && exit 1" : "echo \"deletion_protection is false: destroying this LivePage stack and all of its data.\""
  }

  depends_on = [
    alicloud_alb_listener.http,
    alicloud_alb_listener.https,
    alicloud_alb_listener_acl_attachment.http_only,
    alicloud_alb_listener_additional_certificate_attachment.https,
    alicloud_alb_load_balancer.main,
    alicloud_alb_rule.http_block_internal,
    alicloud_alb_rule.http_to_https,
    alicloud_alb_rule.https_block_internal,
    alicloud_alb_server_group.app,
    alicloud_db_account_privilege.app,
    alicloud_db_backup_policy.main,
    alicloud_db_database.app,
    alicloud_db_instance.main,
    alicloud_instance.app,
    alicloud_kvstore_instance.main,
    alicloud_oss_bucket.objects,
    alicloud_oss_bucket_acl.objects,
    alicloud_oss_bucket_cors.objects,
    alicloud_oss_bucket_public_access_block.objects,
    alicloud_oss_bucket_server_side_encryption.objects,
    alicloud_oss_bucket_versioning.objects,
    alicloud_ram_access_key.app,
    alicloud_ram_user_policy_attachment.app_oss,
    alicloud_rds_account.app,
    alicloud_security_group_rule.app_from_alb,
  ]
}
