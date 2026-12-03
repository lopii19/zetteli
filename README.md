# Ration

A shared shopping list and meal planner for households. The list syncs live between phones and keeps working offline in the supermarket. It knows which store sells what and what it cost last time, and it takes the ingredients of the recipes you plan to cook from your recipe site.

- [docs/decisions.md](docs/decisions.md): what we decided and why
- [docs/domain-model.md](docs/domain-model.md): households, products, prices, the list and the recipe plan
- [docs/roadmap.md](docs/roadmap.md): what is planned next

The clickable [mockup](https://example.com/mockup) shows the screens and flows, with made-up data. It is private until shared from its page.

## Development

Needs Go, Docker and [watchexec](https://github.com/watchexec/watchexec).

```sh
make dev   # Postgres on port 5433 and the app on http://localhost:8080, restarted on every change
make test  # the Go and JavaScript tests, against the same Postgres
make e2e   # the app in WebKit as an iPhone, on a new database with the seed (needs Node); not run in CI
make reset # an empty development database
```

`make dev` loads [dev/seed.sql](dev/seed.sql), a made-up household, into an empty database: sign in as `anna` (admin) or `ben` (member), with the name as password.

## Configuration

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | Postgres connection URL. The role must own the database and be neither a superuser nor bypass row-level security. Empty: the libpq variables `PGHOST`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` |
| `RATION_URL` | The app's public URL, such as `https://shopping.example.com`. With `https://`, cookies are secure only |
| `RATION_ADDR` | The address to listen on, `:8080` unless set |
| `RATION_DEV_SEED` | An SQL file loaded into a database without households, for development |
| `RATION_NO_FETCH` | Set, no exchange rates are fetched from [Frankfurter](https://frankfurter.dev/) and no recipes refreshed; otherwise Ration needs HTTPS egress to `api.frankfurter.dev` and to the recipe sites |
| `RATION_FETCH_PRIVATE` | Set, recipes may come from loopback and private addresses, such as a recipe site in the same home network. Link-local addresses are always refused |
| `RATION_LLM_URL`, `RATION_LLM_MODEL`, `RATION_LLM_KEY` | An OpenAI-compatible API, such as LiteLLM's `https://litellm.example/v1`, the model to ask and its key, to match the receipt lines nothing else matches. Without it, members match those by hand |
| `OIDC_ISSUER` | Sign in through this OpenID Connect provider instead of local users. Members of the group `ration-users` may sign in, `ration-admins` are the instance's admins |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The app's client at the provider, with the redirect URL `<RATION_URL>/auth/callback` |
| `OIDC_ACCOUNT_URL` | The provider's page where a user changes their password, such as Authentik's `https://auth.example.com/if/user/#/settings`. Set, the app's "Change password" leads there |
