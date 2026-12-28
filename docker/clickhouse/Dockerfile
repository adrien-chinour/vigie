# ClickHouse, held to a small server (docs/SPEC.md, section 3).
FROM clickhouse/clickhouse-server:26.12.9.19
COPY small-server.xml /etc/clickhouse-server/config.d/small-server.xml
# No shell nor wget in this image. The client reads CLICKHOUSE_USER and CLICKHOUSE_PASSWORD.
HEALTHCHECK --interval=5s --timeout=3s --start-period=30s CMD ["clickhouse-client", "-q", "SELECT 1"]
