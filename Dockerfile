# Etapa 1: Construccion de la aplicacion React + Vite
FROM node:20-alpine AS builder

WORKDIR /app

ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_GITHUB_CLIENT_ID
ARG VITE_EQUIPOS_ASSET_BASE_URL
ARG VITE_API_URL

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Etapa 2: Servidor Nginx para produccion y proxy reverso
FROM nginx:1.27-alpine

ENV ONEFUTBOL_HOST=host.docker.internal:4000
ENV SECURITY_HOST=host.docker.internal:8181

COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
