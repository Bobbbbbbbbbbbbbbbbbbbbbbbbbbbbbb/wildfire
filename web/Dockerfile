FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
# Lets default.conf.template resolve the outside feeds' hosts with the pod's DNS servers.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY default.conf.template /etc/nginx/templates/default.conf.template
COPY feed-proxy.inc /etc/nginx/conf.d/feed-proxy.inc
COPY --from=build /app/dist /usr/share/nginx/html
