-- Registries whose publisher was unbound must be republished before controls become available.
UPDATE control_registries AS r SET boot_id = ''
WHERE NOT EXISTS (
    SELECT 1 FROM strategies s WHERE s.id = r.strategy_id AND s.executor_instance = r.instance_id
);

ALTER TABLE strategies DROP COLUMN executor_instance;
