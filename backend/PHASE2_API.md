# Phase 2 — tenant authentication, platform administration and workspace API

Base prefix: `/api/v1` (`API_PREFIX`). All responses use the existing envelope `{ success, message, data, errors?, request_id }`.
Denials carry a machine-readable `data.code`.

## Trust model

* Nothing about tenant, role or workspace is read from the request or from token claims. On **every** authenticated request the server
  rebuilds: platform role (`admin_users.role`), workspace (`admin_sessions.client_id`), client status (`clients.status`) and tenant role
  (`admin_user_clients`). Revoking a membership, deactivating a client/user or changing a role therefore takes effect immediately for
  tokens that were already issued.
* `admin_users.role = super_admin` is the only global role that grants anything. Global `editor/author/viewer` values are ignored
  (new identities get the inert placeholder `viewer`).
* Tenant APIs fail closed (`403 WORKSPACE_REQUIRED`) unless the session holds a verified, active workspace. There is no default client.
* Accounts created through the API have `password_changed_at = NULL`: every API except login/refresh/logout/me/change-password answers
  `403 PASSWORD_CHANGE_REQUIRED` until the user sets their own password.

## Authentication (mounted at both `/auth` and `/admin/auth`)

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | `{email,password}` → `{admin, access_token, token_type, workspace}`; refresh token is an httpOnly cookie |
| POST | `/auth/refresh` | cookie or `{refresh_token}`; rotates the session, carries the workspace forward **only if still authorized**, otherwise `workspace.mode` degrades |
| POST | `/auth/logout` | revokes the session family |
| GET | `/auth/me` | profile + `workspace` |
| PATCH | `/auth/change-password` | revokes all sessions |
| GET | `/auth/workspaces` | `{workspaces:[{public_id,name,slug,role}]}` — only authorized, active clients (Super Admin: all active clients, max 500) |
| POST | `/auth/workspace/select` | `{client_public_id}` (strict; extra keys → 422). Select **and** switch. Super Admin allowed for any active client (audited with `platform_access:true`) |
| DELETE | `/auth/workspace` | clear selection (Super Admin returns to platform mode) |

`workspace` object: `{ mode: 'platform'|'selected'|'selection_required'|'no_access', active_workspace: {client:{public_id,name,slug,status}, tenant_role, platform_role, membership_status, session_id} | null, available_workspaces?: [...] }`.

Login behaviour: Super Admin → `platform`; exactly one active membership in an active client → auto-selected; several → `selection_required`; none → `no_access` (login succeeds, tenant APIs are denied).
Unknown, inactive and unauthorized workspaces all return the same `403 WORKSPACE_UNAVAILABLE`.

### Multiple browser tabs
The workspace belongs to the **session**, so tabs sharing a session share the workspace. Send `X-Workspace-Id: <client public_id>` on tenant
requests; if another tab switched the workspace, the API answers `409 WORKSPACE_MISMATCH` with `data.active_workspace` and does not execute.
A separate login (separate session) has an independent workspace.

### Tenant routes enabled in Phase 2
`GET /workspace/context` (capability `workspace:read`) → `{client, tenant_role, platform_role, membership_status, session_id, capabilities[]}`.
Blogs, media, templates, custom templates, dashboard, newsletters and public routes were disabled in Phase 2 (historical note; the `ENABLE_TENANT_LEGACY_ROUTES` flag has since been removed).

## Platform administration (`/platform/*`, platform Super Admin only; tenant roles get `403` + `AUTHZ_DENIED` audit)

Clients — identified by immutable `public_id` (UUID), never the numeric id:

| Method | Path | Body / result |
|---|---|---|
| POST | `/platform/clients` | `{client_name, client_slug, public_host?, initial_status?: 'pending'|'active', initial_settings?: [{setting_key, setting_value?, setting_group?, is_public?}]}` → `201 {client}`. Transactional (client + settings + audit). 409 on slug/host collision. Secret-like setting keys rejected; `is_public` only for approved public keys |
| GET | `/platform/clients?page&limit&q&status` | `{clients, pagination}` |
| GET | `/platform/clients/:publicId` | `{client}` |
| PATCH | `/platform/clients/:publicId` | `{client_name?, public_host?}` (slug, public_id, status are immutable here) |
| POST | `/platform/clients/:publicId/activate` | `pending|inactive → active` |
| POST | `/platform/clients/:publicId/deactivate` | `pending|active → inactive`; clears the workspace from live sessions. Other transitions → 409 `INVALID_STATUS_TRANSITION` |
| GET | `/platform/clients/:publicId/summary` | membership counts by role, settings and content counts |
| GET | `/platform/clients/:publicId/memberships` | members of one client |

There is no client delete endpoint.

Users (global identities; `id` is the numeric admin id):

| Method | Path | Body / result |
|---|---|---|
| POST | `/platform/users` | `{name, email, memberships?: [{client_public_id, role}]}` → `201 {user, memberships, temporary_password}`. The random one-time password is returned once (`Cache-Control: no-store`), never stored in plaintext or logged. Existing email → `409 IDENTITY_EXISTS` (assign a membership instead). Cannot create Super Admins |
| GET | `/platform/users?page&limit&q&status&client_public_id` | `{users, pagination}` |
| GET | `/platform/users/:id` | `{user, memberships}` |
| PATCH | `/platform/users/:id` | `{name?, email?}` (email change ends sessions) |
| POST | `/platform/users/:id/activate` · `/deactivate` | deactivation revokes all sessions; cannot target self |
| GET | `/platform/users/:id/memberships` | |
| POST | `/platform/users/:id/memberships` | `{client_public_id, role}`; reactivates a revoked membership |
| PATCH | `/platform/users/:id/memberships/:clientPublicId` | `{role?, status?}` |
| DELETE | `/platform/users/:id/memberships/:clientPublicId` | revoke (status → `inactive`, history kept) and drop the workspace from live sessions |

Super Admin accounts are protected: memberships, status and profile changes through the API → `403 PLATFORM_ACCOUNT_PROTECTED`.
User payload: `{id,name,email,platform_role,status,is_locked,password_change_required,last_login_at,created_at,updated_at}` — never hashes, tokens or counters.

## Capability matrix

Tenant roles are strictly nested. `platform_super_admin` is the effective role of a Super Admin inside an explicitly selected workspace.

| Capability | viewer | author | editor | client_admin | platform_super_admin |
|---|---|---|---|---|---|
| workspace:read, settings:read, blog:read, media:read, template:read, newsletter:read | ✔ | ✔ | ✔ | ✔ | ✔ |
| blog:create, blog:update, media:upload | | ✔ | ✔ | ✔ | ✔ |
| blog:publish, blog:delete, media:manage, template:manage, newsletter:manage | | | ✔ | ✔ | ✔ |
| settings:manage | | | | ✔ | ✔ |
| platform:clients:*, platform:users:*, platform:memberships:manage | | | | | ✔ (platform role only, no workspace needed) |

Phase 3 must additionally restrict `author` to their own records.

## Audit actions (all in `audit_logs`; secrets are never recorded)
`AUTH_LOGIN_SUCCESS/FAILED` (client = auto-selected workspace, otherwise NULL), `AUTH_WORKSPACE_REVALIDATION_FAILED`, `WORKSPACE_SELECTED/SWITCHED/CLEARED/SELECTION_DENIED`,
`AUTHZ_DENIED`, `CLIENT_CREATED/UPDATED/STATUS_CHANGED`, `ADMIN_USER_CREATED/UPDATED/STATUS_CHANGED` (client NULL — platform events),
`MEMBERSHIP_ASSIGNED/ROLE_UPDATED/REVOKED` (client = the affected client), `PLATFORM_SUPER_ADMIN_PROVISIONED`.

## Initial platform Super Admin

```
# credentials are supplied out of band; nothing is hardcoded
set INITIAL_SUPER_ADMIN_NAME / INITIAL_SUPER_ADMIN_EMAIL in backend/.env (never committed)
npm run admin:setup-super-admin          # prompts for the password (hidden) unless INITIAL_SUPER_ADMIN_PASSWORD is set
npm run admin:setup-super-admin -- --allow-additional     # only to add a further Super Admin
npm run admin:setup-super-admin -- --confirm-production   # required when APP_STAGE=production
```
Idempotent: re-running with an existing Super Admin email changes nothing; an email that already belongs to a non-Super-Admin is refused; a
different Super Admin is refused without `--allow-additional`. Min. 12-character password, scrypt hashing, never printed. There is no HTTP route that can create a Super Admin.

## Database
No schema change and no new migration: Phase 2 reuses `clients`, `admin_users`, `admin_user_clients`, `admin_sessions.client_id`, `audit_logs.client_id` and `system_settings`.

## Known limits / follow-ups
* No password-reset or invitation e-mail flow (a Super Admin can only provision accounts; lost passwords need a Phase-later reset design).
* Delegated user management by Client Admins is intentionally not implemented.
* Per-IP login rate limiting and account lockout are unchanged.
