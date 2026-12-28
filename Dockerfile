# The server of Vigie. It runs the standard dashboards as it is, and compiles those of an instance (example/).
FROM node:24-alpine AS base
WORKDIR /vigie
RUN npm install -g pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/cli/package.json packages/cli/
COPY packages/sdk/package.json packages/sdk/
COPY packages/server/package.json packages/server/

FROM base AS types
RUN pnpm install --frozen-lockfile --filter @vigie/server...
COPY tsconfig.json ./
COPY packages/sdk packages/sdk
COPY packages/server packages/server
# What the editor of an instance needs to know, React included.
RUN cd packages/server && pnpm run types \
  && cp -rL node_modules/@types/react types/react \
  && cp -rL "$(dirname "$(readlink -f node_modules/@types/react)")/../csstype" types/csstype

FROM base AS libraries
RUN pnpm install --frozen-lockfile --prod --filter @vigie/server...

FROM node:24-alpine
WORKDIR /vigie
COPY --from=libraries /vigie ./
COPY tsconfig.json ./
COPY packages/sdk packages/sdk
COPY packages/server packages/server
COPY --from=types /vigie/packages/server/types packages/server/types
RUN ln -s /vigie/packages/server/src/main.ts /usr/local/bin/vigie-server \
  && mkdir -p packages/server/standard /instance \
  && (cd packages/server/standard && vigie-server build && rm -rf .vigie) \
  && chown node:node /instance
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /instance
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
ENTRYPOINT ["vigie-server"]
CMD ["serve"]
