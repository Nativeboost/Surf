# Surf Card Strapi 5 — initial staging image
# Node 22 LTS; build an image for this repository (Strapi provides no official image).
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
# Temporary pinned PostgreSQL driver install until lockfile is regenerated in a follow-up PR.
# TODO: add pg to package.json + lockfile and return to npm ci only.
RUN npm install --no-save --no-package-lock pg@8.16.3
COPY . .
ENV NODE_ENV=production
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=1337
COPY --from=build /app /app
RUN mkdir -p /app/public/uploads && chown -R node:node /app
USER node
EXPOSE 1337
CMD ["npm", "run", "start"]
