#!/usr/bin/env bash
# Creates the S3 bucket that holds Terraform state for the AWS stack.
# Run once from the repo root before the first terraform init. Safe to re-run.
set -euo pipefail

REGION="${1:?usage: scripts/bootstrap-aws-state.sh <aws region>}"

BUCKET=$(aws s3api list-buckets --query "Buckets[?starts_with(Name, 'cod-to-card-tfstate-')].Name | [0]" --output text)
if [ -z "$BUCKET" ] || [ "$BUCKET" = "None" ]; then
  BUCKET="cod-to-card-tfstate-$(openssl rand -hex 4)"
  echo "creating bucket $BUCKET"
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
    --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
fi

aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-tagging --bucket "$BUCKET" \
  --tagging 'TagSet=[{Key=project,Value=cod-to-card},{Key=purpose,Value=terraform-state}]'

mkdir -p infra/aws
cat > infra/aws/backend.hcl <<HCL
bucket       = "$BUCKET"
key          = "aws.tfstate"
region       = "$REGION"
use_lockfile = true
encrypt      = true
HCL

echo "state bucket ready: $BUCKET, backend settings written to infra/aws/backend.hcl"
