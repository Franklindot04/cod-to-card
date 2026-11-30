# AWS

The same service as on Azure, built with Terraform in `infra/aws`.

## Layout

| Part | AWS | Azure counterpart |
|---|---|---|
| entry point | CloudFront, https on its default address, nothing cached | Container Apps ingress |
| load balancer | application load balancer, reachable from CloudFront only | built into Container Apps |
| service | ECS on Fargate, 0.25 vCPU and 0.5 GB | Container App |
| database | RDS Postgres 17, `db.t4g.micro`, private subnets, encrypted | Postgres flexible server |
| secrets | Secrets Manager, read by ECS when a task starts | Key Vault |
| logs | CloudWatch Logs, 30 days | Log Analytics |
| state | S3 bucket with versioning and Terraform's lock file | storage account |
| pipeline access | GitHub OIDC provider and a role limited to deploying this service | Entra app with a federated credential |
| cost guard | account budget with alerts at 50 and 80 percent actual, 100 percent forecast | resource group budget |

Traffic can only go CloudFront → load balancer → service → database. The load balancer accepts CloudFront's address ranges only, the service accepts the load balancer only, and the database accepts the service only.

There is no NAT gateway. The service runs in public subnets with a public address so it can pull its image and reach Stripe, and its security group lets nothing in except the load balancer.

### Things that differ from Azure

- **TRUST_PROXY_HOPS is 2.** CloudFront and the load balancer each add a hop.
- **The database certificate.** RDS signs its certificates with its own authority, which Node does not trust by default. Terraform downloads the RDS bundle for the region and passes it to the app as `DATABASE_CA_CERT`, so verification stays on.
- **The health check uses `/health`, not `/ready`.** A database outage should show in `/ready` and in monitoring, not make ECS replace containers that are fine.
- **The budget covers the whole account and leaves credits out.** AWS budgets subtract credits by default, which would hide the real cost.
- **Secrets are deleted at once on destroy**, so the names can be reused straight away.

### Known limitation

CloudFront reaches the load balancer over plain http, because the load balancer cannot get a certificate without a domain. Visitors always use https to CloudFront. When the project has a domain, the load balancer gets a certificate and CloudFront switches to https towards it.

## Cost while idle

Roughly, per month: load balancer 18 USD, RDS with 20 GB 15 USD, three public IPv4 addresses 11 USD, Fargate 9 USD, secrets 2 USD. About 55 USD in all. CloudFront stays within its free allowance at this traffic.

## First setup

Sign in with an IAM Identity Center profile, so no access keys are stored:

~~~bash
aws configure sso          # once, profile name cod-to-card
export AWS_PROFILE=cod-to-card
aws sso login              # when the session has expired
~~~

Create the state bucket once:

~~~bash
scripts/bootstrap-aws-state.sh eu-north-1
~~~

Copy `infra/aws/terraform.tfvars.example` to `infra/aws/terraform.tfvars` and fill it in. That file is ignored by git.

Build everything without starting the service:

~~~bash
cd infra/aws
terraform init -backend-config=backend.hcl
terraform apply -var desired_count=0
~~~

Put the Stripe values in Secrets Manager. They never pass through Terraform. The key comes from `.env`, and the webhook endpoint is created with the Stripe CLI, which hands its signing secret straight on:

~~~bash
f=$(mktemp); grep '^STRIPE_SECRET_KEY=' ../../.env | cut -d= -f2- | tr -d '\n' > "$f"
aws secretsmanager put-secret-value --secret-id cod-to-card/stripe-secret-key --secret-string "file://$f" --query Name --output text
rm -f "$f"

f=$(mktemp)
stripe webhook_endpoints create --url "$(terraform output -raw app_url)/payments/stripe/webhook" \
  -d "enabled_events[]=checkout.session.completed" \
  -d "enabled_events[]=checkout.session.async_payment_succeeded" \
  -d "enabled_events[]=checkout.session.expired" \
  -d "enabled_events[]=charge.refunded" \
  -d "description=cod-to-card on aws" 2>/dev/null | jq -r '.secret' | tr -d '\n' > "$f"
aws secretsmanager put-secret-value --secret-id cod-to-card/stripe-webhook-secret --secret-string "file://$f" --query Name --output text
rm -f "$f"
~~~

Start the service. The apply waits until it is healthy:

~~~bash
terraform apply
curl -s "$(terraform output -raw app_url)/ready"
~~~

## Teardown

1. Remove the Stripe webhook endpoint for the AWS address:

   ~~~bash
   APP_URL=$(terraform -chdir=infra/aws output -raw app_url)
   stripe webhook_endpoints list --limit 100 2>/dev/null \
     | jq -r --arg u "$APP_URL" '.data[] | select(.url | startswith($u)) | .id' \
     | while read -r id; do stripe webhook_endpoints delete "$id" --confirm >/dev/null && echo "removed $id"; done
   ~~~

2. Destroy the stack. CloudFront takes the longest, often 10 to 15 minutes:

   ~~~bash
   terraform -chdir=infra/aws destroy
   ~~~

   The pipeline registers task definition revisions of its own, which Terraform does not track. Remove them as well:

   Run this once the destroy has finished. Terraform only deregisters its own revisions, so they are deleted here too. Deleted ECS clusters, services and security group rules can stay in the tag search below for a while after they are gone. Check them directly with `describe` if they do.

   ~~~bash
   aws ecs list-task-definitions --family-prefix cod-to-card --status ACTIVE --query 'taskDefinitionArns[]' --output text \
     | tr '\t' '\n' | xargs -I{} aws ecs deregister-task-definition --task-definition {} --query taskDefinition.revision --output text
   aws ecs list-task-definitions --family-prefix cod-to-card --status INACTIVE --query 'taskDefinitionArns[]' --output text \
     | tr '\t' '\n' | xargs -n 10 aws ecs delete-task-definitions --query 'failures' --output text --task-definitions
   ~~~

3. Check that nothing tagged with the project is left, in the region and in `us-east-1`, where CloudFront is listed. Only the state bucket should remain. Recently deleted resources can show for a short while.

   ~~~bash
   for r in eu-north-1 us-east-1; do
     aws resourcegroupstaggingapi get-resources --region "$r" \
       --tag-filters Key=project,Values=cod-to-card --query 'ResourceTagMappingList[].ResourceARN' --output text
   done
   ~~~

4. Remove the state bucket, every version included:

   ~~~bash
   B=$(sed -n 's/^bucket *= *"\(.*\)"/\1/p' infra/aws/backend.hcl)
   for kind in Versions DeleteMarkers; do
     objs=$(aws s3api list-object-versions --bucket "$B" --query "{Objects: ${kind}[].{Key:Key,VersionId:VersionId}}" --output json)
     [ "$(echo "$objs" | jq '.Objects | length')" -gt 0 ] && aws s3api delete-objects --bucket "$B" --delete "$objs" >/dev/null
   done
   aws s3api delete-bucket --bucket "$B"
   ~~~
