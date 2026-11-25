#!/bin/bash
eval $(minikube docker-env)

docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-web ./web

kubectl apply -f wildfire.yaml

kubectl rollout restart deploy
kubectl rollout status deploy

kubectl port-forward service/backend 8080:8080

