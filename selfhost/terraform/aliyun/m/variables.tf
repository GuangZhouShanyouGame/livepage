# The variables most deployments touch. Everything else (instance types, existing VPC, backup retention,
# disk encryption, ...) is a variable of ../modules/stack: add it to the module block in main.tf.

variable "name" {
  description = "Prefix for every resource name."
  type        = string
  default     = "livepage"
}

variable "region" {
  description = "Alibaba Cloud region id, e.g. cn-hangzhou. Configures the provider; the module reads it from there."
  type        = string
}

variable "zone_ids" {
  description = "Two zones of the region, e.g. [\"cn-hangzhou-j\", \"cn-hangzhou-k\"]."
  type        = list(string)
}

variable "image" {
  description = "Container image reference of LivePage."
  type        = string
}

variable "image_registry" {
  description = "Credentials for a private registry; null for a public image."
  type = object({
    server   = string
    username = string
    password = string
  })
  default   = null
  sensitive = true
}

variable "entry_domain" {
  description = "Entry domain, e.g. livepage.example.com. Null = plain HTTP on the load balancer's own DNS name (first test only; needs http_only_source_cidrs)."
  type        = string
  default     = null
}

variable "content_base" {
  description = "Content domain suffix, e.g. pages.example.com. Empty = no separate content domain."
  type        = string
  default     = ""
}

variable "certificate_ids" {
  description = "Certificate ids (<certificate id>-<region>): entry domain first, then the wildcard certificate of the content domain."
  type        = list(string)
  default     = []
}

variable "http_only_source_cidrs" {
  description = "Only without certificates: the client CIDRs allowed to reach the plain-HTTP entry (tokens travel in cleartext). Required in that mode."
  type        = list(string)
  default     = []
}

variable "extra_env" {
  description = "Extra container environment variables, e.g. the OIDC_* settings."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "bootstrap_enabled" {
  description = "Set to false once the first account has been created."
  type        = bool
  default     = true
}

variable "ops_enabled" {
  description = "Keep the operator endpoints (/internal/ops/*, reachable from the instance only) mounted."
  type        = bool
  default     = true
}

variable "deletion_protection" {
  description = "While true, terraform destroy refuses to run. Set to false (and apply) for throw-away test stacks."
  type        = bool
  default     = true
}
