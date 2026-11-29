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

kubectl rollout restart deploy
kubectl rollout status deploy

kubectl port-forward svc/web 8000:80

