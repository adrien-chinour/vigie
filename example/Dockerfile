# Your dashboards, compiled into the image: a mistake stops the build, not the server.
FROM ghcr.io/adrien-chinour/vigie:latest
COPY --chown=node . .
RUN vigie-server build
