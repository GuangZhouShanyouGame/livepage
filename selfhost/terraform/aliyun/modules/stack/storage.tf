# ── Object storage: one private OSS bucket + a RAM user that can touch this bucket and nothing else ──────
#
# The app talks to OSS through its native OSS backend (STORAGE_BACKEND=oss, the `ali-oss` SDK). That backend
# only takes a static AccessKey pair today, so this is a RAM *user* with an AccessKey rather than an ECS
# instance RAM role; see the README ("对象存储") for the open points.
#
# The bucket is configured by ONE owner per setting. ACL, encryption, versioning and CORS are standalone
# resources (the inline `acl` argument is deprecated in the provider); the bucket resource keeps reading
# those settings back into its own attributes, so it is told to ignore them. The provider documentation
# requires this: without `ignore_changes` the bucket resource may revert what the sub-resources set on
# every apply. Lifecycle rules have no standalone resource in use here and stay inline.

resource "random_id" "bucket" {
  byte_length = 4
}

locals {
  bucket_name = coalesce(var.oss_bucket_name, "${var.name}-objects-${random_id.bucket.hex}")
}

resource "alicloud_oss_bucket" "objects" {
  bucket          = local.bucket_name
  storage_class   = "Standard"
  redundancy_type = "LRS"

  # false while deletion_protection is on: `terraform destroy` fails instead of deleting published files.
  force_destroy = !var.deletion_protection

  # Client uploads land under up/ (staging keys) and are copied to their final key by the server;
  # leftovers of abandoned uploads are removed after two days.
  lifecycle_rule {
    id      = "expire-upload-staging"
    prefix  = "up/"
    enabled = true

    expiration {
      days = 2
    }

    abort_multipart_upload {
      days = 2
    }
  }

  dynamic "lifecycle_rule" {
    for_each = var.oss_versioning ? [1] : []
    content {
      id      = "noncurrent-30d"
      prefix  = ""
      enabled = true

      noncurrent_version_expiration {
        days = 30
      }

      # A delete marker with no version left behind it is only clutter (and keeps the bucket non-empty).
      expiration {
        expired_object_delete_marker = true
      }
    }
  }

  tags = var.tags

  # `acl` is not listed: it is a computed attribute that is not set here, so it produces no diff.
  lifecycle {
    ignore_changes = [
      cors_rule,
      server_side_encryption_rule,
      versioning,
    ]
  }
}

resource "alicloud_oss_bucket_acl" "objects" {
  bucket = alicloud_oss_bucket.objects.bucket
  acl    = "private"
}

resource "alicloud_oss_bucket_public_access_block" "objects" {
  bucket              = alicloud_oss_bucket.objects.bucket
  block_public_access = true
}

resource "alicloud_oss_bucket_server_side_encryption" "objects" {
  bucket        = alicloud_oss_bucket.objects.bucket
  sse_algorithm = "AES256"
}

resource "alicloud_oss_bucket_versioning" "objects" {
  count = var.oss_versioning ? 1 : 0

  bucket = alicloud_oss_bucket.objects.bucket
  status = "Enabled"
}

# Audio / video are served by redirecting the browser to a short-lived signed OSS URL. Pages that load
# media with fetch() or <audio crossorigin> need CORS headers on that response. After a cross-origin
# redirect the request Origin is "null", so the allowed origin has to be *; objects stay private and are
# only readable through the signature in the URL. Read-only methods, no credentials.
resource "alicloud_oss_bucket_cors" "objects" {
  bucket        = alicloud_oss_bucket.objects.bucket
  response_vary = false

  cors_rule {
    allowed_origins = ["*"]
    allowed_methods = ["GET", "HEAD"]
    allowed_headers = ["*"]
    expose_header   = ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"]
    max_age_seconds = 86400
  }
}

# ── RAM: least privilege, this bucket only ───────────────────────────────────

resource "alicloud_ram_user" "app" {
  name         = "${var.name}-app-${random_id.bucket.hex}"
  display_name = "${var.name}-app"
  comments     = "LivePage app: object storage access to one bucket"
  force        = true
}

resource "alicloud_ram_policy" "app_oss" {
  policy_name     = "${var.name}-oss-${random_id.bucket.hex}"
  description     = "LivePage app: read / write / delete objects in bucket ${local.bucket_name} only"
  rotate_strategy = "DeleteOldestNonDefaultVersionWhenLimitExceeded"
  force           = true

  policy_document = jsonencode({
    Version = "1"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "oss:GetObject",
          "oss:PutObject",
          "oss:DeleteObject",
          "oss:AbortMultipartUpload",
          "oss:ListParts",
        ]
        Resource = ["acs:oss:*:*:${local.bucket_name}/*"]
      },
      {
        Effect = "Allow"
        Action = [
          "oss:ListObjects",
          "oss:ListMultipartUploads",
        ]
        Resource = ["acs:oss:*:*:${local.bucket_name}"]
      },
    ]
  })
}

resource "alicloud_ram_user_policy_attachment" "app_oss" {
  user_name   = alicloud_ram_user.app.name
  policy_name = alicloud_ram_policy.app_oss.policy_name
  policy_type = "Custom"
}

resource "alicloud_ram_access_key" "app" {
  user_name = alicloud_ram_user.app.name
}
