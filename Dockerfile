# The standard instance: no dashboard of its own, set by the environment.
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY instance/package.json instance/
COPY packages/app/package.json packages/app/
COPY packages/sdk/package.json packages/sdk/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

# The build holds everything it needs. Alpine brings wget, for the health check.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/instance/dist ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
