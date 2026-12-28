-- Figures given to a widget at an address of their own. The account of the dashboards does not see this table.
CREATE TABLE widgets
(
    id UUID,
    spec String,
    at DateTime64(3, 'UTC')
)
ENGINE = MergeTree
ORDER BY id
