\set ON_ERROR_STOP on
\getenv bootstrap_password PGPASSWORD
\getenv owner_password MIGRATION_DB_PASSWORD
\getenv runtime_password RUNTIME_DB_PASSWORD
\getenv worker_password WORKER_DB_PASSWORD
\getenv audit_password AUDIT_DB_PASSWORD

SELECT current_user = 'hotlap_bootstrap' AND current_database() = 'hotlap' AND rolsuper AS expected_identity
FROM pg_roles WHERE rolname = current_user \gset
\if :expected_identity
\else
  \echo Unexpected bootstrap database identity.
  SELECT 1/0;
\endif

SELECT count(DISTINCT password) = 5 AND bool_and(password ~ '^[A-Za-z0-9_-]{43,}$') AS valid_passwords
FROM (VALUES (:'bootstrap_password'), (:'owner_password'), (:'runtime_password'),
             (:'worker_password'), (:'audit_password')) AS credentials(password) \gset
\if :valid_passwords
\else
  \echo Supply five independently generated base64url passwords.
  SELECT 1/0;
\endif

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('hotlap-initialize-roles'));
SELECT format('CREATE ROLE %I LOGIN NOINHERIT', name)
FROM (VALUES ('hotlap_owner'), ('hotlap_runtime'), ('hotlap_worker'), ('hotlap_audit')) AS expected(name)
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) \gexec

SELECT NOT EXISTS (
  SELECT FROM pg_roles r
  WHERE rolname IN ('hotlap_owner', 'hotlap_runtime', 'hotlap_worker', 'hotlap_audit')
    AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR rolinherit OR NOT rolcanlogin
      OR EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid OR roleid = r.oid))
) AS safe_roles \gset
\if :safe_roles
\else
  \echo Existing HotLap roles have unexpected attributes or memberships.
  SELECT 1/0;
\endif

ALTER ROLE hotlap_owner PASSWORD :'owner_password';
ALTER ROLE hotlap_runtime PASSWORD :'runtime_password';
ALTER ROLE hotlap_worker PASSWORD :'worker_password';
ALTER ROLE hotlap_audit PASSWORD :'audit_password';

ALTER DATABASE hotlap OWNER TO hotlap_owner;
REVOKE CONNECT, TEMPORARY, CREATE ON DATABASE hotlap FROM PUBLIC;
REVOKE CONNECT, TEMPORARY, CREATE ON DATABASE postgres, template1 FROM PUBLIC;
COMMIT;
