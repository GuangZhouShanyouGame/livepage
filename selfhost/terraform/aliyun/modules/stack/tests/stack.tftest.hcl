# Offline tests: the alicloud provider is mocked, so nothing here talks to Alibaba Cloud and no
# credentials are needed. They check the module's own logic (which resources exist in each mode, how the
# container environment and the instance user data are assembled, the input guards), not the behaviour of
# the real services: a mocked provider accepts anything, so these tests cannot tell whether Alibaba Cloud
# accepts an argument or what it does with it.
#
#   cd modules/stack && terraform init -backend=false && terraform test
#
# ORDER MATTERS at the end of the "apply" runs: all of them share one state, and Terraform destroys it
# when the file is done, with the values of the last apply. The destroy guard (guard.tf) refuses to be
# destroyed while deletion_protection is true, so the LAST apply run must set deletion_protection = false.

mock_provider "alicloud" {
  override_data {
    target = data.alicloud_images.alinux3
    values = {
      images = [{ id = "aliyun_3_x64_20G_alibase_mock.vhd" }]
    }
  }
  override_data {
    target = data.alicloud_regions.current
    values = {
      regions = [{ id = "cn-hangzhou", region_id = "cn-hangzhou", local_name = "mock" }]
    }
  }
}

variables {
  zone_ids = ["cn-hangzhou-j", "cn-hangzhou-k"]
  image    = "registry.example.com/livepage/space:1.0.0"
}

# ── Applies against the mocked provider ──────────────────────────────────────

run "http_only_first_test" {
  command = apply

  variables {
    http_only_source_cidrs = ["203.0.113.7/32", "198.51.100.0/24"]
  }

  assert {
    condition     = startswith(output.site_url, "http://")
    error_message = "without certificates the entry address must be plain HTTP"
  }
  assert {
    condition     = length(alicloud_alb_listener.https) == 0 && length(alicloud_alb_rule.http_to_https) == 0
    error_message = "no HTTPS listener and no redirect without certificates"
  }
  assert {
    condition     = length(alicloud_alb_acl.http_only) == 1 && length(alicloud_alb_listener_acl_attachment.http_only) == 1 && alicloud_alb_listener_acl_attachment.http_only[0].acl_type == "White"
    error_message = "plain HTTP is only served to the allowed client CIDRs (whitelist ACL on the listener)"
  }
  assert {
    condition     = toset([for e in alicloud_alb_acl_entry_attachment.http_only[0].entries : e.entry]) == toset(["203.0.113.7/32", "198.51.100.0/24"])
    error_message = "the ACL holds exactly http_only_source_cidrs"
  }
  assert {
    condition     = alicloud_alb_load_balancer.main.load_balancer_edition == "Standard"
    error_message = "default ALB edition must be one that supports fixed-response rules"
  }
  assert {
    condition     = one(one(alicloud_alb_rule.http_block_internal.rule_actions).fixed_response_config).http_code == "404" && toset(one(one(alicloud_alb_rule.http_block_internal.rule_conditions).path_config).values) == toset(["/internal", "/internal/*"])
    error_message = "/internal and /internal/* are answered with a fixed 404 on the HTTP listener"
  }
  assert {
    condition     = one(alicloud_alb_listener.http.x_forwarded_for_config).x_forwarded_for_enabled && one(alicloud_alb_listener.http.x_forwarded_for_config).x_forwarded_for_processing_mode == "append"
    error_message = "X-Forwarded-For is switched on explicitly (append) on the HTTP listener"
  }
  assert {
    condition     = length(alicloud_vswitch.alb) == 2 && length(alicloud_vswitch.app) == 2 && length(alicloud_instance.app) == 1
    error_message = "default network is two ALB vSwitches + two app vSwitches, one app instance"
  }
  assert {
    condition     = alltrue([for r in alicloud_security_group_rule.app_from_alb : r.nic_type == "intranet" && r.port_range == "8092/8092"])
    error_message = "the only inbound rule is 8092 from the ALB vSwitches"
  }
  assert {
    condition     = alicloud_instance.app[0].image_id == "aliyun_3_x64_20G_alibase_mock.vhd"
    error_message = "default ECS image comes from the Alibaba Cloud Linux 3 lookup"
  }
  assert {
    condition     = alicloud_instance.app[0].http_tokens == "required" && alicloud_instance.app[0].http_endpoint == "enabled"
    error_message = "instance metadata is token-only (hardened mode) by default"
  }
  assert {
    condition     = nonsensitive(local.managed_env.SPACE_REGION) == "self" && nonsensitive(local.managed_env.STORAGE_BACKEND) == "oss"
    error_message = "the container runs as SPACE_REGION=self on the OSS backend"
  }
  assert {
    condition     = nonsensitive(local.managed_env.TRUSTED_PROXY_CIDRS) == "10.80.0.0/24,10.80.1.0/24"
    error_message = "forwarding headers are trusted from the two ALB vSwitches only"
  }
  assert {
    condition     = output.region == "cn-hangzhou" && nonsensitive(local.managed_env.OSS_ENDPOINT) == "https://oss-cn-hangzhou-internal.aliyuncs.com" && nonsensitive(local.managed_env.OSS_REGION) == "oss-cn-hangzhou"
    error_message = "OSS is reached through the internal endpoint of the provider's region"
  }
  assert {
    # The app refuses to start in self-hosted mode when the bucket is missing or when an
    # oss-*.aliyuncs.com endpoint host does not start with OSS_REGION ("-internal" suffix passes).
    condition     = nonsensitive(local.app_env.OSS_SIGNATURE_VERSION) == "v4" && nonsensitive(local.app_env.OSS_BUCKET) == alicloud_oss_bucket.objects.bucket && nonsensitive(local.app_env.OSS_BUCKET) != "" && startswith(trimprefix(nonsensitive(local.app_env.OSS_ENDPOINT), "https://"), "${nonsensitive(local.app_env.OSS_REGION)}-")
    error_message = "OSS signature V4 with a bucket, region and endpoint that agree (the app's start-up check)"
  }
  assert {
    condition     = strcontains(nonsensitive(local.env_file), "OSS_SIGNATURE_VERSION=v4\n") && strcontains(nonsensitive(local.env_file), "OSS_REGION=oss-cn-hangzhou\n")
    error_message = "the signature version and the signed region reach the rendered env file"
  }
  assert {
    condition     = nonsensitive(local.managed_env.CONTENT_BASE) == "" && nonsensitive(local.managed_env.CONTENT_LINKS) == ""
    error_message = "content domain stays off without HTTPS"
  }
  assert {
    condition     = nonsensitive(length(local.managed_env.SESSION_SECRET)) >= 32 && nonsensitive(length(local.managed_env.BOOTSTRAP_TOKEN)) >= 24 && nonsensitive(length(local.managed_env.OPS_INTERNAL_TOKEN)) >= 24
    error_message = "generated secrets meet the minimum lengths the app enforces"
  }
  assert {
    condition     = alicloud_db_instance.main.deletion_protection && alicloud_kvstore_instance.main.instance_release_protection && alicloud_alb_load_balancer.main.deletion_protection_enabled && !alicloud_oss_bucket.objects.force_destroy && terraform_data.deletion_guard.input
    error_message = "data protection is on by default, including the destroy guard"
  }
  assert {
    condition     = toset(alicloud_db_instance.main.security_group_ids) == toset([alicloud_security_group.app.id]) && toset(alicloud_db_instance.main.security_ips) == toset(["127.0.0.1"])
    error_message = "the database admits the app security group and no IP range"
  }
  assert {
    condition     = alicloud_kvstore_instance.main.security_group_id == alicloud_security_group.app.id && toset(alicloud_kvstore_instance.main.security_ips) == toset(["127.0.0.1"])
    error_message = "Redis admits the app security group and no IP range"
  }
  assert {
    condition     = alicloud_db_instance.main.db_time_zone == "+00:00" && length(alicloud_db_instance.main.parameters) == 0
    error_message = "the database time zone is UTC from creation, not a parameter that needs a restart"
  }
  assert {
    condition     = alicloud_db_instance.main.category == "Basic" && alicloud_db_instance.main.instance_type == "mysql.n2.medium.1"
    error_message = "default database: Basic edition, 2 vCPU / 4 GiB"
  }
  assert {
    condition     = length(alicloud_oss_bucket_versioning.objects) == 1 && length(alicloud_oss_bucket.objects.lifecycle_rule) == 2
    error_message = "versioning is on by default, with a rule that expires old versions and stale delete markers"
  }

  # ── The instance user data, as rendered ────────────────────────────────────
  assert {
    condition     = startswith(nonsensitive(local.user_data), "#!/bin/bash\n") && endswith(nonsensitive(local.user_data), "exec bash /opt/livepage/provision.sh\n")
    error_message = "the user data is a bash script that hands over to provision.sh"
  }
  assert {
    condition     = nonsensitive(length(local.user_data)) < 32768
    error_message = "the user data stays under the ECS limit (32 KB before Base64)"
  }
  assert {
    condition     = nonsensitive(strcontains(local.user_data, base64encode(local.env_file))) && nonsensitive(strcontains(local.user_data, base64encode(local.provision_env)))
    error_message = "the user data carries the container environment and the provisioning config"
  }
  assert {
    condition     = nonsensitive(strcontains(local.user_data, filebase64("files/provision.sh"))) && nonsensitive(strcontains(local.user_data, filebase64("files/install-docker.sh"))) && nonsensitive(strcontains(local.user_data, filebase64("files/livepage.service"))) && nonsensitive(strcontains(local.user_data, filebase64("files/livepage-bootstrap.sh")))
    error_message = "the user data carries the four files of files/ unchanged"
  }
  assert {
    condition     = !nonsensitive(strcontains(local.user_data, "$${")) && !nonsensitive(strcontains(local.user_data, "%%{"))
    error_message = "no template placeholder is left unrendered"
  }
  assert {
    condition     = nonsensitive(strcontains(local.user_data, "rm -f /etc/livepage/registry\n")) && !nonsensitive(strcontains(local.user_data, "registry.tmp"))
    error_message = "without image_registry no registry credentials are written"
  }
  assert {
    condition     = local.provision_env == "LIVEPAGE_IMAGE=registry.example.com/livepage/space:1.0.0\nDOCKER_BIP=192.168.200.1/24\n"
    error_message = "provisioning config: the image reference and the Docker bridge address"
  }
  assert {
    condition     = nonsensitive(strcontains(local.env_file, "\nSPACE_REGION=self\n")) && nonsensitive(strcontains(local.env_file, "\nKF_REVIEW_PUSH_URL=off\n")) && nonsensitive(startswith(local.env_file, "BOOTSTRAP_TOKEN=")) && nonsensitive(endswith(local.env_file, "\n"))
    error_message = "the env file is KEY=value lines, sorted, newline-terminated"
  }
  assert {
    condition     = strcontains(local.service_unit, "--pull never") && !strcontains(local.service_unit, "docker pull") && strcontains(local.service_unit, "-d 100.100.100.200/32 -j DROP")
    error_message = "the unit never pulls (a restart cannot change the running image) and cuts containers off from the metadata service"
  }
}

run "https_with_content_domain" {
  command = apply

  variables {
    entry_domain    = "livepage.example.com"
    content_base    = "pages.example.com"
    certificate_ids = ["11111111-cn-hangzhou", "22222222-cn-hangzhou"]
    extra_env = {
      OIDC_ISSUER  = "https://sso.example.com/realms/company"
      SPACE_REGION = "cn" # must not win over the managed value
      # None of the storage keys can be repointed either:
      OSS_BUCKET            = "someone-elses-bucket"
      OSS_REGION            = "oss-cn-shenzhen"
      OSS_SIGNATURE_VERSION = "v1"
    }
    image_registry = {
      server   = "registry.example.com"
      username = "puller"
      password = "dev-only-set-registry-password"
    }
    bootstrap_enabled = false
    ops_enabled       = false
    db_category       = "HighAvailability"
    db_instance_type  = "mysql.n2.medium.2c"
    oss_versioning    = false

    db_encryption_key_id   = "key-example"
    db_encryption_role_arn = "acs:ram::1234567890123456:role/aliyunrdsinstanceencryptiondefaultrole"

    ecs_metadata_hardened    = false
    data_extra_allowed_cidrs = ["10.80.200.5/32"]
  }

  assert {
    condition     = output.site_url == "https://livepage.example.com"
    error_message = "entry address is https://<entry_domain>"
  }
  assert {
    condition     = length(alicloud_alb_listener.https) == 1 && length(alicloud_alb_rule.http_to_https) == 1 && length(alicloud_alb_rule.https_block_internal) == 1
    error_message = "HTTPS listener, HTTP redirect and the /internal block exist"
  }
  assert {
    condition     = length(alicloud_alb_acl.http_only) == 0 && length(alicloud_alb_listener_acl_attachment.http_only) == 0
    error_message = "no client allowlist once HTTPS is on"
  }
  assert {
    condition     = alicloud_alb_listener.https[0].security_policy_id == "tls_cipher_policy_1_2_strict_with_1_3"
    error_message = "default TLS policy: 1.2 + 1.3, forward-secret key exchange only"
  }
  assert {
    condition     = one(alicloud_alb_listener.https[0].x_forwarded_for_config).x_forwarded_for_enabled && one(alicloud_alb_listener.https[0].x_forwarded_for_config).x_forwarded_for_processing_mode == "append"
    error_message = "X-Forwarded-For is switched on explicitly (append) on the HTTPS listener"
  }
  assert {
    condition     = one(one(alicloud_alb_rule.https_block_internal[0].rule_actions).fixed_response_config).http_code == "404" && one(one(alicloud_alb_rule.http_to_https[0].rule_actions).redirect_config).protocol == "HTTPS"
    error_message = "HTTPS listener blocks /internal with a 404; HTTP redirects to HTTPS"
  }
  assert {
    condition     = keys(alicloud_alb_listener_additional_certificate_attachment.https) == ["22222222-cn-hangzhou"]
    error_message = "the second certificate is attached as an additional certificate"
  }
  assert {
    condition     = length(output.dns_records) == 2
    error_message = "two CNAME records: entry domain and wildcard content domain"
  }
  assert {
    condition     = nonsensitive(local.app_env.SPACE_REGION) == "self" && nonsensitive(local.app_env.OIDC_ISSUER) == "https://sso.example.com/realms/company"
    error_message = "extra_env is passed through but cannot override managed variables"
  }
  assert {
    condition     = nonsensitive(local.app_env.OSS_BUCKET) == alicloud_oss_bucket.objects.bucket && nonsensitive(local.app_env.OSS_REGION) == "oss-cn-hangzhou" && nonsensitive(local.app_env.OSS_SIGNATURE_VERSION) == "v4"
    error_message = "extra_env cannot repoint the bucket, its region or the OSS signature version"
  }
  assert {
    condition     = nonsensitive(local.app_env.CONTENT_BASE) == "pages.example.com" && nonsensitive(local.app_env.CONTENT_LINKS) == "1"
    error_message = "content domain is switched on together with HTTPS"
  }
  assert {
    condition     = nonsensitive(local.app_env.BOOTSTRAP_TOKEN) == "" && output.bootstrap_token == ""
    error_message = "bootstrap_enabled = false empties the token (the route is then not mounted)"
  }
  assert {
    condition     = nonsensitive(local.app_env.OPS_INTERNAL_TOKEN) == "" && output.ops_internal_token == "" && nonsensitive(strcontains(local.env_file, "\nOPS_INTERNAL_TOKEN=\n"))
    error_message = "ops_enabled = false empties the operator token"
  }
  assert {
    condition     = nonsensitive(strcontains(local.user_data, "cat >/etc/livepage/registry.tmp <<'LIVEPAGE_EOF'\n${base64encode("registry.example.com")}\n${base64encode("puller")}\n${base64encode("dev-only-set-registry-password")}\nLIVEPAGE_EOF\n")) && !nonsensitive(strcontains(local.user_data, "dev-only-set-registry-password"))
    error_message = "image_registry is written as three base64 lines for provision.sh, never in clear"
  }
  assert {
    condition     = alicloud_db_instance.main.category == "HighAvailability" && alicloud_db_backup_policy.main.enable_backup_log && alicloud_db_backup_policy.main.log_backup_retention_period == 7
    error_message = "HighAvailability edition: log backup (point-in-time restore) is on"
  }
  assert {
    condition     = alicloud_db_instance.main.encryption_key == "key-example" && alicloud_db_instance.main.role_arn == "acs:ram::1234567890123456:role/aliyunrdsinstanceencryptiondefaultrole"
    error_message = "the KMS key and its role reach the RDS instance"
  }
  assert {
    condition     = length(alicloud_oss_bucket_versioning.objects) == 0 && length(alicloud_oss_bucket.objects.lifecycle_rule) == 1
    error_message = "oss_versioning = false: no versioning resource and no old-version rule"
  }
  assert {
    condition     = alicloud_instance.app[0].http_tokens == "optional"
    error_message = "ecs_metadata_hardened = false relaxes the metadata mode"
  }
  assert {
    condition     = toset(alicloud_db_instance.main.security_ips) == toset(["10.80.200.5/32"]) && toset(alicloud_kvstore_instance.main.security_ips) == toset(["10.80.200.5/32"])
    error_message = "data_extra_allowed_cidrs is added to both allowlists"
  }
}

# Keep this one the LAST apply run (see the header): it switches deletion_protection off.
run "existing_network_and_relaxed_protection" {
  command = apply

  variables {
    zone_ids = []
    existing_network = {
      vpc_id = "vpc-existing"
      alb_vswitches = [
        { id = "vsw-alb-a", zone_id = "cn-hangzhou-j", cidr = "172.20.0.0/24" },
        { id = "vsw-alb-b", zone_id = "cn-hangzhou-k", cidr = "172.20.1.0/24" },
      ]
      app_vswitches = [
        { id = "vsw-app-a", zone_id = "cn-hangzhou-j", cidr = "172.20.10.0/24" },
      ]
    }
    http_only_source_cidrs = ["0.0.0.0/0"]
    app_instance_count     = 2
    deletion_protection    = false
    ecs_image_id           = "m-custom"
    docker_bridge_cidr     = "172.17.0.0/16" # does not overlap 172.20.x: allowed
  }

  assert {
    condition     = length(alicloud_vpc.main) == 0 && length(alicloud_vswitch.alb) == 0 && length(alicloud_vswitch.app) == 0
    error_message = "no network is created when an existing one is given"
  }
  assert {
    condition     = alicloud_alb_load_balancer.main.vpc_id == "vpc-existing" && alicloud_db_instance.main.vswitch_id == "vsw-app-a"
    error_message = "resources land in the existing VPC / vSwitches"
  }
  assert {
    condition     = nonsensitive(local.managed_env.TRUSTED_PROXY_CIDRS) == "172.20.0.0/24,172.20.1.0/24"
    error_message = "trusted proxy CIDRs follow the existing ALB vSwitches"
  }
  assert {
    condition     = toset(alicloud_db_instance.main.security_ips) == toset(["127.0.0.1"]) && toset(alicloud_kvstore_instance.main.security_ips) == toset(["127.0.0.1"])
    error_message = "in a shared network the data services still admit the app security group only, not the vSwitch CIDR"
  }
  assert {
    condition     = length(alicloud_instance.app) == 2 && length(alicloud_alb_server_group.app.servers) == 2 && alicloud_instance.app[1].image_id == "m-custom"
    error_message = "two instances, both registered in the server group, on the custom image"
  }
  assert {
    condition     = length(alicloud_alb_acl.http_only) == 0
    error_message = "0.0.0.0/0 is the explicit way to leave plain HTTP open: no ACL"
  }
  assert {
    condition     = local.docker_bip == "172.17.0.1/16"
    error_message = "the bridge address is the first host of docker_bridge_cidr"
  }
  assert {
    condition     = !alicloud_db_instance.main.deletion_protection && alicloud_oss_bucket.objects.force_destroy && !terraform_data.deletion_guard.input
    error_message = "deletion_protection = false relaxes the data protection and opens the destroy guard"
  }
}

# ── Input guards: each of these must be refused at plan time ─────────────────

run "plain_http_must_be_opted_into" {
  command = plan

  expect_failures = [terraform_data.app_revision]
}

run "content_domain_requires_https" {
  command = plan

  variables {
    entry_domain           = "livepage.example.com"
    content_base           = "pages.example.com"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [terraform_data.app_revision]
}

run "certificate_requires_entry_domain" {
  command = plan

  variables {
    certificate_ids = ["11111111-cn-hangzhou"]
  }

  expect_failures = [terraform_data.app_revision]
}

run "entry_domain_must_not_be_inside_content_base" {
  command = plan

  variables {
    entry_domain    = "console.pages.example.com"
    content_base    = "pages.example.com"
    certificate_ids = ["11111111-cn-hangzhou"]
  }

  expect_failures = [terraform_data.app_revision]
}

run "zone_ids_required_for_new_network" {
  command = plan

  variables {
    zone_ids               = ["cn-hangzhou-j"]
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [alicloud_vpc.main]
}

run "basic_alb_edition_is_refused" {
  command = plan

  variables {
    alb_edition            = "Basic"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [var.alb_edition]
}

run "docker_bridge_must_not_overlap_the_new_vpc" {
  command = plan

  variables {
    vpc_cidr               = "192.168.0.0/16"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [terraform_data.app_revision]
}

run "docker_bridge_must_not_overlap_an_existing_vswitch" {
  command = plan

  variables {
    zone_ids = []
    existing_network = {
      vpc_id = "vpc-existing"
      alb_vswitches = [
        { id = "vsw-alb-a", zone_id = "cn-hangzhou-j", cidr = "172.16.0.0/24" },
        { id = "vsw-alb-b", zone_id = "cn-hangzhou-k", cidr = "172.17.5.0/24" },
      ]
      app_vswitches = [
        { id = "vsw-app-a", zone_id = "cn-hangzhou-j", cidr = "172.16.10.0/24" },
      ]
    }
    docker_bridge_cidr     = "172.17.0.0/16"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [terraform_data.app_revision]
}

run "kms_key_needs_its_role" {
  command = plan

  variables {
    db_encryption_key_id   = "key-example"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [alicloud_db_instance.main]
}

run "time_zone_is_not_a_parameter" {
  command = plan

  variables {
    db_parameters          = { default_time_zone = "+8:00" }
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [var.db_parameters]
}

run "data_allowlist_cannot_be_the_whole_internet" {
  command = plan

  variables {
    data_extra_allowed_cidrs = ["0.0.0.0/0"]
    http_only_source_cidrs   = ["203.0.113.7/32"]
  }

  expect_failures = [var.data_extra_allowed_cidrs]
}

run "image_reference_is_validated" {
  command = plan

  variables {
    image                  = "registry.example.com/livepage/space:1.0.0; reboot"
    http_only_source_cidrs = ["203.0.113.7/32"]
  }

  expect_failures = [var.image]
}
