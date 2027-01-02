-- The name shown after login. The username and password stay the same.
UPDATE app_user SET full_name = 'KC Group Support' WHERE is_platform_admin AND lower(btrim(full_name)) = 'crufus support';
