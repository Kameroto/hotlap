-- AlterTable
ALTER TABLE "users" ADD COLUMN     "registrationPending" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "admin_audit" (
    "id" TEXT NOT NULL,
    "actor" TEXT,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_audit_occurredAt_idx" ON "admin_audit"("occurredAt");

-- Protect the audit trail from changes by normal application DML.
CREATE FUNCTION reject_admin_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Administrative audit is append-only';
END;
$$;

CREATE TRIGGER admin_audit_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "admin_audit"
    FOR EACH STATEMENT EXECUTE FUNCTION reject_admin_audit_mutation();

-- A deployment owner may use this through a separately authenticated database console.
CREATE FUNCTION set_bootstrap_admin(target UUID, enabled BOOLEAN, correlation UUID) RETURNS void
LANGUAGE plpgsql SET search_path TO pg_catalog, public AS $$
DECLARE
    existing_role public."UserRole";
    desired_role public."UserRole";
BEGIN
    IF target IS NULL OR enabled IS NULL OR correlation IS NULL THEN
        RAISE EXCEPTION 'Missing administration parameters';
    END IF;
    SELECT role INTO existing_role FROM public.users
        WHERE id = target::text AND "isActive" AND "emailVerifiedAt" IS NOT NULL
        FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target needs an active verified account';
    END IF;
    IF NOT enabled AND existing_role <> 'ADMIN' THEN
        RAISE EXCEPTION 'Target is not an administrator';
    END IF;
    desired_role := CASE WHEN enabled THEN 'ADMIN' ELSE 'CUSTOMER' END;
    UPDATE public.users SET role = desired_role, "updatedAt" = CURRENT_TIMESTAMP WHERE id = target::text;
    UPDATE public.sessions SET "revokedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "userId" = target::text AND "revokedAt" IS NULL;
    DELETE FROM public.password_resets WHERE "userId" = target::text;
    INSERT INTO public.admin_audit (id, actor, action, resource, outcome, "correlationId")
        VALUES (gen_random_uuid()::text, 'db:' || session_user,
          CASE WHEN enabled THEN 'administrator.grant' ELSE 'administrator.revoke' END,
          'user:' || target::text, 'SUCCEEDED', correlation::text);
END;
$$;
REVOKE ALL ON FUNCTION set_bootstrap_admin(UUID, BOOLEAN, UUID) FROM PUBLIC;

-- A non-owner runtime role cannot create or transition administrators by direct DML.
CREATE FUNCTION enforce_bootstrap_admin_role() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE
    table_owner name;
    touches_admin boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        touches_admin := NEW.role = 'ADMIN';
    ELSE
        touches_admin := NEW.role IS DISTINCT FROM OLD.role
            AND (NEW.role = 'ADMIN' OR OLD.role = 'ADMIN');
    END IF;
    IF touches_admin THEN
        SELECT pg_get_userbyid(relowner) INTO table_owner FROM pg_class WHERE oid = TG_RELID;
        IF current_user <> table_owner THEN
            RAISE EXCEPTION 'Administrator changes require the deployment owner';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER users_bootstrap_admin_only
    BEFORE INSERT OR UPDATE OF role ON users
    FOR EACH ROW EXECUTE FUNCTION enforce_bootstrap_admin_role();
