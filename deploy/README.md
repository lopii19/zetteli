# Running Zetteli

Zetteli is one Go binary with its web app built in. It needs Postgres, and HTTPS egress to `api.frankfurter.dev` and to the recipe sites you import from. The image is `ghcr.io/lopii19/zetteli`, for amd64 and arm64.

The database role must own its database and be neither a superuser nor bypass row-level security, which keeps households apart. Migrations run at startup. Without single sign-on, the first visitor creates the admin with a setup code from the log.

An installed app needs HTTPS, so put Zetteli behind TLS and set `ZETTELI_URL` to the address people open.

## Docker Compose

[compose.yaml](compose.yaml) runs Zetteli and Postgres on one machine:

```sh
curl -O https://raw.githubusercontent.com/lopii19/zetteli/main/deploy/compose.yaml
printf 'POSTGRES_PASSWORD=%s\nZETTELI_DB_PASSWORD=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 16)" > .env
docker compose up -d
docker compose logs zetteli   # the setup code for the first user
```

## Kubernetes

The Helm chart in [helm/zetteli](helm/zetteli) is published with every release as `oci://ghcr.io/lopii19/charts/zetteli`, at the release's version. [values.yaml](helm/zetteli/values.yaml) describes every value.

### With a database of its own

With the [CloudNativePG](https://cloudnative-pg.io/) operator in the cluster, the chart creates a Postgres cluster named `<release>-db` and connects the app to it:

```sh
helm install zetteli oci://ghcr.io/lopii19/charts/zetteli \
  --set env.ZETTELI_URL=https://shopping.example.com \
  --set postgres.enabled=true \
  --set ingress.enabled=true --set ingress.host=shopping.example.com
kubectl logs deploy/zetteli   # the setup code for the first user
```

CloudNativePG generates the owner's password into the secret `<release>-db-app`. To bring your own, such as one an ExternalSecret writes, create a `kubernetes.io/basic-auth` secret with `username` and `password` and set `postgres.existingSecret` to its name. `postgres.instances: 2` or more adds replicas on separate nodes.

### With an existing database

Without `postgres.enabled`, give the app its connection in a secret:

```sh
kubectl create secret generic zetteli --from-literal=DATABASE_URL=postgres://zetteli:<password>@<host>/zetteli
helm install zetteli oci://ghcr.io/lopii19/charts/zetteli \
  --set env.ZETTELI_URL=https://shopping.example.com \
  --set 'envFrom[0].secretRef.name=zetteli' \
  --set ingress.enabled=true --set ingress.host=shopping.example.com
```

### Traffic and availability

- `ingress` makes an Ingress, `httpRoute` a Gateway API HTTPRoute attached to the gateways in `httpRoute.parentRefs`. Leave both off when something else routes to the Service.
- `networkPolicy.enabled` lets the app reach DNS, Postgres on 5432 and HTTP and HTTPS anywhere, and nothing else. Add `networkPolicy.extraEgress` rules for an OpenID Connect provider, a language model or a database on other ports.
- Replicas share live updates through Postgres, so `replicas` can be more than one. With more than one, the chart adds a PodDisruptionBudget that keeps one running; spread them with `topologySpreadConstraints`.
- `image.digest` pins the image on top of its tag.

## Configuration

Zetteli reads its settings from environment variables. In the chart, set plain ones under `env` and secrets through `envFrom`.

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | Postgres connection URL. The role must own the database and be neither a superuser nor bypass row-level security. Empty: the libpq variables `PGHOST`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` |
| `ZETTELI_URL` | The app's public URL, such as `https://shopping.example.com`. With `https://`, cookies are secure only |
| `ZETTELI_ADDR` | The address to listen on, `:8080` unless set |
| `ZETTELI_DEV_SEED` | An SQL file loaded into a database without households, for development |
| `ZETTELI_NO_FETCH` | Set, no exchange rates are fetched from [Frankfurter](https://frankfurter.dev/) and no recipes refreshed; otherwise Zetteli needs HTTPS egress to `api.frankfurter.dev` and to the recipe sites |
| `ZETTELI_FETCH_PRIVATE` | Set, recipes may come from loopback and private addresses, such as a recipe site in the same home network. Link-local addresses are always refused |
| `ZETTELI_LLM_URL`, `ZETTELI_LLM_MODEL`, `ZETTELI_LLM_KEY` | An OpenAI-compatible API, such as LiteLLM's `https://litellm.example/v1`, the model to ask and its key. The model proposes products for the receipt lines nothing else matches and gets those lines with the candidates' names. It also reads the recipe in a TikTok caption Zetteli finds no ingredients in and gets the caption. Without it, members match those lines by hand, and such a TikTok can only be planned as a link |
| `OIDC_ISSUER` | Sign in through this OpenID Connect provider instead of local users. Members of the group `zetteli-users` may sign in, `zetteli-admins` are the instance's admins |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The app's client at the provider, with the redirect URL `<ZETTELI_URL>/auth/callback` |
| `OIDC_ACCOUNT_URL` | The provider's page where a user changes their password, such as Authentik's `https://auth.example.com/if/user/#/settings`. Set, the app's "Change password" leads there |
