# The app connects as a plain role that owns its database: row-level security, which keeps the households apart, does
# not bind the superuser the container starts with.
export DATABASE_URL = postgres://ration_app:ration@localhost:5433/ration
PSQL = docker compose exec db psql -U ration -d postgres
WATCH = watchexec --exts go,html,json,sql,css,js

.PHONY: dev test watch-test db reset

# App on http://localhost:8080, restarted on every change. The first start logs the setup code for the first user.
dev: db
	$(WATCH) --restart -- go run ./app

test: db
	go test ./...

watch-test: db
	$(WATCH) --clear -- go test ./...

db:
	docker compose up --detach --wait db
	$(PSQL) -qc "DO \$$\$$ BEGIN CREATE ROLE ration_app LOGIN PASSWORD 'ration'; EXCEPTION WHEN duplicate_object THEN NULL; END \$$\$$"
	$(PSQL) -qc "ALTER DATABASE ration OWNER TO ration_app"

# Empty development database.
reset: db
	$(PSQL) -c 'DROP DATABASE ration WITH (FORCE)' -c 'CREATE DATABASE ration OWNER ration_app'
