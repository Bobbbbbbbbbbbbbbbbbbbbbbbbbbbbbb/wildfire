#!/bin/bash
eval $(minikube docker-env)
docker build -t wildfire .
kubectl rollout restart deploy

