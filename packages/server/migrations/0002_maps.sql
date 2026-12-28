-- Source maps of the built applications, to read the stacks of their errors. A release still opened sends its own
-- again at each start of its server.
CREATE TABLE maps
(
    project LowCardinality(String),
    release String,
    file String,
    map String CODEC(ZSTD(9)),
    at DateTime DEFAULT now()
)
ENGINE = ReplacingMergeTree(at)
ORDER BY (project, release, file)
TTL at + INTERVAL 180 DAY DELETE
