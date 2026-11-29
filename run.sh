#!/bin/bash
# Builds the images inside minikube's Docker, deploys everything, waits for it to come up,
# then serves the dashboard on http://localhost:8000.
set -euo pipefail

# Without a running minikube every build and kubectl call fails in turn. Stop here instead.
if ! minikube status >/dev/null 2>&1; then
  echo "minikube isn't running. Start it with: minikube start" >&2
  exit 1
fi
eval "$(minikube docker-env)"

docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-gateway ./gateway
docker build -t wildfire-web ./web

# topology.json is the one place that says how devices are grouped
kubectl create configmap topology --from-file=topology.json --dry-run=client -o yaml | kubectl apply -f -

kubectl apply -f wildfire.yaml

# Images are rebuilt under the same tag, so restart everything to pick them up. The
# detectors are a StatefulSet, which "rollout restart deploy" doesn't cover, and kubectl
# won't take both in one call ("deploy statefulset/device" mixes a type with a name).
kubectl rollout restart deploy
kubectl rollout restart statefulset/device
for workload in $(kubectl get deploy -o name) statefulset/device; do
  kubectl rollout status "$workload"
done

echo "Dashboard: http://localhost:8000"
kubectl port-forward svc/web 8000:80
