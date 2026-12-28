CREATE TABLE signals (
  project     LowCardinality(String),
  env         LowCardinality(String),
  release     LowCardinality(String),
  source      Enum8('browser' = 1, 'server' = 2),
  kind        Enum8('event' = 1, 'log' = 2, 'error' = 3, 'metric' = 4, 'span' = 5),
  name        LowCardinality(String),
  time        DateTime64(3, 'UTC'),
  received_at DateTime64(3, 'UTC'),
  seq         UInt16,
  device      String,
  session     String,
  subject     String,
  trace       String,
  level       LowCardinality(String),
  value       Nullable(Float64),
  message     String,
  stack       String,
  fingerprint String,
  data        JSON(max_dynamic_paths = 256),
  INDEX session_index session TYPE bloom_filter GRANULARITY 4
) ENGINE = MergeTree
PARTITION BY toYYYYMM(received_at)
ORDER BY (project, kind, name, received_at)
TTL toDateTime(received_at) + INTERVAL 30 DAY DELETE WHERE kind = 'log',
    toDateTime(received_at) + INTERVAL 30 DAY DELETE WHERE kind = 'span',
    toDateTime(received_at) + INTERVAL 90 DAY DELETE WHERE kind = 'metric',
    toDateTime(received_at) + INTERVAL 180 DAY DELETE WHERE kind = 'error',
    toDateTime(received_at) + INTERVAL 365 DAY DELETE
SETTINGS non_replicated_deduplication_window = 1000;
