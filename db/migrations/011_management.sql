WITH created AS (
  INSERT INTO role(school_id,name,name_hi,description,sort_order)
  SELECT id,'Management','प्रबंधन','Read school registers and review distribution reports.',90 FROM school
  ON CONFLICT DO NOTHING RETURNING id
)
INSERT INTO role_permission(role_id,permission_id,scope)
SELECT created.id,p.id,'all' FROM created CROSS JOIN permission p
WHERE p.module_code IN ('registers','students','sr_tc') AND p.action_code='view';
