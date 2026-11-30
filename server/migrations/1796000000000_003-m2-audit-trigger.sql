-- Up Migration
-- M2 — Phase 2: Audit log immutability trigger (FR-16).
-- Blocks UPDATE and DELETE on audit_log so that the hash chain cannot be tampered with.

CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: UPDATE and DELETE are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_immutable ON audit_log;
CREATE TRIGGER audit_log_immutable
BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

-- Ballots encrypted_choices column for Phase 2 encrypted voting (FR-11 extension)
ALTER TABLE ballots ADD COLUMN IF NOT EXISTS encrypted_choices text;

-- Down Migration
DROP TRIGGER IF EXISTS audit_log_immutable ON audit_log;
DROP FUNCTION IF EXISTS prevent_audit_log_modification();
ALTER TABLE ballots DROP COLUMN IF EXISTS encrypted_choices;
