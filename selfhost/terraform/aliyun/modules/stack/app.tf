# ── Application: generated secrets, the container environment, and the ECS instances that run it ──────

# 64 / 48 random characters: well above the minimums the app enforces when SITE_URL is not localhost
# (SESSION_SECRET >= 32, BOOTSTRAP_TOKEN / OPS_INTERNAL_TOKEN >= 24).
resource "random_password" "session" {
  length  = 64
  special = false
}

resource "random_password" "bootstrap" {
  length  = 48
  special = false
}

resource "random_password" "ops" {
  length  = 48
  special = false
}

# The region comes from the provider, not from a variable: the OSS endpoint below must be the one of the
# region the bucket is actually created in.
data "alicloud_regions" "current" {
  current = true
}

locals {
  region = data.alicloud_regions.current.regions[0].id
  https  = length(var.certificate_ids) > 0

  # Entry address. Without a domain the ALB DNS name is used over plain HTTP: enough to prove the stack
  # works with an API token (MCP / CLI), but browsers drop the login cookie on non-HTTPS origins, and the
  # token travels in cleartext: that mode is an explicit opt-in restricted to http_only_source_cidrs.
  entry_host = var.entry_domain != null ? var.entry_domain : alicloud_alb_load_balancer.main.dns_name
  site_url   = "${local.https ? "https" : "http"}://${local.entry_host}"

  # The environment `selfhost/compose.yml` gives the container, with the three stateful backends
  # pointed at the managed services created by this module.
  managed_env = {
    SPACE_REGION = "self"
    SITE_URL     = local.site_url

    # Content domain: HTTPS only, so it is switched on only together with certificates.
    CONTENT_BASE  = var.content_base
    CONTENT_LINKS = var.content_base != "" ? "1" : ""

    DATABASE_URL = "mysql://${local.db_user}:${random_password.db.result}@${alicloud_db_instance.main.connection_string}:${alicloud_db_instance.main.port}/${local.db_name}"
    REDIS_URL    = "redis://:${random_password.redis.result}@${alicloud_kvstore_instance.main.connection_domain}:6379/0"

    SESSION_SECRET     = random_password.session.result
    BOOTSTRAP_TOKEN    = var.bootstrap_enabled ? random_password.bootstrap.result : ""
    OPS_INTERNAL_TOKEN = var.ops_enabled ? random_password.ops.result : ""

    # ALB reaches the instances from addresses inside its own vSwitches; only X-Forwarded-For
    # arriving from there is believed.
    TRUSTED_PROXY_CIDRS = join(",", local.alb_cidrs)

    # Object storage: the native OSS backend, over the in-region internal endpoint.
    #
    # Requests and presigned URLs are signed with OSS signature V4 (a self-hosted instance defaults to
    # it; it is written out so that it is visible in the rendered environment). V4 signs the region, so
    # OSS_REGION must be the real region of the bucket in the "oss-<region>" form, and the app refuses
    # to start when OSS_BUCKET is missing or when an oss-*.aliyuncs.com endpoint host does not start
    # with OSS_REGION. All three come from the provider's region and the bucket created here, so they
    # cannot drift apart. V4 presigned URLs live for at most 7 days.
    STORAGE_BACKEND       = "oss"
    OSS_BUCKET            = alicloud_oss_bucket.objects.bucket
    OSS_REGION            = "oss-${local.region}"
    OSS_ENDPOINT          = "https://oss-${local.region}-internal.aliyuncs.com"
    OSS_ACCESS_KEY_ID     = alicloud_ram_access_key.app.id
    OSS_ACCESS_KEY_SECRET = alicloud_ram_access_key.app.secret
    OSS_SIGNATURE_VERSION = "v4"

    # Two notification hooks of the hosted service default to an address inside the vendor's own cluster
    # when NODE_ENV=production (which the image sets). Nothing listens there for a self-hosted instance;
    # switch them off explicitly so the app does not even try.
    KF_REVIEW_PUSH_URL  = "off"
    WXBOT_JOIN_PUSH_URL = "off"
  }

  # Managed keys win: extra_env cannot repoint the database, the storage or the secrets.
  app_env = merge(var.extra_env, local.managed_env)

  # docker --env-file format: one KEY=value per line, taken literally (no quoting, no $ expansion).
  env_file = join("\n", concat([for k in sort(keys(local.app_env)) : "${k}=${local.app_env[k]}"], [""]))

  registry_b64 = var.image_registry == null ? "" : join("\n", [
    base64encode(var.image_registry.server),
    base64encode(var.image_registry.username),
    base64encode(var.image_registry.password),
  ])

  service_unit = file("${path.module}/files/livepage.service")

  # Read by provision.sh and, as EnvironmentFile, by the systemd unit. Not secret.
  docker_bip = "${cidrhost(var.docker_bridge_cidr, 1)}/${split("/", var.docker_bridge_cidr)[1]}"
  provision_env = join("\n", [
    "LIVEPAGE_IMAGE=${var.image}",
    "DOCKER_BIP=${local.docker_bip}",
    "",
  ])

  # The user data is a thin stub: it writes these files and runs files/provision.sh. All logic lives in
  # the plain scripts under files/, which can be linted as they are (shellcheck files/*.sh).
  user_data = templatefile("${path.module}/templates/user-data.sh.tftpl", {
    env_b64            = base64encode(local.env_file)
    provision_env_b64  = base64encode(local.provision_env)
    install_docker_b64 = filebase64("${path.module}/files/install-docker.sh")
    provision_b64      = filebase64("${path.module}/files/provision.sh")
    bootstrap_b64      = filebase64("${path.module}/files/livepage-bootstrap.sh")
    service_b64        = base64encode(local.service_unit)
    registry_b64       = local.registry_b64
  })

  # Does the Docker bridge overlap the network the instance lives in? Plain integer arithmetic on the
  # CIDRs that are known at plan time: the VPC block when the module creates it, the given vSwitch blocks
  # otherwise.
  network_cidrs = local.create_network ? [var.vpc_cidr] : concat(
    [for sw in var.existing_network.alb_vswitches : sw.cidr],
    [for sw in var.existing_network.app_vswitches : sw.cidr],
  )
  cidr_span = {
    for c in distinct(concat([var.docker_bridge_cidr], local.network_cidrs)) : c => {
      first = sum([for i, octet in split(".", cidrhost(c, 0)) : tonumber(octet) * pow(256, 3 - i)])
      size  = pow(2, 32 - tonumber(split("/", c)[1]))
    }
  }
  docker_bridge_overlaps = [
    for c in local.network_cidrs : c
    if local.cidr_span[c].first < local.cidr_span[var.docker_bridge_cidr].first + local.cidr_span[var.docker_bridge_cidr].size
    && local.cidr_span[var.docker_bridge_cidr].first < local.cidr_span[c].first + local.cidr_span[c].size
  ]
}

data "alicloud_images" "alinux3" {
  count = var.ecs_image_id == null ? 1 : 0

  owners       = "system"
  name_regex   = "^aliyun_3_x64_20G_alibase_"
  architecture = "x86_64"
  most_recent  = true
}

# Changes whenever anything the instance is built from changes (image reference, environment, scripts).
# The instances are immutable: a new revision replaces them (new one first, then the old one goes away).
resource "terraform_data" "app_revision" {
  triggers_replace = sha256(local.user_data)

  lifecycle {
    precondition {
      condition     = local.https || length(var.http_only_source_cidrs) > 0
      error_message = "certificate_ids is empty, so the instance would be served over plain HTTP and every API token would cross the internet in cleartext. Either give certificate_ids (and entry_domain), or opt in for a first test by listing the client addresses allowed to connect in http_only_source_cidrs."
    }
    precondition {
      condition     = !local.https || var.entry_domain != null
      error_message = "certificate_ids is set but entry_domain is not: HTTPS needs the domain the first certificate was issued for."
    }
    precondition {
      condition     = var.content_base == "" || length(var.certificate_ids) >= 1
      error_message = "content_base needs HTTPS: the content domain only exists as https://, so certificate_ids must hold a certificate that covers *.<content_base>."
    }
    precondition {
      condition     = (var.content_base == "" || var.entry_domain == null) ? true : (!endswith(var.entry_domain, ".${var.content_base}") && var.entry_domain != var.content_base)
      error_message = "entry_domain must not be inside content_base: pages must not share a site with the console."
    }
    precondition {
      condition     = length(local.docker_bridge_overlaps) == 0
      error_message = "docker_bridge_cidr (${var.docker_bridge_cidr}) overlaps the network the instances run in (${join(", ", local.docker_bridge_overlaps)}): the container bridge would hide that part of the VPC. Pick a docker_bridge_cidr outside the VPC."
    }
    precondition {
      # ECS limit: 32 KB before Base64 encoding.
      condition     = nonsensitive(length(local.user_data)) <= 32768
      error_message = "The instance user data is over the ECS limit of 32 KB. extra_env is the only part that grows: move large values elsewhere."
    }
  }
}

resource "alicloud_instance" "app" {
  count = var.app_instance_count

  instance_name = "${var.name}-app-${count.index + 1}"
  host_name     = "${var.name}-app-${count.index + 1}"
  description   = "LivePage app container (stateless)"

  instance_type        = var.ecs_instance_type
  image_id             = var.ecs_image_id != null ? var.ecs_image_id : data.alicloud_images.alinux3[0].images[0].id
  instance_charge_type = "PostPaid"

  vswitch_id      = local.app_vswitches[count.index % length(local.app_vswitches)].id
  security_groups = [alicloud_security_group.app.id]

  # Outbound only: the security group has no inbound rule for the public address.
  internet_charge_type       = "PayByTraffic"
  internet_max_bandwidth_out = var.ecs_public_ip ? var.ecs_egress_mbps : 0

  system_disk_category  = var.ecs_system_disk_category
  system_disk_size      = var.ecs_system_disk_gb
  system_disk_encrypted = var.ecs_disk_encrypted

  key_name  = var.ecs_key_name
  user_data = base64encode(local.user_data)

  # Instance metadata service: token-based access only. The user data above (container environment,
  # registry credentials) is readable through it by processes on the instance; the hardened mode refuses
  # the token-less requests an attacker can forge through an application. Containers are additionally cut
  # off from the metadata address by a firewall rule (files/livepage.service).
  http_endpoint = "enabled"
  http_tokens   = var.ecs_metadata_hardened ? "required" : "optional"

  tags = var.tags

  lifecycle {
    create_before_destroy = true
    replace_triggered_by  = [terraform_data.app_revision]
    # A newer base image must not rebuild a running instance on its own; it is picked up at the next revision.
    ignore_changes = [image_id]
  }

  # The container runs the schema migrations on start: the database, its account and the grant must exist.
  depends_on = [
    alicloud_db_account_privilege.app,
    alicloud_db_backup_policy.main,
    alicloud_ram_user_policy_attachment.app_oss,
    alicloud_oss_bucket_acl.objects,
    alicloud_security_group_rule.app_from_alb,
  ]
}
