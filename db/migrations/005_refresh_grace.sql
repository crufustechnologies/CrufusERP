-- When two tabs refresh at the same moment, or the answer is lost on a weak network, the same
-- refresh token arrives twice. That is not theft. For 20 seconds after rotation it is accepted again;
-- later use still logs out every device of the user.
ALTER TABLE user_login_session ADD COLUMN rotated_at timestamptz;
