ALTER TABLE master_item ADD COLUMN IF NOT EXISTS updated_by bigint REFERENCES app_user(id);
