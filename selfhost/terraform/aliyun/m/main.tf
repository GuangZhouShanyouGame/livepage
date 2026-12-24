# LivePage self-hosted on Alibaba Cloud - size M example root.
#
#   cp terraform.tfvars.example terraform.tfvars   # then edit it
#   terraform init && terraform plan && terraform apply
#
# Credentials come from the environment (ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET)
# or an Alibaba Cloud CLI profile; none are written in this directory.
#
# State: this example keeps the state in a local file. The state contains every generated secret
# (database / Redis passwords, session secret, the OSS AccessKey). For anything beyond a first test,
# move it to a remote backend with encryption and locking (e.g. the "oss" backend) and restrict who can read it.
#
# Providers are pinned in .terraform.lock.hcl (hashes for linux_amd64, linux_arm64, darwin_arm64,
# darwin_amd64 and windows_amd64). After changing a version constraint:
#   terraform providers lock -platform=linux_amd64 -platform=linux_arm64 -platform=darwin_arm64 \
#     -platform=darwin_amd64 -platform=windows_amd64

terraform {
  required_version = ">= 1.6"

  required_providers {
    alicloud = {
      source  = "aliyun/alicloud"
      version = "~> 2.7.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "alicloud" {
  region = var.region
}

module "livepage" {
  source = "../modules/stack"

  name     = var.name
  zone_ids = var.zone_ids

  image          = var.image
  image_registry = var.image_registry

  entry_domain           = var.entry_domain
  content_base           = var.content_base
  certificate_ids        = var.certificate_ids
  http_only_source_cidrs = var.http_only_source_cidrs
  extra_env              = var.extra_env

  bootstrap_enabled   = var.bootstrap_enabled
  ops_enabled         = var.ops_enabled
  deletion_protection = var.deletion_protection

  tags = {
    Project   = "livepage"
    ManagedBy = "terraform"
  }
}
