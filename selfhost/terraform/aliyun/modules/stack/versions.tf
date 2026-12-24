# LivePage self-hosted on Alibaba Cloud, size M: one stateless app container on ECS behind an ALB,
# with ApsaraDB RDS for MySQL, Redis (Tair/KVStore) and a private OSS bucket.
#
# Resource names and arguments follow the alicloud provider documentation for v2.7.0
# (https://registry.terraform.io/providers/aliyun/alicloud/2.7.0/docs). The provider moves fast and this
# module leans on details of its behaviour (OSS sub-resources, RDS creation arguments), so it is pinned
# to the 2.7.x patch line: move to a newer minor deliberately, re-reading the docs of the resources used.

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
