package main

import (
	"context"
	"crypto/rand"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

type householdKey struct{}

// withHousehold makes every query run with ctx see and write the rows of that household only; see
// migrations/002_households.sql.
func withHousehold(ctx context.Context, household string) context.Context {
	return context.WithValue(ctx, householdKey{}, household)
}

// allHouseholds is for the app's own work across households: migrations, finding a user's households and the
// instance's administration.
func allHouseholds(ctx context.Context) context.Context { return withHousehold(ctx, "all") }

// newDB opens the database. Every connection taken from it is set to the household of the context it is taken
// with, or to none, so a query that forgot its household sees nothing.
func newDB(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.PrepareConn = func(ctx context.Context, c *pgx.Conn) (bool, error) {
		household, _ := ctx.Value(householdKey{}).(string)
		// Nothing but this sets it for longer than a transaction, so a connection still set to the household is left as it is.
		if set, ok := c.PgConn().CustomData()["household"]; ok && set == household {
			return true, nil
		}
		delete(c.PgConn().CustomData(), "household")
		if _, err := c.Exec(ctx, "SELECT set_config('ration.household', $1, false)", household); err != nil {
			return false, err
		}
		c.PgConn().CustomData()["household"] = household
		return true, nil
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}

// migrationLock is an arbitrary pg_advisory_xact_lock key, so replicas starting together migrate one at a time.
const migrationLock = 7061002

func migrate(ctx context.Context, db *pgxpool.Pool) error {
	ctx = allHouseholds(ctx)
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Row-level security keeps the households apart, and it does not bind these roles.
	var unbound bool
	if err := tx.QueryRow(ctx, "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user").Scan(&unbound); err != nil {
		return err
	}
	if unbound {
		return errors.New("the database user is a superuser or bypasses row-level security: connect as a plain role that owns the database")
	}
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", migrationLock); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)"); err != nil {
		return err
	}
	files, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}
	for _, f := range files {
		var done bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT FROM schema_migrations WHERE name = $1)", f).Scan(&done); err != nil {
			return err
		}
		if done {
			continue
		}
		sql, err := migrations.ReadFile(f)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("%s: %w", f, err)
		}
		if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations VALUES ($1)", f); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// devSeed loads the SQL file at path into a database without households, for local development. Its users sign in
// as local users with their name in lower case as password: shorter than a real password may be, and nothing to keep
// secret.
func devSeed(ctx context.Context, db *pgxpool.Pool, path string) error {
	ctx = allHouseholds(ctx)
	var empty bool
	if err := db.QueryRow(ctx, "SELECT NOT EXISTS (SELECT FROM households)").Scan(&empty); err != nil || !empty {
		return err
	}
	sql, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if _, err := db.Exec(ctx, string(sql)); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	rows, _ := db.Query(ctx, "SELECT id, name FROM users WHERE password IS NULL")
	type seeded struct {
		ID   int64
		Name string
	}
	users, err := pgx.CollectRows(rows, pgx.RowToStructByPos[seeded])
	if err != nil {
		return err
	}
	for _, u := range users {
		salt := make([]byte, 16)
		rand.Read(salt)
		if _, err := db.Exec(ctx, "UPDATE users SET password = $2, salt = $3 WHERE id = $1", u.ID, hashPassword(strings.ToLower(u.Name), salt), salt); err != nil {
			return err
		}
	}
	return nil
}
