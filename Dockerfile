FROM node:22-alpine

WORKDIR /app

# Dépendances d'abord (mise en cache des couches Docker)
COPY package.json package-lock.json ./
RUN npm ci

# Sources puis compilation TypeScript -> dist/
COPY . .
RUN npm run build

EXPOSE 3000
CMD ["node", "dist/server.js"]
