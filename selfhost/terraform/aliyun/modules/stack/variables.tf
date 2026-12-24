# ── Identity ─────────────────────────────────────────────────────────────────

variable "name" {
  description = "Prefix for every resource name. Lowercase letters, digits and hyphens; starts with a letter."
  type        = string
  default     = "livepage"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.name))
    error_message = "name must be 2-21 characters: lowercase letters, digits and hyphens, starting with a letter."
  }
}

variable "tags" {
  description = "Tags added to every resource that supports them."
  type        = map(string)
  default     = {}
}

# ── Application ──────────────────────────────────────────────────────────────

variable "image" {
  description = "Container image reference of LivePage (the image built from the product Dockerfile, target `runner`; see the README for how to build and push it), e.g. registry.example.com/livepage/space:1.2.3 or, better, registry.example.com/livepage/space@sha256:<digest>. The instance pulls it once when it is created and never again, so a re-pushed tag is not picked up until the instance is replaced; a digest also makes that replacement reproducible. Its CPU architecture must match ecs_instance_type."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._/:@-]*$", var.image))
    error_message = "image must be an image reference made of letters, digits and . _ / : @ - only."
  }
}

variable "image_registry" {
  description = "Credentials for a private registry. Leave null for a public image. They end up in the Terraform state, in the instance user data and on the instance disk (root-only), so use a pull-only account of that registry, not a personal one."
  type = object({
    server   = string
    username = string
    password = string
  })
  default   = null
  sensitive = true
}

variable "entry_domain" {
  description = "Entry domain (console, MCP, uploads), e.g. livepage.example.com. Null = use the ALB DNS name over plain HTTP, which also needs http_only_source_cidrs (first test only: browser login needs HTTPS)."
  type        = string
  default     = null
}

variable "content_base" {
  description = "Content domain suffix: each workspace's pages are served on https://<workspace>.<content_base>. Must be a different site from entry_domain and needs a wildcard certificate in certificate_ids. Empty = pages are served from the entry domain inside a sandboxed iframe."
  type        = string
  default     = ""
}

variable "certificate_ids" {
  description = "Certificate ids from Alibaba Cloud Certificate Management Service, in the form <certificate id>-<region> (e.g. 12345678-cn-hangzhou). The first one is the default certificate of the HTTPS listener (entry domain); the rest are attached as additional certificates (e.g. the wildcard certificate of content_base). Empty = HTTP only, which is refused unless http_only_source_cidrs is set."
  type        = list(string)
  default     = []
}

variable "http_only_source_cidrs" {
  description = "Opt-in for running without certificates. Plain HTTP carries the API token of every request in cleartext, so with certificate_ids empty the module refuses to plan until this lists the client CIDRs allowed to reach the load balancer (your office or VPN egress addresses, e.g. [\"203.0.113.7/32\"]); everyone else is rejected by an ALB access control list. [\"0.0.0.0/0\"] opens plain HTTP to the whole internet: only for a throw-away stack with no real content. Ignored once certificate_ids is set."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.http_only_source_cidrs : can(cidrhost(c, 0)) && can(regex("^[0-9.]+/[0-9]+$", c))])
    error_message = "http_only_source_cidrs must be IPv4 CIDR blocks, e.g. 203.0.113.7/32."
  }
}

variable "extra_env" {
  description = "Extra environment variables passed to the container as-is: OIDC_ISSUER / OIDC_CLIENT_ID / OIDC_CLIENT_SECRET, SPACE_ARCHIVE_IMPORT, AI_GATEWAY_BASE, ... (see the self-hosted README). Variables this module manages itself cannot be overridden here. Values must be single-line. They are stored like the generated secrets: Terraform state, instance user data, a root-only file on the instance."
  type        = map(string)
  default     = {}
  sensitive   = true

  validation {
    condition     = alltrue([for k, v in var.extra_env : can(regex("^[A-Za-z_][A-Za-z0-9_]*$", k)) && !can(regex("[\\r\\n]", v))])
    error_message = "extra_env keys must be valid environment variable names and values must not contain line breaks."
  }
}

variable "bootstrap_enabled" {
  description = "Keep the first-account bootstrap endpoint (/internal/bootstrap, reachable only from the instance itself) mounted. Set to false once the first account exists: the token becomes empty and the route disappears."
  type        = bool
  default     = true
}

variable "ops_enabled" {
  description = "Keep the operator endpoints (/internal/ops/*: list abuse reports, take down, restore; reachable only from the instance itself) mounted."
  type        = bool
  default     = true
}

# ── Network ──────────────────────────────────────────────────────────────────

variable "zone_ids" {
  description = "Two zones of the region, e.g. [\"cn-hangzhou-j\", \"cn-hangzhou-k\"]. ALB needs two zones; ECS, RDS and Redis are placed in the first one. Pick zones where the chosen ECS / RDS / Redis instance types are on sale. Ignored when existing_network is set."
  type        = list(string)
  default     = []
}

variable "vpc_cidr" {
  description = "CIDR block of the VPC this module creates (a /16). Ignored when existing_network is set."
  type        = string
  default     = "10.80.0.0/16"
}

variable "existing_network" {
  description = "Deploy into an existing VPC instead of creating one. alb_vswitches: exactly two vSwitches in different zones, DEDICATED to this load balancer. Anything else that has an address in them can open the app port 8092 directly, skipping TLS and the /internal block, and can forge the client address the app sees (the app trusts X-Forwarded-For from their whole CIDR); if you cannot dedicate two vSwitches, let the module create the network. app_vswitches: one or more vSwitches for ECS, RDS and Redis. Sharing these is safe as far as this module goes: the database and Redis only admit members of the app security group, not the vSwitch CIDR. They need outbound internet access (public IP per instance, or your own NAT gateway with ecs_public_ip = false). None of the CIDRs may overlap docker_bridge_cidr."
  type = object({
    vpc_id        = string
    alb_vswitches = list(object({ id = string, zone_id = string, cidr = string }))
    app_vswitches = list(object({ id = string, zone_id = string, cidr = string }))
  })
  default = null

  validation {
    condition     = var.existing_network == null ? true : length(var.existing_network.alb_vswitches) == 2 && length(var.existing_network.app_vswitches) >= 1
    error_message = "existing_network needs exactly two alb_vswitches and at least one app_vswitch."
  }
}

# ── Compute (ECS + Docker) ───────────────────────────────────────────────────

variable "app_instance_count" {
  description = "Number of ECS instances running the app container. The app is stateless (state is in RDS, Redis and OSS) and serialises its database migrations, so more than one is supported by the code; only 1 has been exercised with this module."
  type        = number
  default     = 1

  validation {
    condition     = var.app_instance_count >= 1 && var.app_instance_count <= 10 && floor(var.app_instance_count) == var.app_instance_count
    error_message = "app_instance_count must be an integer between 1 and 10."
  }
}

variable "ecs_instance_type" {
  description = "ECS instance type. The container needs about 1 GiB of memory; 2 vCPU / 4 GiB leaves headroom."
  type        = string
  default     = "ecs.u1-c1m2.large"
}

variable "ecs_image_id" {
  description = "ECS image id. Null = the latest Alibaba Cloud Linux 3 (x86_64) public image; Docker is then installed from the Alibaba Cloud internal mirror on first boot. A custom image must have cloud-init, and Docker either preinstalled or installable the same way."
  type        = string
  default     = null
}

variable "ecs_system_disk_category" {
  description = "System disk category of the ECS instances."
  type        = string
  default     = "cloud_essd"
}

variable "ecs_system_disk_gb" {
  description = "System disk size in GiB (OS, Docker and the image; no application data is stored on it)."
  type        = number
  default     = 40
}

variable "ecs_disk_encrypted" {
  description = "Encrypt the ECS system disk with the account's default service key (KMS must be activated in the account; activation is free). Set to false if instance creation fails because KMS is not activated."
  type        = bool
  default     = true
}

variable "ecs_public_ip" {
  description = "Give each instance a public IP for outbound traffic only (pulling the image, OIDC, fetching URLs handed to publish_file). No inbound port is open on it. Set to false when the vSwitch already has a NAT gateway."
  type        = bool
  default     = true
}

variable "ecs_egress_mbps" {
  description = "Peak outbound bandwidth of the instance public IP, in Mbps (billed by traffic)."
  type        = number
  default     = 10
}

variable "ecs_metadata_hardened" {
  description = "Only allow token-based access (hardened mode) to the instance metadata service. Keep it on: the instance user data holds the container environment, and the hardened mode stops the usual way of stealing it (a request forged through an application, which cannot send the token request). It needs cloud-init 23.2.2 or newer in the image, which recent Alibaba Cloud Linux 3 public images have; set to false only for a custom image whose first boot fails because of it."
  type        = bool
  default     = true
}

variable "docker_bridge_cidr" {
  description = "Network of Docker's default bridge on the instances (a /24 is plenty). Docker's own default, 172.17.0.0/16, sits inside the range Alibaba Cloud uses for default VPCs and would hide whatever part of the VPC overlaps it. Must not overlap the VPC or anything the app has to reach; the module checks it against the vSwitch CIDRs it knows."
  type        = string
  default     = "192.168.200.0/24"

  validation {
    condition     = can(cidrhost(var.docker_bridge_cidr, 1)) && can(regex("^[0-9.]+/(1[6-9]|2[0-8])$", var.docker_bridge_cidr))
    error_message = "docker_bridge_cidr must be an IPv4 network with a prefix length between /16 and /28, e.g. 192.168.200.0/24."
  }
}

variable "ecs_key_name" {
  description = "Optional ECS key pair name. Not needed: no SSH port is opened; use Cloud Assistant / Session Manager to get a shell."
  type        = string
  default     = null
}

# ── Database (ApsaraDB RDS for MySQL 8.0) ────────────────────────────────────

variable "db_instance_type" {
  description = "RDS instance class. It must exist for db_category in the first zone (list them: aliyun rds DescribeAvailableClasses)."
  type        = string
  default     = "mysql.n2.medium.1"
}

variable "db_category" {
  description = "RDS edition: Basic (single node, cheapest, no automatic failover) or HighAvailability (primary + standby; recommended for production, needs a matching db_instance_type)."
  type        = string
  default     = "Basic"

  validation {
    condition     = contains(["Basic", "HighAvailability"], var.db_category)
    error_message = "db_category must be Basic or HighAvailability."
  }
}

variable "db_storage_gb" {
  description = "RDS storage in GB (ESSD cloud disk)."
  type        = number
  default     = 20
}

variable "db_backup_retention_days" {
  description = "Days the daily RDS backups are kept (7-730)."
  type        = number
  default     = 7

  validation {
    condition     = var.db_backup_retention_days >= 7 && var.db_backup_retention_days <= 730
    error_message = "db_backup_retention_days must be between 7 and 730."
  }
}

variable "db_encryption_key_id" {
  description = "KMS key id used to encrypt the RDS cloud disk. RDS only accepts a customer key id at creation time (not the service key), so null = the RDS disk is not encrypted at rest."
  type        = string
  default     = null
}

variable "db_encryption_role_arn" {
  description = "ARN of the RAM role RDS uses to access db_encryption_key_id (acs:ram::<account id>:role/aliyunrdsinstanceencryptiondefaultrole). Required together with db_encryption_key_id."
  type        = string
  default     = null
}

variable "db_parameters" {
  description = "Extra RDS parameters (name = value). Empty by default. The server time zone is NOT set here: it is fixed to UTC when the instance is created (see data.tf), because changing default_time_zone afterwards only takes effect after a restart. A parameter that needs a restart is likewise not live until you restart the instance yourself."
  type        = map(string)
  default     = {}

  validation {
    condition     = !contains(keys(var.db_parameters), "default_time_zone")
    error_message = "default_time_zone is managed by the module (UTC, set at instance creation); remove it from db_parameters."
  }
}

variable "data_extra_allowed_cidrs" {
  description = "Extra IP allowlist for RDS and Redis, on top of the app security group. Empty (the default) = only members of the app security group can connect. Use it for a bastion host, or with the app vSwitch CIDRs in a region where security-group allowlists are not offered for these services. Everything in these CIDRs can then reach both services (they still need the passwords)."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.data_extra_allowed_cidrs : can(cidrhost(c, 0)) && can(regex("^[0-9.]+/[0-9]+$", c)) && !startswith(c, "0.0.0.0")])
    error_message = "data_extra_allowed_cidrs must be IPv4 CIDR blocks, and must not open the services to every address."
  }
}

# ── Redis (Tair / KVStore, Redis OSS-compatible) ─────────────────────────────

variable "redis_instance_class" {
  description = "Redis instance class: a class of the STANDARD (non-cluster) architecture, whose names end in .2.ce on the cloud-native Redis Open-Source Edition (redis.shard.small.2.ce = 1 GB, redis.shard.mid.2.ce = 2 GB). The look-alike redis.shard.small.ce is a shard class of the cluster architecture: do not use it, the app uses one endpoint with pub/sub and Lua, not cluster mode."
  type        = string
  default     = "redis.shard.small.2.ce"
}

variable "redis_engine_version" {
  description = "Redis engine version."
  type        = string
  default     = "7.0"
}

# ── Object storage (OSS) ─────────────────────────────────────────────────────

variable "oss_bucket_name" {
  description = "Name of the OSS bucket to create (globally unique). Null = <name>-objects-<random suffix>."
  type        = string
  default     = null
}

variable "oss_versioning" {
  description = "Keep previous versions of overwritten / deleted objects for 30 days."
  type        = bool
  default     = true
}

# ── Load balancer (ALB) ──────────────────────────────────────────────────────

variable "alb_edition" {
  description = "ALB edition: Standard or StandardWithWaf. The Basic edition is refused: it cannot answer a request with a fixed response, which this module uses to block /internal/* at the load balancer."
  type        = string
  default     = "Standard"

  validation {
    condition     = contains(["Standard", "StandardWithWaf"], var.alb_edition)
    error_message = "alb_edition must be Standard or StandardWithWaf. The Basic edition does not support fixed-response rules (used here to block /internal/*)."
  }
}

variable "alb_tls_security_policy" {
  description = "TLS security policy of the HTTPS listener (a system policy id). The default allows TLS 1.2 and 1.3 with ECDHE (forward-secret) key exchange only. tls_cipher_policy_1_2 additionally accepts RSA key exchange and 3DES: use it only for clients that cannot do ECDHE."
  type        = string
  default     = "tls_cipher_policy_1_2_strict_with_1_3"
}

variable "alb_idle_timeout" {
  description = "Idle timeout of ALB connections, in seconds."
  type        = number
  default     = 60
}

variable "alb_request_timeout" {
  description = "How long ALB waits for the app to answer one request, in seconds."
  type        = number
  default     = 180
}

# ── Protection ───────────────────────────────────────────────────────────────

variable "deletion_protection" {
  description = "Protect the data. While true, `terraform destroy` stops at its first step and destroys nothing (a guard resource fails before anything else is touched); behind that, RDS deletion protection, Redis release protection and ALB deletion protection are on, and the OSS bucket refuses to be destroyed while it holds objects. To destroy a stack: set this to false, `terraform apply`, then `terraform destroy`, which then deletes all data, including every object in the bucket. The guard only runs while this module is still in the configuration: deleting the module block and applying skips it, and would drop the database."
  type        = bool
  default     = true
}
