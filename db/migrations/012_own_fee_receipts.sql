-- Student and Parent roles could see every student's fee receipts. Limit them to their own records.
-- name_hi also finds a Parent role whose English name was changed.
UPDATE role_permission rp SET scope = 'own'
FROM role r, permission p
WHERE r.id = rp.role_id AND p.id = rp.permission_id AND p.module_code = 'fees' AND rp.scope <> 'own' AND NOT r.is_owner
  AND (r.system_kind = 'student' OR lower(r.name) IN ('student', 'parent') OR r.name_hi IN ('छात्र', 'अभिभावक'));
-- Permissions are cached by this number
UPDATE school SET perm_version = perm_version + 1;
