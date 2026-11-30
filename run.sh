#!/bin/bash
eval $(minikube docker-env)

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

kubectl port-forward svc/web 8000:80

