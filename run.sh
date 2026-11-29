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

# Images are rebuilt under the same tag, so restart everything to pick them up. The
# detectors are a StatefulSet, which "rollout restart deploy" doesn't cover.
kubectl rollout restart deploy
kubectl rollout restart statefulset/device
for workload in deploy/mosquitto deploy/backend deploy/web statefulset/device; do
  kubectl rollout status "$workload"
done

echo "Dashboard: http://localhost:8000"
kubectl port-forward svc/web 8000:80
