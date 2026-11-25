# Wildfire IoT

```
# 1. Start the cluster
minikube start

# 2. Build the image inside minikube's Docker daemon
docker build -t wildfire:dev .

# 3. Deploy
kubectl apply -f wildfire.yaml

# 4. Check everything is up
kubectl get pods
```
