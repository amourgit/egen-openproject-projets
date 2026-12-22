# OpenProject for EGEN: build, deploy, embed, authenticate

This tree is a fork of `opf/openproject`, based on **`stable/18`** (OpenProject 18.0.2). Everything here builds **from
this tree**; nothing is pulled from `openproject/*` images. Only public base images (Ruby, Node, PostgreSQL, memcached,
nginx) are used, and OpenProject's own `docker/prod/Dockerfile` is used unchanged, so merging upstream stays clean.

| Part | Where | Role |
| --- | --- | --- |
| app image | `docker/prod/Dockerfile`, target `slim` | the Rails app and the Angular front-end, compiled here; runs as `web`, `worker`, `cron` and `seeder` |
| collaboration server | `extensions/op-blocknote-hocuspocus` | real-time collaborative documents, built from this tree (OpenProject's `all-in-one` target would copy an official image instead) |
| edge | `deploy/egen/edge` | nginx: proxy, `/hocuspocus` websocket, EGEN declaration, embedding headers; the build fails if its configuration is invalid |
| compose | `deploy/egen/docker-compose.yml` | PostgreSQL, memcached, seeder, web, worker, cron, hocuspocus, edge; only `edge` is exposed |
| CI | `.github/workflows/egen-images.yml` | tests, builds the three images, publishes `ghcr.io/<owner>/egen-openproject-{web,hocuspocus,edge}` |

## Build and run

```bash
cd deploy/egen
cp .env.example .env     # set POSTGRES_PASSWORD, SECRET_KEY_BASE, COLLABORATIVE_SERVER_SECRET, ADMIN_PASSWORD (openssl rand -hex 32)
docker network ls | grep gateway-network || docker network create gateway-network
docker compose up -d --build
docker compose logs -f seeder
```

The first build is long (Ruby gems, npm packages, the Angular build, asset precompilation): give Docker plenty of RAM
(8 GB or more). The seeder then runs the migrations and seeds the database; `web` starts when it has finished. Open
`http://projets.egen.com` (or `http://localhost:8100` for a local check). Sign in as `admin` with `ADMIN_PASSWORD`; OpenProject asks you to change it at first sign-in. The password is read when
the database is seeded, so changing it in `.env` later changes nothing: use the application.

The build also fetches, at build time, three gems from `github.com/opf` (`md-to-pdf`, `omniauth-openid-connect`,
`omniauth-openid_connect-providers`) and the `@openproject/*` npm packages: they are dependencies, not forks. Mirror them
if you need a fully offline build.

## Which branch

OpenProject's flow is `dev` (unstable), `release/X.Y` (maintenance) and `stable/X` (the branch used to build images and
packages). This fork follows **`stable/18`**; our work lives on `egen/stable-18` (create it from this branch once
validated). To take upstream fixes:

```bash
git remote add upstream https://github.com/opf/openproject.git   # once
git fetch upstream stable/18 --tags
git merge upstream/stable/18      # or a vX.Y.Z tag; then re-run the checks below
```

You now own security fixes for this fork: follow OpenProject's security advisories and merge promptly. Our changes stay
small and isolated: `deploy/egen/`, `.github/workflows/egen-images.yml`, `frontend/src/common/egen/`, two lines in
`frontend/src/main.ts`, one dependency (`@egen-civitas/esm-embed-client`) in `frontend/package.json` and its lock file,
and one method in `app/models/enterprise_token.rb` with its spec.

## Enterprise add-ons without a token

OpenProject develops its Enterprise add-ons under the same GPLv3 as the rest. The OpenID Connect and SAML code
(`modules/openid_connect`, `modules/auth_saml`) is in this tree; what gates it is a single check,
`EnterpriseToken.allows_to?(feature)`. This fork adds one switch to it: the feature keys listed in
`EGEN_UNLOCKED_FEATURES` are allowed, and nothing else is (empty by default: nothing changes).

| Key | What it unlocks |
| --- | --- |
| `sso_auth_providers` | OpenID Connect and SAML sign-in (Keycloak, ...) |
| `ldap_groups` | LDAP group and department synchronisation (plain LDAP sign-in is already in the Community edition) |
| `scim_api` | the SCIM provisioning API |

Other keys are checked the same way (for example `custom_actions`, `team_planner_view`, `baseline_comparison`,
`internal_comments`, `work_package_sharing`, `portfolio_management`, `define_custom_style`): list them in
`EGEN_UNLOCKED_FEATURES` to switch them on. This removes a check, not the Enterprise edition's support, upgrade
assistance or hosted services. If you distribute this version to others, GPLv3 obliges you to give them the source of
your modifications; the OpenProject name and logo are trademarks the licence does not grant, so give your product its own
name and branding or check OpenProject's trademark policy. This is not legal advice.

The variable has no `OPENPROJECT_` prefix on purpose: those variables are read as application settings.

## Sign-in: Keycloak (OIDC) and LDAP

Put extra settings in `deploy/egen/extra.env` (git-ignored, read by every OpenProject container). With
`sso_auth_providers` unlocked, a Keycloak provider can be declared by environment, following
`docs/system-admin-guide/authentication/openid-providers/README.md`:

```shell
OPENPROJECT_OPENID__CONNECT_EGEN_DISPLAY__NAME="EGEN"
OPENPROJECT_OPENID__CONNECT_EGEN_IDENTIFIER="openproject"      # Keycloak client id
OPENPROJECT_OPENID__CONNECT_EGEN_SECRET="<client secret>"
OPENPROJECT_OPENID__CONNECT_EGEN_ISSUER="http://auth.egen.com/authentification/realms/egen"
OPENPROJECT_OPENID__CONNECT_EGEN_AUTHORIZATION__ENDPOINT=".../protocol/openid-connect/auth"
OPENPROJECT_OPENID__CONNECT_EGEN_TOKEN__ENDPOINT=".../protocol/openid-connect/token"
OPENPROJECT_OPENID__CONNECT_EGEN_USERINFO__ENDPOINT=".../protocol/openid-connect/userinfo"
OPENPROJECT_OPENID__CONNECT_EGEN_END__SESSION__ENDPOINT=".../protocol/openid-connect/logout"
OPENPROJECT_OPENID__CONNECT_EGEN_JWKS__URI=".../protocol/openid-connect/certs"
# Keycloak is plain http on the LAN, so tell the provider how to reach it.
OPENPROJECT_OPENID__CONNECT_EGEN_HOST="auth.egen.com"
OPENPROJECT_OPENID__CONNECT_EGEN_SCHEME="http"
OPENPROJECT_OPENID__CONNECT_EGEN_PORT="80"
# Login = preferred_username (LDAP uid, e.g. jdoe); email comes from the email claim.
OPENPROJECT_OPENID__CONNECT_EGEN_ATTRIBUTE__MAP_LOGIN="preferred_username"
OPENPROJECT_OPENID__CONNECT_EGEN_ATTRIBUTE__MAP_EMAIL="email"
OPENPROJECT_OPENID__CONNECT_EGEN_POST__LOGOUT__REDIRECT__URI="http://projets.egen.com/"
```

(underscores in option names are doubled, per the guide; `extra.env` carries the full working set for the `egen`
realm — keep `IDENTIFIER`, `SECRET` and the endpoints in sync with the Keycloak client.)

The env-seeded provider is written to `auth_providers` at seed time: after changing `extra.env`, recreate the
containers and re-run the seeder (`docker compose run --rm seeder bundle exec rake db:seed` or the deployment's
seed step). The redirect URI is `<public URL>/auth/egen/callback` (the slug is the name after
`OPENID__CONNECT_`). Sign-in goes through OmniAuth: the login page renders an auto-submitting POST form to
`/auth/egen` (CSRF-protected — a bare GET is refused by design). LDAP sources are configured in
*Administration > Authentication > LDAP connections*; with `ldap_groups` they can also keep groups and departments
in step with the directory. Users sign in to OpenProject itself, not through the Core.

## Embedding in the EGEN Core (iframe)

Off by default: with `EGEN_FRAME_ANCESTORS` empty, OpenProject keeps refusing to be framed.

| Variable | Role |
| --- | --- |
| `EGEN_FRAME_ANCESTORS` | Shell origin(s) allowed to frame the app. The Core is `http://egen.com` (and `http://esm.egen.com`). |
| `EGEN_PUBLIC_URL` | Public URL of this app (`http://projets.egen.com`). Published as `/egen-config.json`. |
| `EGEN_PLAIN_HTTP_DOMAINS` | Domains (and subdomains) where plain http is accepted in the two values above. Default `egen.com`; https is always accepted, and so is http on localhost. |

OpenProject sends `frame-ancestors 'self'` in its own nonce-based Content-Security-Policy and
`X-Frame-Options: SAMEORIGIN`. The edge drops the second and inserts the allowed origins right after `'self'` in the
first, leaving every other directive untouched. It also publishes the allowed origins (`/egen-host-origins.json`) and the
declaration (`/egen-config.json`). The front-end (`frontend/src/common/egen/`) then connects to the Core through the embed
SDK, only inside an iframe, and asks for **navigation** only: the Core's address bar and OpenProject's show the same
page (the Angular router and Turbo both use the History API). An origin is a bare `scheme://host[:port]`: a path,
credentials or a look-alike host (`notegen.com`, `egen.com.evil.org`) is refused and logged at start.

**Cookies.** OpenProject's session cookie is `SameSite=Lax`, so the app and the Core must share the registrable domain:
`projets.egen.com` and `egen.com` do. Keep every EGEN app on a subdomain of the Core's domain.

**Hosts.** OpenProject refuses any `Host` header other than `OPENPROJECT_HOST__NAME` and the additional host names
(`web`, `localhost`, `127.0.0.1` here). Behind Traefik the host is `projets.egen.com`, so set `OPENPROJECT_HOST__NAME`
and `APP_HOST` to the same value.

**Rights through the gateway.** Authorisation by the platform's gateway (SpiceDB check before a request reaches
OpenProject) can only add refusals: OpenProject keeps its own roles and memberships. Filtering lists (projects, search,
notifications) needs the response filtered or the query constrained, and the gateway needs the objects' parents (a work
package belongs to a project): OpenProject's `webhooks` module can feed those relationships to SpiceDB.

## Checks

```bash
node --test deploy/egen/edge/40-egen-embed.test.mjs                       # edge embedding script
cd frontend && npx ng test --watch=false --include='src/common/egen/**'  # front-end integration
bundle exec rspec spec/models/enterprise_token_egen_unlocked_features_spec.rb
```
