-- CreateEnum
CREATE TYPE "OperatorMfaPurpose" AS ENUM ('VERIFY', 'ENROLL', 'REPLACE', 'RECOVER');

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "operatorMfaAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "operator_credentials" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_challenges" (
    "sessionId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "purpose" "OperatorMfaPurpose" NOT NULL,
    "credentialId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operator_challenges_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "operator_mfa_grants" (
    "userId" TEXT NOT NULL,
    "purpose" "OperatorMfaPurpose" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operator_mfa_grants_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "operator_credentials_userId_idx" ON "operator_credentials"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "operator_challenges_id_key" ON "operator_challenges"("id");

-- AddForeignKey
ALTER TABLE "operator_credentials" ADD CONSTRAINT "operator_credentials_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operator_challenges" ADD CONSTRAINT "operator_challenges_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operator_mfa_grants" ADD CONSTRAINT "operator_mfa_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "operator_mfa_grants" ADD CONSTRAINT "operator_mfa_grants_managed_purpose"
  CHECK ("purpose" IN ('ENROLL', 'RECOVER'));
ALTER TABLE "operator_challenges" ADD CONSTRAINT "operator_challenges_replacement_target"
  CHECK (("purpose" = 'REPLACE') = ("credentialId" IS NOT NULL));

CREATE FUNCTION public.clear_operator_mfa_on_role_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.operator_credentials WHERE "userId" = NEW.id;
  DELETE FROM public.operator_mfa_grants WHERE "userId" = NEW.id;
  DELETE FROM public.operator_challenges WHERE "sessionId" IN (
    SELECT id FROM public.sessions WHERE "userId" = NEW.id
  );
  UPDATE public.sessions SET "revokedAt" = NOW()
    WHERE "userId" = NEW.id AND "revokedAt" IS NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_operator_mfa_on_role_change
AFTER UPDATE OF role ON public.users FOR EACH ROW
WHEN (OLD.role IS DISTINCT FROM NEW.role)
EXECUTE FUNCTION public.clear_operator_mfa_on_role_change();

-- Run through the separately authenticated database-owner console after identity proof.
CREATE FUNCTION public.issue_operator_mfa_grant(
  target UUID, kind public."OperatorMfaPurpose", correlation UUID
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF target IS NULL OR kind IS NULL OR kind NOT IN ('ENROLL', 'RECOVER') OR correlation IS NULL THEN
    RAISE EXCEPTION 'Invalid operator MFA grant';
  END IF;
  PERFORM id FROM public.users
    WHERE id = target::text AND "isActive" AND "emailVerifiedAt" IS NOT NULL
      AND role IN ('ADMIN', 'STAFF') FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target needs an active verified operator account';
  END IF;
  IF kind = 'ENROLL' AND EXISTS (SELECT 1 FROM public.operator_credentials WHERE "userId" = target::text) THEN
    RAISE EXCEPTION 'This operator already has a passkey';
  END IF;
  IF kind = 'RECOVER' THEN
    DELETE FROM public.operator_credentials WHERE "userId" = target::text;
    DELETE FROM public.operator_challenges WHERE "sessionId" IN (
      SELECT id FROM public.sessions WHERE "userId" = target::text
    );
    UPDATE public.sessions SET "revokedAt" = NOW() WHERE "userId" = target::text AND "revokedAt" IS NULL;
  END IF;
  INSERT INTO public.operator_mfa_grants ("userId", purpose, "expiresAt")
    VALUES (target::text, kind, NOW() + INTERVAL '5 minutes')
    ON CONFLICT ("userId") DO UPDATE SET purpose = EXCLUDED.purpose, "expiresAt" = EXCLUDED."expiresAt";
  INSERT INTO public.admin_audit (id, actor, action, resource, outcome, "correlationId")
    VALUES (gen_random_uuid()::text, 'db:' || session_user,
      CASE kind WHEN 'ENROLL' THEN 'operator.mfa.authorize_enrollment' ELSE 'operator.mfa.authorize_recovery' END,
      'user:' || target::text, 'SUCCEEDED', correlation::text);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_operator_mfa_grant(UUID, public."OperatorMfaPurpose", UUID) FROM PUBLIC;
