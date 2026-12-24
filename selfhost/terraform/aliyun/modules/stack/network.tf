# ── Network: a VPC with two ALB vSwitches and two app vSwitches, or an existing one ──────────────

locals {
  create_network = var.existing_network == null

  vpc_id = local.create_network ? alicloud_vpc.main[0].id : var.existing_network.vpc_id

  # ALB lives in its own vSwitches: the app accepts port 8092 from, and trusts forwarding headers
  # sent by, these CIDRs only (ALB talks to backends from "local IPs" inside its vSwitches).
  # This is a CIDR rule, not a security-group rule, because the app's own TRUSTED_PROXY_CIDRS can only
  # be a CIDR list; the two must describe the same set of senders.
  alb_vswitches = local.create_network ? [
    for i, sw in alicloud_vswitch.alb : { id = sw.id, zone_id = sw.zone_id, cidr = sw.cidr_block }
  ] : var.existing_network.alb_vswitches

  app_vswitches = local.create_network ? [
    for i, sw in alicloud_vswitch.app : { id = sw.id, zone_id = sw.zone_id, cidr = sw.cidr_block }
  ] : var.existing_network.app_vswitches

  alb_cidrs = [for sw in local.alb_vswitches : sw.cidr]
  app_cidrs = [for sw in local.app_vswitches : sw.cidr]
}

resource "alicloud_vpc" "main" {
  count = local.create_network ? 1 : 0

  vpc_name   = var.name
  cidr_block = var.vpc_cidr
  tags       = var.tags

  lifecycle {
    precondition {
      condition     = length(var.zone_ids) == 2 && length(distinct(var.zone_ids)) == 2
      error_message = "zone_ids must list two different zones when the module creates the network."
    }
  }
}

resource "alicloud_vswitch" "alb" {
  count = local.create_network ? 2 : 0

  vpc_id       = alicloud_vpc.main[0].id
  zone_id      = var.zone_ids[count.index]
  cidr_block   = cidrsubnet(var.vpc_cidr, 8, count.index)
  vswitch_name = "${var.name}-alb-${count.index + 1}"
  tags         = var.tags
}

resource "alicloud_vswitch" "app" {
  count = local.create_network ? 2 : 0

  vpc_id       = alicloud_vpc.main[0].id
  zone_id      = var.zone_ids[count.index]
  cidr_block   = cidrsubnet(var.vpc_cidr, 8, 10 + count.index)
  vswitch_name = "${var.name}-app-${count.index + 1}"
  tags         = var.tags
}

# The app instances. No inbound rule from the internet: the only way in is ALB -> 8092.
# Outbound stays at the security group default (allow all): image registry, OSS, OIDC provider.
# Membership of this group is also what admits a machine to the database and to Redis (data.tf).
resource "alicloud_security_group" "app" {
  security_group_name = "${var.name}-app"
  description         = "LivePage app instances: 8092 from the ALB vSwitches only"
  vpc_id              = local.vpc_id
  inner_access_policy = "Drop"
  tags                = var.tags
}

resource "alicloud_security_group_rule" "app_from_alb" {
  count = 2

  security_group_id = alicloud_security_group.app.id
  type              = "ingress"
  ip_protocol       = "tcp"
  nic_type          = "intranet"
  port_range        = "8092/8092"
  cidr_ip           = local.alb_cidrs[count.index]
  policy            = "accept"
  priority          = 1
  description       = "LivePage app port from ALB vSwitch ${count.index + 1}"
}
