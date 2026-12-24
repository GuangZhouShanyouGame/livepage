# ── Data layer: RDS for MySQL 8.0 and Redis. VPC-only: no public endpoint is created for either ──────
#
# Who may connect: members of the app security group, nobody else. Both services can take a security
# group as their allowlist; the IP allowlist is left at 127.0.0.1 (nothing). That holds in a shared
# vSwitch too, where a CIDR allowlist would admit every neighbour.

# Letters and digits only: the passwords are embedded in DATABASE_URL / REDIS_URL.
# 32 characters with upper, lower and digits satisfies the RDS and Redis password rules.
resource "random_password" "db" {
  length      = 32
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

resource "random_password" "redis" {
  length      = 32
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

locals {
  db_name = "livepage"
  db_user = "livepage"

  # 127.0.0.1 = "no address": the services read it as an empty IP allowlist.
  data_allowed_ips = length(var.data_extra_allowed_cidrs) > 0 ? var.data_extra_allowed_cidrs : ["127.0.0.1"]
}

# ── MySQL ────────────────────────────────────────────────────────────────────

resource "alicloud_db_instance" "main" {
  instance_name            = var.name
  engine                   = "MySQL"
  engine_version           = "8.0"
  category                 = var.db_category
  instance_type            = var.db_instance_type
  instance_storage         = var.db_storage_gb
  db_instance_storage_type = "cloud_essd"
  instance_charge_type     = "Postpaid"

  vpc_id     = local.vpc_id
  vswitch_id = local.app_vswitches[0].id
  zone_id    = local.app_vswitches[0].zone_id

  # Allowlist: the app security group. There is no public connection string unless you add one yourself.
  security_group_ids = [alicloud_security_group.app.id]
  security_ips       = local.data_allowed_ips

  # Server time zone = UTC, like the compose bundle (--default-time-zone=+00:00): one TIMESTAMP column of
  # the schema is written through the session time zone. It is set HERE, at creation (the CreateDBInstance
  # DBTimeZone argument), not as the default_time_zone parameter: new RDS instances default to the region's
  # zone (Asia/Shanghai in mainland regions) and a parameter change only takes effect after a restart.
  # ForceNew: never change it on a live instance. Verify after the first apply: SELECT @@global.time_zone;
  db_time_zone = "+00:00"

  # Encryption at rest is opt-in: RDS only takes a customer KMS key id at creation time.
  encryption_key = var.db_encryption_key_id
  role_arn       = var.db_encryption_role_arn

  deletion_protection = var.deletion_protection

  dynamic "parameters" {
    for_each = var.db_parameters
    content {
      name  = parameters.key
      value = parameters.value
    }
  }

  tags = var.tags

  lifecycle {
    precondition {
      condition     = (var.db_encryption_key_id == null) == (var.db_encryption_role_arn == null)
      error_message = "db_encryption_key_id and db_encryption_role_arn must be set together."
    }
  }
}

resource "alicloud_db_backup_policy" "main" {
  instance_id             = alicloud_db_instance.main.id
  preferred_backup_period = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
  preferred_backup_time   = "18:00Z-19:00Z" # 02:00-03:00 China Standard Time
  backup_retention_period = var.db_backup_retention_days

  # Log backup (point-in-time restore) is not available on the Basic edition.
  enable_backup_log           = var.db_category == "Basic" ? null : true
  log_backup_retention_period = var.db_category == "Basic" ? null : var.db_backup_retention_days
}

# A standard (non-privileged) account that owns one database, as in the compose bundle.
# The app runs its own schema migrations at startup, so it needs DDL on that database: ReadWrite.
#
# DROPPING THIS RESOURCE DROPS THE DATA. RDS deletion protection guards the instance, not the database
# inside it, so what keeps `terraform destroy` away from it is terraform_data.deletion_guard (guard.tf).
# data_base_name, character_set and collation_name are ForceNew in the provider: a change, or a value read
# back in a different spelling, would be planned as "replace" = DROP DATABASE + CREATE. The name is a
# constant of this module; the other two are ignored after creation for exactly that reason.
resource "alicloud_rds_account" "app" {
  db_instance_id      = alicloud_db_instance.main.id
  account_name        = local.db_user
  account_password    = random_password.db.result
  account_type        = "Normal"
  account_description = "livepage-app"
}

resource "alicloud_db_database" "app" {
  instance_id    = alicloud_db_instance.main.id
  data_base_name = local.db_name
  character_set  = "utf8mb4"
  collation_name = "utf8mb4_0900_ai_ci"
  description    = "LivePage"

  lifecycle {
    ignore_changes = [character_set, collation_name]
  }
}

resource "alicloud_db_account_privilege" "app" {
  instance_id  = alicloud_db_instance.main.id
  account_name = alicloud_rds_account.app.account_name
  privilege    = "ReadWrite"
  db_names     = [alicloud_db_database.app.data_base_name]
}

# ── Redis ────────────────────────────────────────────────────────────────────

resource "alicloud_kvstore_instance" "main" {
  db_instance_name = var.name
  instance_type    = "Redis"
  engine_version   = var.redis_engine_version
  instance_class   = var.redis_instance_class
  payment_type     = "PostPaid"

  vswitch_id = local.app_vswitches[0].id
  zone_id    = local.app_vswitches[0].zone_id

  # Password required even inside the VPC; allowlist = the app security group.
  vpc_auth_mode     = "Open"
  password          = random_password.redis.result
  security_group_id = alicloud_security_group.app.id
  security_ips      = local.data_allowed_ips

  backup_period = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
  backup_time   = "19:00Z-20:00Z" # 03:00-04:00 China Standard Time

  instance_release_protection = var.deletion_protection

  tags = var.tags
}
