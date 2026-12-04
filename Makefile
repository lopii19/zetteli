# The app connects as a plain role that owns its database: row-level security, which keeps the households apart, does
# not bind the superuser the container starts with.
export DATABASE_URL = postgres://zetteli_app:zetteli@localhost:5433/zetteli
PSQL = docker compose exec db psql -U zetteli -d postgres
# Made-up data, loaded into an empty database: sign in as anna or ben, with the name as password.
export ZETTELI_DEV_SEED = dev/seed.sql
# The seed's exchange rate is made up; `make dev ZETTELI_NO_FETCH=` fetches Frankfurter's.
export ZETTELI_NO_FETCH = 1
WATCH = watchexec --exts go,html,json,sql,css,js

.PHONY: dev test e2e e2e-db screenshots watch-test db reset

# App on http://localhost:8080, restarted on every change. The first start logs the setup code for the first user.
dev: db
	$(WATCH) --restart -- go run ./app

test: db
	go test ./...
	node --test app/jstest/

# The app in WebKit as an iPhone, on a new database with the seed.
e2e: e2e-db
	cd e2e && npm ci --silent && npx playwright test

# The README's screenshots in docs/screenshots, taken the same way.
screenshots: e2e-db
	cd e2e && npm ci --silent && SCREENSHOTS=1 npx playwright test screenshots.spec.js

e2e-db: db
	$(PSQL) -qc 'DROP DATABASE IF EXISTS zetteli_e2e WITH (FORCE)' -c 'CREATE DATABASE zetteli_e2e OWNER zetteli_app'

watch-test: db
	$(WATCH) --clear -- go test ./...

db:
	docker compose up --detach --wait db
	$(PSQL) -qc "DO \$$\$$ BEGIN CREATE ROLE zetteli_app LOGIN PASSWORD 'zetteli'; EXCEPTION WHEN duplicate_object THEN NULL; END \$$\$$"
	$(PSQL) -qc "ALTER DATABASE zetteli OWNER TO zetteli_app"

# Empty development database; the next `make dev` seeds it again.
reset: db
	$(PSQL) -c 'DROP DATABASE zetteli WITH (FORCE)' -c 'CREATE DATABASE zetteli OWNER zetteli_app'
