-- Protect mailbox grants issued before this upgrade from legacy app-only lookups.
UPDATE oauth_grants
SET code_hash = CASE WHEN code_hash LIKE 'mailbox:%' THEN code_hash ELSE 'mailbox:' || code_hash END,
    access_hash = CASE WHEN access_hash LIKE 'mailbox:%' THEN access_hash ELSE 'mailbox:' || access_hash END,
    refresh_hash = CASE WHEN refresh_hash LIKE 'mailbox:%' THEN refresh_hash ELSE 'mailbox:' || refresh_hash END
WHERE account_id IS NOT NULL AND revoked_at IS NULL;
