# Ration

A shared shopping list and meal planner for households. The list syncs live between phones and keeps working offline in the supermarket. It knows which store sells what and what it cost last time, and it takes the ingredients of the recipes you plan to cook from your recipe site.

- [docs/decisions.md](docs/decisions.md): what we decided and why
- [docs/domain-model.md](docs/domain-model.md): households, products, prices, the list and the recipe plan
- [docs/roadmap.md](docs/roadmap.md): the steps from mockup to first release

The clickable [mockup](https://example.com/mockup) shows the screens and flows, with made-up data. It is private until shared from its page.

## Development

Needs Go, Docker and [watchexec](https://github.com/watchexec/watchexec).

```sh
make dev   # Postgres on port 5433 and the app on http://localhost:8080, restarted on every change
make test  # the tests, against the same Postgres
make reset # an empty development database
```

The first start logs a setup code: open `/login` and create the first user with it, who becomes the instance's admin and creates households on `/instance`.

## Configuration

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | Postgres connection URL. The role must own the database and be neither a superuser nor bypass row-level security. Empty: the libpq variables `PGHOST`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` |
| `RATION_URL` | The app's public URL, such as `https://shopping.example.com`. With `https://`, cookies are secure only |
| `OIDC_ISSUER` | Sign in through this OpenID Connect provider instead of local users. Members of the group `ration-users` may sign in, `ration-admins` are the instance's admins |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The app's client at the provider, with the redirect URL `<RATION_URL>/auth/callback` |
