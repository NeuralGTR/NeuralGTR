#!/usr/bin/env bash
# Sets up the billing shut-off for one Google Cloud project (docs/operations/hosting.md#google-cloud-billing-shut-off).
# Run it in Cloud Shell from this folder: ./setup.sh PROJECT_ID BILLING_ACCOUNT_ID [MAX_COST_USD]
# It creates the project if needed, links the billing account, and adds a budget whose Pub/Sub alerts run main.py,
# which unlinks billing once the month's cost after credits reaches MAX_COST_USD (default 0.01).
set -euo pipefail

PROJECT=${1:?project id}
BILLING=${2:?billing account id}
MAX_COST=${3:-0.01}
REGION=us-east1
TOPIC=billing-alerts
SA_NAME=billing-shutoff

if ! gcloud projects describe "$PROJECT" >/dev/null 2>&1; then
  gcloud projects create "$PROJECT"
fi
gcloud billing projects link "$PROJECT" --billing-account="$BILLING"
gcloud config set project "$PROJECT"
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud services enable cloudbilling.googleapis.com billingbudgets.googleapis.com pubsub.googleapis.com \
  cloudfunctions.googleapis.com run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  eventarc.googleapis.com logging.googleapis.com

# A project's location policy takes a few minutes to settle after it's created; until then topics are refused.
for attempt in 1 2 3 4 5 6; do
  gcloud pubsub topics describe "$TOPIC" >/dev/null 2>&1 && break
  gcloud pubsub topics create "$TOPIC" && break
  [ "$attempt" = 6 ] && exit 1
  echo "Waiting a minute for the new project's policies to settle..."
  sleep 60
done

# The function runs as its own account that may only change this project's billing link.
SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA_NAME" --display-name="Billing shut-off"
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" \
  --role=roles/billing.projectManager --condition=None >/dev/null
# New projects no longer give the default compute account build rights; Cloud Build needs them to build the function,
# and the Pub/Sub trigger calls the function as this account.
COMPUTE_SA="$NUMBER-compute@developer.gserviceaccount.com"
for role in roles/cloudbuild.builds.builder roles/run.invoker roles/eventarc.eventReceiver; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$COMPUTE_SA" \
    --role="$role" --condition=None >/dev/null
done

# The roles above take a minute or two to spread; until then the trigger is refused with a 403.
for attempt in 1 2 3 4; do
  gcloud functions deploy billing-shutoff --gen2 --runtime=python312 --region="$REGION" --source=. \
    --entry-point=stop_billing --trigger-topic="$TOPIC" --service-account="$SA" \
    --trigger-service-account="$COMPUTE_SA" --max-instances=1 --memory=256Mi \
    --set-env-vars="TARGET_PROJECT=$PROJECT,MAX_COST=$MAX_COST" && break
  [ "$attempt" = 4 ] && exit 1
  echo "Waiting a minute for the new roles to spread..."
  sleep 60
done

# Budget amounts are whole currency units; the shut-off uses MAX_COST, the budget's emails warn at 50% and 100% of $1.
if ! gcloud billing budgets list --billing-account="$BILLING" --format='value(displayName)' | grep -qx "$PROJECT shut-off"; then
  gcloud billing budgets create --billing-account="$BILLING" --display-name="$PROJECT shut-off" \
    --budget-amount=1USD --filter-projects="projects/$PROJECT" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=1.0 \
    --notifications-rule-pubsub-topic="projects/$PROJECT/topics/$TOPIC"
fi

echo "Done: billing for $PROJECT turns off once this month's cost after credits reaches \$$MAX_COST."
