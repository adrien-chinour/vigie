# The server of Vigie. It runs the standard dashboards as it is, and compiles those of an instance (example/).
FROM scratch AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/cli/package.json packages/cli/
COPY packages/sdk/package.json packages/sdk/
COPY packages/server/package.json packages/server/

FROM node:24-alpine AS libraries
WORKDIR /vigie
RUN npm install -g pnpm@12.30.1
COPY --from=manifests / ./
RUN pnpm install --frozen-lockfile --prod --filter @vigie/server...

# Types and pages are the same for every processor: they are made once, on that of the machine which builds. Emulating
# another one is slow, and at times crashes.
FROM --platform=$BUILDPLATFORM node:24-alpine AS pages
WORKDIR /vigie
RUN npm install -g pnpm@12.30.1
COPY --from=manifests / ./
RUN pnpm install --frozen-lockfile --filter @vigie/server...
COPY tsconfig.json ./
COPY packages/sdk packages/sdk
COPY packages/server packages/server
# What the editor of an instance needs to know, React included.
RUN cd packages/server && pnpm run types \
  && cp -rL node_modules/@types/react types/react \
  && cp -rL "$(dirname "$(readlink -f node_modules/@types/react)")/../csstype" types/csstype
RUN mkdir -p packages/server/standard && cd packages/server/standard \
  && node ../src/main.ts build && rm -rf .vigie

FROM node:24-alpine
WORKDIR /vigie
COPY --from=libraries /vigie ./
COPY tsconfig.json ./
COPY packages/sdk packages/sdk
COPY packages/server packages/server
COPY --from=pages /vigie/packages/server/types packages/server/types
COPY --from=pages /vigie/packages/server/standard packages/server/standard
RUN ln -s /vigie/packages/server/src/main.ts /usr/local/bin/vigie-server \
  && mkdir -p /instance && chown node:node /instance
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /instance
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
ENTRYPOINT ["vigie-server"]
CMD ["serve"]
