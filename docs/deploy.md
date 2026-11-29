# Deploying

Every merge to `main` builds one image, tagged with the commit SHA, and deploys that same image to each enabled target. The workflow `deploy.yml` takes a `target` of `azure` or `aws` and an `image_tag`. CI calls it once per target, and the two deploys run side by side without affecting each other.

## Steps

| Step | Azure | AWS |
|---|---|---|
| sign in | federated credential, no stored keys | OIDC role, no stored keys |
| remember what runs | the current image of the container app | the current task definition revision |
| deploy | point the container app at the new image | register a new revision with the new image and update the service, then wait until it is stable |
| smoke test | `/health` reports the new version and `/ready` answers, through `APP_URL` | same |
| roll back on failure | back to the remembered image | back to the remembered revision |

On AWS the newest task definition revision is used as the base, so settings changed in Terraform are picked up by the next deploy. Only the image is replaced.

## Settings

| Where | Name | Kind | Purpose |
|---|---|---|---|
| repository | `AZURE_DEPLOY_ENABLED`, `AWS_DEPLOY_ENABLED` | variable | `true` turns automatic deploys on for that target |
| environment `azure` | `APP_URL` | variable | address used by the smoke test |
| environment `azure` | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | secret | sign-in |
| environment `aws` | `APP_URL` | variable | address used by the smoke test |
| environment `aws` | `AWS_ROLE_ARN` | secret | sign-in, from `terraform output github_role_arn` |

Both environments accept deploys from protected branches only, so nothing outside `main` can deploy.

## By hand

Deploy any image that exists in the registry, or roll back by deploying an older SHA:

~~~bash
gh workflow run deploy.yml -f target=aws -f image_tag=<commit sha>
gh workflow run deploy.yml -f target=azure -f image_tag=<commit sha>
~~~

To stop automatic deploys to one target, set its variable to `false`.
