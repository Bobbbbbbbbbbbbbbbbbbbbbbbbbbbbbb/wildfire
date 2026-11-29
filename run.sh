#!/bin/bash
# Builds the images, loads them into minikube, deploys everything, waits for it to come
# up, then serves the dashboard on http://localhost:8000.
set -euo pipefail

# Without a running minikube every image load and kubectl call fails in turn. Stop here instead.
if ! minikube status >/dev/null 2>&1; then
  echo "minikube isn't running. Start it with: minikube start" >&2
  exit 1
fi

docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-web ./web

minikube image load wildfire-backend
minikube image load wildfire-device
minikube image load wildfire-web

kubectl apply -f wildfire.yaml

# Images are rebuilt under the same tag, so restart everything to pick them up. The
# detectors are a StatefulSet, which "rollout restart deploy" doesn't cover.
kubectl rollout restart deploy
kubectl rollout restart statefulset/device
for workload in deploy/mosquitto deploy/backend deploy/web statefulset/device; do
  kubectl rollout status "$workload"
done

echo "Dashboard: http://localhost:8000"
kubectl port-forward svc/web 8000:80

