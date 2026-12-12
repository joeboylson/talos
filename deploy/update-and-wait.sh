#!/bin/sh
# Sends the new container settings to the service, waits for the deploy that
# makes to finish, and fails if AWS rolled it back. A deploy takes about 10
# minutes: AWS tries the new server on a little of the traffic first.
#
#   sh deploy/update-and-wait.sh <service arn> <container json file>
set -eu

service_arn="$1"
container_file="$2"
cluster="${service_arn%/*}"
cluster="${cluster##*/}"

newest_deploy() {
  aws ecs list-service-deployments --cluster "$cluster" --service "$service_arn" \
    --query 'serviceDeployments[0].serviceDeploymentArn' --output text
}

# The newest deploy before the update, so the one it starts is told apart:
# AWS can take a while to list it, and until then the newest is the last one,
# finished long ago.
previous_arn=$(newest_deploy)
aws ecs update-express-gateway-service --service-arn "$service_arn" --primary-container "file://$container_file" >/dev/null

deploy_arn="$previous_arn"
for _ in $(seq 1 30); do
  sleep 10
  deploy_arn=$(newest_deploy)
  [ "$deploy_arn" != "$previous_arn" ] && break
done
if [ "$deploy_arn" = "$previous_arn" ]; then
  echo "The update started no deploy within 5 minutes."
  exit 1
fi

for _ in $(seq 1 60); do
  state=$(aws ecs describe-service-deployments --service-deployment-arns "$deploy_arn" \
    --query 'serviceDeployments[0].status' --output text)
  echo "Deploy: $state"
  case "$state" in
    SUCCESSFUL) exit 0 ;;
    PENDING | IN_PROGRESS) sleep 30 ;;
    *) exit 1 ;;
  esac
done

echo "Deploy still running after 30 minutes."
exit 1
