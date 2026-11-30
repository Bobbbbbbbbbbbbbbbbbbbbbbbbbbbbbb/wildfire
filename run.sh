#!/bin/bash
eval $(minikube docker-env)

docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-gateway ./gateway
docker build -t wildfire-web ./web

# topology.json is the one place that says how devices are grouped
kubectl create configmap topology --from-file=topology.json --dry-run=client -o yaml | kubectl apply -f -

kubectl apply -f wildfire.yaml

kubectl rollout restart deploy
kubectl rollout restart statefulset/device
kubectl rollout status deploy
kubectl rollout status statefulset/device

kubectl port-forward svc/web 8000:80

