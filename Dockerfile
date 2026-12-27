# Two images: `api` (Node) and `web` (Caddy serving the built client and proxying the API).
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
COPY contracts/package.json contracts/

FROM deps AS api-build
RUN npm ci -w server --no-audit --no-fund
COPY server server
RUN npm run build -w server

FROM deps AS web-build
RUN npm ci -w client --no-audit --no-fund
COPY client client
RUN npm run build -w client

FROM deps AS api
ENV NODE_ENV=production
RUN npm ci -w server --omit=dev --no-audit --no-fund
COPY --from=api-build /app/server/dist server/dist
USER node
WORKDIR /app/server
CMD ["node", "dist/index.js"]

FROM caddy:2-alpine AS web
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/client/dist /srv
