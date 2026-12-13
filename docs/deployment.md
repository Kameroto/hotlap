# Production Compose deployment

Use `compose.production.yaml` with an explicit project name and config directory. The base images pin multi-platform index digests. The web image serves Next.js standalone output, including the same-origin `/api/v1` browser client. The build uses the repository’s checksum-verified font assets and builds the storefront without network access after installing dependencies. The API and worker share a non-root Node image with a fresh frozen production install that omits optional dependencies. The migration image carries Prisma CLI, its schema engine, PostgreSQL client, migration files and grant scripts. See the [packaging verification](security.md#step-213c-dependency-and-operator-mfa-verification).

## Configure

Copy `deploy/production/*.env.example` to a private directory, removing `.example`. Use `umask 077` and file mode `0600`. Set `HOTLAP_CONFIG_DIR` in `project.env` to that directory’s absolute path. Generate five independent `openssl rand -base64 32 | tr '/+' '_-' | tr -d '=\n'` values for the PostgreSQL logins and another for `ACCESS_TOKEN_SECRET`. Put the bootstrap value alone in `postgres.password` and set the same value as `PGPASSWORD` in `init-db.env`. Set the other four values in `init-db.env` and the owner value in `migrate.env`.

Set API and worker `DATABASE_URL` to `postgresql://hotlap_runtime:<runtime-password>@postgres:5432/hotlap` and `postgresql://hotlap_worker:<worker-password>@postgres:5432/hotlap`, respectively. Store the audit login independently for the audit exporter. The bootstrap and migration files can be withheld from the host outside their maintenance windows. Keep application env files and the bootstrap secret out of source control, Docker build arguments, and shared support logs. Restrict access to the Docker daemon, which can inspect container environments and mounts.

For public deployment, set `HOTLAP_SITE_HOST` to the storefront DNS name and `HOTLAP_WEB_ORIGIN` to its exact HTTPS origin, without a trailing slash. Point DNS at the host and publish TCP 80 and 443 through Caddy. Set `HOTLAP_BIND_ADDRESS` to the authorized host interface or `0.0.0.0` if all IPv4 interfaces are intended. For a different project, choose an unused `HOTLAP_UPSTREAM_SUBNET`. Set `HOTLAP_UPSTREAM_DYNAMIC_RANGE` to a smaller block within it and choose a `HOTLAP_PROXY_IP` inside the subnet and outside the dynamic range. Fastify trusts only that fixed Caddy IP. Caddy replaces incoming `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` and removes alternate forwarding headers. Reassess those settings before putting another proxy in front. PostgreSQL and application processes have no published ports. Separate bridges give Caddy, the API and the worker outbound access for certificate management and configured providers. Host firewall or infrastructure policy can restrict outbound destinations.

Caddy forwards the API path and request body unchanged. It marks all API responses and sensitive storefront pages `no-store`; it serves Next.js assets with upstream cache headers. Use the same HTTPS origin for browser calls, cookie handling, CSRF validation, and WebAuthn. The origin hostname is the WebAuthn RP ID. Keep it stable for enrolled operators. Use the documented [email, payment and operator MFA procedures](security.md) before enabling those integrations or access. The provided templates disable online checkout and omit external mail settings.

## Start and update

Use `HOTLAP_API_IMAGE`, `HOTLAP_WEB_IMAGE`, and `HOTLAP_MIGRATE_IMAGE` to select the release images. Pin the three to the same release and retain the previous set. For a local build, leave the default tags or choose unique project tags. For prebuilt deployment, pull `api`, `web`, and `migrate` using the configured release references, then use `--no-build`. The worker uses the locally available API image.

Builds use pnpm’s frozen lockfile and registry policy checks by default. If a disposable rehearsal hits a registry metadata timeout, `build --build-arg PNPM_TRUST_LOCKFILE=true` reuses the reviewed lockfile and keeps integrity verification of downloaded packages. Use the default verification for release builds. [pnpm lockfile options](https://pnpm.io/docs/cli/install)

```bash
dc() { docker compose -p hotlap-production --env-file /secure/hotlap/project.env -f compose.production.yaml "$@"; }
dc --profile ops config --quiet
dc --profile ops build api web migrate # Local builds only
dc up -d --wait postgres
dc --profile ops run --rm --no-deps init-db # First deployment or authorized password rotation
dc --profile ops run --rm --no-deps migrate
dc up -d --no-build --wait api worker web caddy
```

`init-db` authenticates to the private database as the bootstrap login. It creates missing roles, rejects unexpected memberships or role attributes, makes the non-superuser migration login the database owner, and sets the four supplied passwords on every invocation. Updating `postgres.password` alone does not rotate the existing PostgreSQL bootstrap password. Plan coordinated rotation with a separate authenticated bootstrap session and restart clients with their new credentials.

`migrate` verifies the connected database and owner, runs `prisma migrate deploy`, and applies the restricted API, audit and worker grants. It exits on errors. Both operations run only when explicitly invoked. An empty PostgreSQL volume creates the database but applies no application schema or sample data. Before starting or upgrading a release, wait for successful migration and grants. Use a maintenance window, stop ingress and the application writers with `dc stop caddy web api worker`, avoid concurrent jobs, and keep them stopped if migration or grants fail. Completed migrations and individual grant transactions can persist across a failure. Investigate the failure and rerun the job after resolving it. A release that withdraws a prior column grant must explicitly revoke it. Apply the same procedure before enabling services on a restored volume.

Before deploying, take an encrypted, independently retained PostgreSQL backup with roles, ownership and grants and test a restore from it. Preserve the Caddy `/data` and `/config` volumes, secured configuration, and the release image references. Take regular backups and establish a recovery point and recovery time. Prisma deploy applies forward migrations only. Roll back application images once you have verified their compatibility with the migrated schema and grants. An incompatible database rollback requires a reviewed forward fix or recovery from a verified backup to a separate database. Restoring to an earlier point can lose subsequent writes. Keep destructive volume commands out of deployment and rollback routines.

For the business settings release, complete the additive migration and runtime grants before starting the API and storefront. An administrator with a recently verified passkey can publish approved contact details under **Admin → Business settings**. Review About, Contact and the footer over the same HTTPS origin. Empty fields stay hidden. Store only information approved for public use in this editor.

## Isolated local verification

Choose a new project name, upstream subnet, image tags, empty volumes, and private config directory. Generate synthetic credentials and use `HOTLAP_SITE_HOST=localhost`, `HOTLAP_BIND_ADDRESS=127.0.0.1`, unused host ports such as `18640` and `18643`, and `HOTLAP_WEB_ORIGIN=https://localhost:18643`. Leave the email and Cashfree settings absent. Follow the same startup sequence. Caddy issues a local certificate for `localhost`. Export the disposable CA with `dc cp caddy:/data/caddy/pki/authorities/local/root.crt ./acceptance-root.crt` and use it with `curl --cacert`. A browser test can trust just this certificate in its disposable profile. After tests, use `dc down --volumes` only for the isolated project and remove its release tags and synthetic credentials.

On the disposable stack, verify both the initial storefront and an administrator update using synthetic settings. For typography, inspect the fonts Chromium uses for actual glyphs over Caddy. Verify Rubik body text, Tomorrow headings and Geist Mono samples in development and in the packaged standalone image. The focused Chromium suite records these families using the browser protocol.

Inspect platform manifests and test each `api.Dockerfile` target and `web.Dockerfile` with `docker buildx build --platform linux/arm64` before selecting ARM64. Build with the target platform so the Prisma engine and Next.js native dependencies match the image. An emulated build verifies packaging. Qualify runtime behavior separately on the target architecture. Inspect the installed JavaScript and OS inventory and run a dated advisory scan against each exact release image before external exposure. [Docker multi-platform builds](https://docs.docker.com/build/building/multi-platform/)

## Restrict an existing development PostgreSQL listener

The development Compose now publishes PostgreSQL on `127.0.0.1:5432` only. This is the default for new development deployments. Older installations may still publish port 5432 on all interfaces. To limit an existing local instance, schedule a maintenance window, confirm its project, mount and volume identity from container metadata, and take a verified backup. In the development Compose or a local override, remove the `ports` entry for container-only access, or replace it with `127.0.0.1:5432:5432` for host-only tools. Use `ports: !override` for a Compose override so the old binding is removed. Recreate only the intended PostgreSQL service with the same named volume, and verify the binding with `docker compose port postgres 5432` and a host socket check. Rotate the development login password through PostgreSQL and update its clients if the previous binding exposed the documented development credential. Treat the port and credential changes as separate maintenance actions. Production already uses an unpublished, project-private database.

### Step 240C.3 — Development network hardening verification

On 2026-12-13, the existing development PostgreSQL container was recreated with a loopback-only port binding after a checksum-verified database and roles backup. The existing PostgreSQL 18.4 image and persistent data volume were retained. All measured database counts, inventory balances, migration counts and role attributes matched the pre-change baseline. Runtime and worker database authentication passed without elevated role attributes. No volume deletion, database reset or credential rotation was performed.

Historical network exposure requires a separate credential rotation assessment. Archive readability verification is not a substitute for a full restoration rehearsal.
