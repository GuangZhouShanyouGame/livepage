# ── Load balancer: internet-facing ALB, TLS terminated here, plain HTTP to the instances on 8092 ──────
#
# What the app needs from the proxy in front of it (see the self-hosted README, "反向代理"):
#   - Host passed through unchanged (ALB does not rewrite it): the app tells the entry domain from the
#     per-workspace content domains by Host;
#   - the real client address appended to X-Forwarded-For. This is also what keeps /internal/* closed if
#     the rule below were ever missing: the app only serves /internal/* to a request WITHOUT forwarding
#     headers. So the header is switched on explicitly on both listeners, not left to the ALB default;
#   - /internal/* refused from outside: answered here with a fixed 404, on both listeners. Fixed responses
#     need the Standard edition (the Basic edition does not have them), which is why var.alb_edition
#     refuses Basic.

resource "alicloud_alb_load_balancer" "main" {
  load_balancer_name     = var.name
  load_balancer_edition  = var.alb_edition
  address_type           = "Internet"
  address_allocated_mode = "Fixed"
  vpc_id                 = local.vpc_id

  load_balancer_billing_config {
    pay_type = "PayAsYouGo"
  }

  dynamic "zone_mappings" {
    for_each = local.alb_vswitches
    content {
      vswitch_id = zone_mappings.value.id
      zone_id    = zone_mappings.value.zone_id
    }
  }

  deletion_protection_enabled = var.deletion_protection

  tags = var.tags
}

resource "alicloud_alb_server_group" "app" {
  server_group_name = "${var.name}-app"
  server_group_type = "Instance"
  protocol          = "HTTP"
  vpc_id            = local.vpc_id

  health_check_config {
    health_check_enabled      = true
    health_check_protocol     = "HTTP"
    health_check_method       = "GET"
    health_check_path         = "/healthz"
    health_check_codes        = ["http_2xx"]
    health_check_http_version = "HTTP1.1"
    health_check_connect_port = 8092
    health_check_interval     = 5
    health_check_timeout      = 3
    healthy_threshold         = 2
    unhealthy_threshold       = 3
  }

  sticky_session_config {
    sticky_session_enabled = false
  }

  dynamic "servers" {
    for_each = alicloud_instance.app
    content {
      server_type = "Ecs"
      server_id   = servers.value.id
      port        = 8092
      weight      = 100
      description = servers.value.instance_name
    }
  }

  tags = var.tags
}

# ── HTTPS (when certificates are given) ──────────────────────────────────────

resource "alicloud_alb_listener" "https" {
  count = local.https ? 1 : 0

  load_balancer_id     = alicloud_alb_load_balancer.main.id
  listener_protocol    = "HTTPS"
  listener_port        = 443
  listener_description = "${var.name}-https"
  security_policy_id   = var.alb_tls_security_policy
  idle_timeout         = var.alb_idle_timeout
  request_timeout      = var.alb_request_timeout

  certificates {
    certificate_id = var.certificate_ids[0]
  }

  # Always append the client address to X-Forwarded-For (see the header of this file).
  x_forwarded_for_config {
    x_forwarded_for_enabled         = true
    x_forwarded_for_processing_mode = "append"
  }

  default_actions {
    type = "ForwardGroup"
    forward_group_config {
      server_group_tuples {
        server_group_id = alicloud_alb_server_group.app.id
      }
    }
  }
}

resource "alicloud_alb_listener_additional_certificate_attachment" "https" {
  for_each = local.https ? toset(slice(var.certificate_ids, 1, length(var.certificate_ids))) : toset([])

  listener_id    = alicloud_alb_listener.https[0].id
  certificate_id = each.value
}

resource "alicloud_alb_rule" "https_block_internal" {
  count = local.https ? 1 : 0

  listener_id = alicloud_alb_listener.https[0].id
  rule_name   = "${var.name}-block-internal"
  priority    = 1

  rule_conditions {
    type = "Path"
    path_config {
      values = ["/internal", "/internal/*"]
    }
  }

  rule_actions {
    order = 1
    type  = "FixedResponse"
    fixed_response_config {
      http_code    = "404"
      content_type = "text/plain"
      content      = "Not Found"
    }
  }
}

# ── HTTP: redirect to HTTPS, or serve directly when there is no certificate yet ──────
#
# Serving directly is the opt-in "first test" mode: tokens cross the network in cleartext, so the listener
# only accepts the client CIDRs in var.http_only_source_cidrs (an ALB access control list in whitelist
# mode). ["0.0.0.0/0"] means "I really want it open": no list is attached then.

locals {
  http_only_acl = !local.https && length(var.http_only_source_cidrs) > 0 && !contains(var.http_only_source_cidrs, "0.0.0.0/0")
}

resource "alicloud_alb_acl" "http_only" {
  count = local.http_only_acl ? 1 : 0

  acl_name = "${var.name}-http-only"
  tags     = var.tags
}

resource "alicloud_alb_acl_entry_attachment" "http_only" {
  count = local.http_only_acl ? 1 : 0

  acl_id = alicloud_alb_acl.http_only[0].id

  dynamic "entries" {
    for_each = toset(var.http_only_source_cidrs)
    content {
      entry       = entries.value
      description = "allowed-client"
    }
  }
}

resource "alicloud_alb_listener_acl_attachment" "http_only" {
  count = local.http_only_acl ? 1 : 0

  listener_id = alicloud_alb_listener.http.id
  acl_id      = alicloud_alb_acl.http_only[0].id
  acl_type    = "White"

  # Attach the list only once it has its entries.
  depends_on = [alicloud_alb_acl_entry_attachment.http_only]
}

resource "alicloud_alb_listener" "http" {
  load_balancer_id     = alicloud_alb_load_balancer.main.id
  listener_protocol    = "HTTP"
  listener_port        = 80
  listener_description = "${var.name}-http"
  idle_timeout         = var.alb_idle_timeout
  request_timeout      = var.alb_request_timeout

  # Always append the client address to X-Forwarded-For (see the header of this file).
  x_forwarded_for_config {
    x_forwarded_for_enabled         = true
    x_forwarded_for_processing_mode = "append"
  }

  default_actions {
    type = "ForwardGroup"
    forward_group_config {
      server_group_tuples {
        server_group_id = alicloud_alb_server_group.app.id
      }
    }
  }
}

resource "alicloud_alb_rule" "http_block_internal" {
  listener_id = alicloud_alb_listener.http.id
  rule_name   = "${var.name}-http-block-internal"
  priority    = 1

  rule_conditions {
    type = "Path"
    path_config {
      values = ["/internal", "/internal/*"]
    }
  }

  rule_actions {
    order = 1
    type  = "FixedResponse"
    fixed_response_config {
      http_code    = "404"
      content_type = "text/plain"
      content      = "Not Found"
    }
  }
}

resource "alicloud_alb_rule" "http_to_https" {
  count = local.https ? 1 : 0

  listener_id = alicloud_alb_listener.http.id
  rule_name   = "${var.name}-http-to-https"
  priority    = 10

  rule_conditions {
    type = "Path"
    path_config {
      values = ["/*"]
    }
  }

  rule_actions {
    order = 1
    type  = "Redirect"
    redirect_config {
      protocol  = "HTTPS"
      port      = "443"
      http_code = "301"
    }
  }
}
