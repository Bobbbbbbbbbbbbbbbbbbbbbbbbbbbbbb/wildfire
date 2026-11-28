#!/bin/bash
docker build -t wildfire-backend ./backend
docker build -t wildfire-device ./device
docker build -t wildfire-web ./web

minikube image load wildfire-backend
minikube image load wildfire-device
minikube image load wildfire-web

kubectl apply -f wildfire.yaml

kubectl rollout restart deploy
kubectl rollout status deploy

kubectl port-forward service/backend 8080:8080

