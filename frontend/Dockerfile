FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
RUN apk add --no-cache openssl
# O nginx substitui ${HTTPS_PORT} neste modelo no arranque
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY 05-cert.sh /docker-entrypoint.d/05-cert.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
