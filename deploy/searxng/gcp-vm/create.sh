#!/bin/bash
# Creates the SearXNG e2-micro on Google Cloud (docs/operations/hosting.md#the-searxng-vm). Run in Cloud Shell from this
# folder, with three files beside it that never go in the repository: origin.pem and origin-key.pem (the Cloudflare
# Origin certificate) and search-path (the secret path, one line). Running it again updates the firewall and metadata.
#   ./create.sh PROJECT_ID [ZONE]
set -euo pipefail
project=${1:?usage: ./create.sh PROJECT_ID [ZONE]}
zone=${2:-us-east1-b} # free-tier e2-micro: us-east1, us-west1 or us-central1
gcloud config set project "$project"
gcloud services enable compute.googleapis.com

# HTTPS only from Cloudflare (the VM is search.<domain>, proxied); SSH only through Google's IAP range.
ranges=$(curl -sf https://www.cloudflare.com/ips-v4 | paste -sd, -)
gcloud compute firewall-rules create searxng-https-from-cloudflare --network=default --direction=INGRESS \
  --allow=tcp:443 --source-ranges="$ranges" --target-tags=searxng 2>/dev/null ||
  gcloud compute firewall-rules update searxng-https-from-cloudflare --source-ranges="$ranges"
gcloud compute firewall-rules create searxng-ssh-from-iap --network=default --direction=INGRESS \
  --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=searxng 2>/dev/null || true
# The default network lets SSH and RDP in from anywhere; this project's only VM takes SSH through IAP instead
# (gcloud compute ssh searxng --tunnel-through-iap).
gcloud compute firewall-rules delete default-allow-ssh default-allow-rdp --quiet 2>/dev/null || true

metadata=startup-script=startup.sh,searxng-settings=../settings.yml,search-path=search-path,tls-cert=origin.pem,tls-key=origin-key.pem
if gcloud compute instances describe searxng --zone="$zone" >/dev/null 2>&1; then
  gcloud compute instances add-metadata searxng --zone="$zone" --metadata-from-file="$metadata"
  gcloud compute instances reset searxng --zone="$zone"
else
  gcloud compute instances create searxng --zone="$zone" --machine-type=e2-micro \
    --image-family=debian-13 --image-project=debian-cloud --boot-disk-size=30GB --boot-disk-type=pd-standard \
    --tags=searxng --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring \
    --metadata-from-file="$metadata"
fi
echo "External address (search.<domain> A record, proxied):"
gcloud compute instances describe searxng --zone="$zone" --format='get(networkInterfaces[0].accessConfigs[0].natIP)'
