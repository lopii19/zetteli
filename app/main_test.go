package main

import (
	"cmp"
	"context"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var testDB *pgxpool.Pool

// TestMain recreates the database zetteli_test on the server in TEST_DATABASE_URL (default: the compose.yaml
// database) and migrates it twice, so a migration that is not recorded correctly fails every run.
func TestMain(m *testing.M) {
	ctx := context.Background()
	adminURL := cmp.Or(os.Getenv("TEST_DATABASE_URL"), "postgres://zetteli:zetteli@localhost:5433/postgres?sslmode=disable")
	admin, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		panic(err)
	}
	// The app connects as a plain role that owns its database: row-level security does not bind a superuser.
	for _, sql := range []string{
		"DROP DATABASE IF EXISTS zetteli_test WITH (FORCE)",
		"DROP ROLE IF EXISTS zetteli_test",
		"CREATE ROLE zetteli_test LOGIN PASSWORD 'zetteli'",
		"CREATE DATABASE zetteli_test OWNER zetteli_test",
	} {
		if _, err := admin.Exec(ctx, sql); err != nil {
			panic(err)
		}
	}
	host, port := admin.Config().Host, admin.Config().Port
	admin.Close(ctx)

	if testDB, err = newDB(ctx, fmt.Sprintf("postgres://zetteli_test:zetteli@%s:%d/zetteli_test?sslmode=disable", host, port)); err != nil {
		panic(err)
	}
	for range 2 {
		if err := migrate(ctx, testDB); err != nil {
			panic(err)
		}
	}
	os.Exit(m.Run())
}

// newTestApp empties every table and returns an app on the test database.
func newTestApp(t *testing.T) *app {
	t.Helper()
	ctx := context.Background()
	rows, _ := testDB.Query(ctx, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'")
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := testDB.Exec(ctx, "TRUNCATE "+strings.Join(tables, ", ")+" RESTART IDENTITY CASCADE"); err != nil {
		t.Fatal(err)
	}
	return &app{db: testDB}
}

// loginAs signs in a user that single sign-on vouches for, as the instance's admin or not, and returns the session
// cookie.
func loginAs(t *testing.T, a *app, name string, admin bool) *http.Cookie {
	t.Helper()
	rec := httptest.NewRecorder()
	if err := a.signIn(context.Background(), rec, "test:"+name, name, "", admin); err != nil {
		t.Fatal(err)
	}
	return rec.Result().Cookies()[0]
}

type response struct {
	*http.Response
	body string
}

// request sends a form, or nothing when form is nil.
func request(t *testing.T, h http.Handler, method, target string, form url.Values, cookies ...*http.Cookie) response {
	t.Helper()
	var body string
	if form != nil {
		body = form.Encode()
	}
	return send(t, h, method, target, "application/x-www-form-urlencoded", body, cookies...)
}

func requestJSON(t *testing.T, h http.Handler, method, target, body string, cookies ...*http.Cookie) response {
	t.Helper()
	return send(t, h, method, target, "application/json", body, cookies...)
}

func send(t *testing.T, h http.Handler, method, target, contentType, body string, cookies ...*http.Cookie) response {
	t.Helper()
	var r io.Reader
	if body != "" {
		r = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, target, r)
	if body != "" {
		req.Header.Set("Content-Type", contentType)
	}
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return response{rec.Result(), html.UnescapeString(rec.Body.String())}
}

func expect(t *testing.T, resp response, status int, text string) {
	t.Helper()
	if resp.StatusCode != status || !strings.Contains(resp.body, text) {
		t.Fatalf("%d, want %d with %q\n%s", resp.StatusCode, status, text, resp.body)
	}
}

func cookieNamed(resp response, name string) *http.Cookie {
	for _, c := range resp.Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}
