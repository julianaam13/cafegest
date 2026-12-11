FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
RUN mkdir -p /app/logs && chown -R node:node /app

# Não corre como root
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
