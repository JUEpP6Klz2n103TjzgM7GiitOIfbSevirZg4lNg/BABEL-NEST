# Small self-hosted runtime. The web build is static; the server uses only Node
# built-ins (including node:sqlite), so no runtime npm dependencies are needed.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:web

FROM node:22-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8788 \
    DATA_DIR=/data \
    DIST_DIR=/app/dist
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/shortener.config.js ./shortener.config.js
COPY --from=build /app/worker ./worker
COPY --from=build /app/server ./server
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME ["/data"]
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8788/healthz >/dev/null || exit 1
CMD ["node", "server/index.mjs"]
