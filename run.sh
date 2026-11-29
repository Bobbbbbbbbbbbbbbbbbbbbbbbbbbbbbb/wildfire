#!/bin/bash
# Builds the images inside minikube's Docker, deploys everything, waits for it to come
# up, then serves the dashboard on http://localhost:8000.
set -euo pipefail

# Without minikube's Docker the images land in the host's Docker, and pods (which use
# imagePullPolicy: Never) fail with ErrImageNeverPull. Stop here instead.
if ! docker_env=$(minikube docker-env); then
  echo "minikube isn't running. Start it with: minikube start" >&2
  exit 1
fi
eval "$docker_env"

docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-web ./web

kubectl apply -f wildfire.yaml

kubectl rollout restart deploy
kubectl rollout status deploy

kubectl port-forward svc/web 8000:80
