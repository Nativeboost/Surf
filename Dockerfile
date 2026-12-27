# Strapi 5 first-launch image. Strapi doesn't provide an official Docker image.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG PUBLIC_URL=https://cms.surf.cards
ENV NODE_ENV=production PUBLIC_URL=${PUBLIC_URL}
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=1337
# Assign ownership while copying. A recursive chown duplicates the entire app layer.
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/public/uploads && chown node:node /app /app/public /app/public/uploads
USER node
EXPOSE 1337
CMD ["node", "node_modules/@strapi/strapi/bin/strapi.js", "start"]
