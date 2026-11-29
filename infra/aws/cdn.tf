# cloudfront gives the service an https address without a domain of our own.
# nothing is cached. the authorization header is part of the cache key, which is
# what makes cloudfront pass it on, and every other header, cookie and query
# string is forwarded as it came.
resource "aws_cloudfront_cache_policy" "pass_through" {
  name        = "${local.name}-pass-through"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 1

  parameters_in_cache_key_and_forwarded_to_origin {
    headers_config {
      header_behavior = "whitelist"
      headers {
        items = ["Authorization"]
      }
    }
    cookies_config {
      cookie_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "all"
    }
  }
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "main" {
  enabled     = true
  comment     = local.name
  price_class = "PriceClass_100"

  origin {
    origin_id   = "alb"
    domain_name = aws_lb.main.dns_name

    # the load balancer has no certificate until there is a domain, see docs/aws.md
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # the azure container app as a second origin, for moves between clouds
  dynamic "origin" {
    for_each = var.azure_origin_host == "" ? [] : [var.azure_origin_host]
    content {
      origin_id   = "azure"
      domain_name = origin.value

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "https-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }
    }
  }

  default_cache_behavior {
    target_origin_id         = var.live_origin == "aws" ? "alb" : "azure"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = aws_cloudfront_cache_policy.pass_through.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
    compress                 = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  lifecycle {
    precondition {
      condition     = var.live_origin == "aws" || var.azure_origin_host != ""
      error_message = "live_origin is azure, but azure_origin_host is not set"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
