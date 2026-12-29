-- Devices of whoever builds the project, left out of its use. The account of the dashboards reads them, to filter.
CREATE TABLE own_devices
(
    project LowCardinality(String),
    device String
)
ENGINE = ReplacingMergeTree
ORDER BY (project, device)
