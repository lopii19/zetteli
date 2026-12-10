package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func localLoginForm(name, password string) url.Values {
	return url.Values{"name": {name}, "password": {password}}
}

func TestLocalUsers(t *testing.T) {
	passwordIterations = 1000
	a := newTestApp(t)
	h := a.routes()
	de := translations["de"]
	// Every replica that starts while there is no user logs the same code.
	var code, again string
	for _, c := range []*string{&code, &again} {
		if err := a.newSetupCode(context.Background()); err != nil {
			t.Fatal(err)
		}
		if err := testDB.QueryRow(context.Background(), "SELECT code FROM setup").Scan(c); err != nil {
			t.Fatal(err)
		}
	}
	if code == "" || code != again {
		t.Fatalf("setup codes %q and %q", code, again)
	}

	// An instance without a user asks for the first one, and for the code from its log.
	expect(t, request(t, h, "GET", "/login", nil), http.StatusOK, de["login.setup"])
	first := localLoginForm("Anna", "correct horse battery")
	first.Set("code", "wrong")
	expect(t, request(t, h, "POST", "/login", first), http.StatusUnprocessableEntity, de["error.setup_code"])
	first.Set("code", code)
	short := localLoginForm("Anna", "short")
	short.Set("code", code)
	expect(t, request(t, h, "POST", "/login", short), http.StatusUnprocessableEntity, de["error.password_short"])
	resp := request(t, h, "POST", "/login", first)
	created := resp
	anna := cookieNamed(resp, sessionCookie)
	if resp.StatusCode != http.StatusSeeOther || anna == nil {
		t.Fatalf("creating the first user: %d, cookie %v", resp.StatusCode, anna)
	}
	// She is the instance's admin, and the page is a sign-in from now on: nobody else can make themselves one.
	expect(t, request(t, h, "GET", "/instance", nil, anna), http.StatusOK, de["instance.users"])
	expect(t, request(t, h, "GET", "/api/me", nil, anna), http.StatusOK, `"admin":true,"guest":false,"local":true,"left_handed":false,"colour":"","account_url":"","households":[]`)
	if page := request(t, h, "GET", "/login", nil).body; strings.Contains(page, de["login.setup"]) {
		t.Errorf("the setup is still offered:\n%s", page)
	}
	second := localLoginForm("Eve", "another long password")
	second.Set("code", first.Get("code"))
	expect(t, request(t, h, "POST", "/login", second), http.StatusUnauthorized, de["error.login"])

	// She creates Carla and a household with Carla as its admin.
	carlaForm := url.Values{"name": {"Carla"}, "password": {"carlas first password"}}
	expect(t, request(t, h, "POST", "/instance/users", carlaForm, anna), http.StatusSeeOther, "")
	expect(t, request(t, h, "POST", "/instance/users", carlaForm, anna), http.StatusUnprocessableEntity, de["error.user_exists"])
	expect(t, request(t, h, "POST", "/instance/households", url.Values{"name": {"Muster"}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}, "admin": {"Carla"}}, anna), http.StatusSeeOther, "")
	signIn := func(name, password string) *http.Cookie {
		t.Helper()
		resp := request(t, h, "POST", "/login", localLoginForm(name, password))
		if resp.StatusCode != http.StatusSeeOther {
			t.Fatalf("signing in as %s: %d\n%s", name, resp.StatusCode, resp.body)
		}
		return cookieNamed(resp, sessionCookie)
	}
	expect(t, request(t, h, "GET", "/instance/users/2", nil, anna), http.StatusOK, "<h1>Carla</h1>")
	// A user's page names the households they are in.
	expect(t, request(t, h, "GET", "/instance/users/2", nil, anna), http.StatusOK, `href="/instance/households/1">Muster</a>`)
	carla := signIn("carla", "carlas first password") // The name is not case sensitive.
	expect(t, request(t, h, "GET", "/api/me", nil, carla), http.StatusOK, `"name":"Muster"`)
	if resp := request(t, h, "POST", "/instance/users", carlaForm, carla); resp.StatusCode != http.StatusForbidden {
		t.Errorf("a household's admin creates users: %d", resp.StatusCode)
	}

	// Carla changes her password: the old one stops working.
	expect(t, requestJSON(t, h, "PUT", "/api/me/password", `{"current":"not it","password":"carlas second password"}`, carla), http.StatusUnprocessableEntity, "error.password_wrong")
	expect(t, requestJSON(t, h, "PUT", "/api/me/password", `{"current":"carlas first password","password":"short"}`, carla), http.StatusUnprocessableEntity, "error.password_short")
	expect(t, requestJSON(t, h, "PUT", "/api/me/password", `{"current":"carlas first password","password":"carlas second password"}`, carla), http.StatusNoContent, "")
	expect(t, request(t, h, "POST", "/login", localLoginForm("Carla", "carlas first password")), http.StatusUnauthorized, de["error.login"])
	signIn("Carla", "carlas second password")
	// She changes her name, and signs in by the new one from then on.
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":"Anna"}`, carla), http.StatusUnprocessableEntity, "error.duplicate")
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":"Carla M"}`, carla), http.StatusNoContent, "")
	expect(t, request(t, h, "POST", "/login", localLoginForm("Carla", "carlas second password")), http.StatusUnauthorized, de["error.login"])
	signIn("carla m", "carlas second password")
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":"Carla"}`, carla), http.StatusNoContent, "")

	// Anna makes her an admin of the instance, gives her a new password, which signs her out, and takes her access away.
	update := func(form url.Values) response {
		t.Helper()
		return request(t, h, "POST", "/instance/users/2", form, anna)
	}
	expect(t, update(url.Values{"admin": {"1"}, "active": {"1"}, "password": {"reset by anna, new"}}), http.StatusSeeOther, "")
	if resp := request(t, h, "GET", "/", nil, carla); resp.StatusCode != http.StatusSeeOther {
		t.Errorf("Carla's session after her password was reset: %d", resp.StatusCode)
	}
	carla = signIn("Carla", "reset by anna, new")
	expect(t, request(t, h, "GET", "/instance", nil, carla), http.StatusOK, "")
	expect(t, update(url.Values{"admin": {"1"}}), http.StatusSeeOther, "")
	if resp := request(t, h, "GET", "/", nil, carla); resp.StatusCode != http.StatusSeeOther {
		t.Errorf("an inactive user's session: %d", resp.StatusCode)
	}
	expect(t, request(t, h, "POST", "/login", localLoginForm("Carla", "reset by anna, new")), http.StatusUnauthorized, de["error.login"])

	// The only admin who can sign in stays one, and cannot be deleted or deactivated.
	for name, resp := range map[string]response{
		"demoted":     request(t, h, "POST", "/instance/users/1", url.Values{"active": {"1"}}, anna),
		"deactivated": request(t, h, "POST", "/instance/users/1", url.Values{"admin": {"1"}}, anna),
		"deleted":     request(t, h, "POST", "/instance/users/1/delete", nil, anna),
	} {
		if resp.StatusCode != http.StatusUnprocessableEntity || !strings.Contains(resp.body, de["error.last_admin"]) {
			t.Errorf("the last admin %s: %d", name, resp.StatusCode)
		}
	}
	// Carla can be deleted, and her membership goes with her.
	expect(t, request(t, h, "POST", "/instance/users/2/delete", nil, anna), http.StatusSeeOther, "")
	var members int
	if err := testDB.QueryRow(allHouseholds(context.Background()), "SELECT count(*) FROM household_members").Scan(&members); err != nil || members != 0 {
		t.Errorf("%d members (%v), want none", members, err)
	}

	// Five wrong passwords lock a user for a while, the right one included.
	for i := range maxFailures {
		expect(t, request(t, h, "POST", "/login", localLoginForm("Anna", fmt.Sprint("guess ", i))), http.StatusUnauthorized, de["error.login"])
	}
	expect(t, request(t, h, "POST", "/login", localLoginForm("Anna", "correct horse battery")), http.StatusTooManyRequests, de["error.login_locked"])

	// But not in a browser she has signed in with before: whoever guesses at her name cannot keep her out.
	resp = request(t, h, "POST", "/login", localLoginForm("Anna", "correct horse battery"), cookieNamed(created, deviceCookie))
	if resp.StatusCode != http.StatusSeeOther {
		t.Fatalf("signing in from a known browser while locked: %d", resp.StatusCode)
	}
	// Its cookie is new with every sign-in, and five wrong passwords from it void it.
	device := cookieNamed(resp, deviceCookie)
	if device == nil || device.Value == cookieNamed(created, deviceCookie).Value {
		t.Fatalf("device cookie not renewed: %v", device)
	}
	// That browser greets her and asks only for her password, unless someone else signs in; a new one asks for a name.
	expect(t, request(t, h, "GET", "/login", nil, device), http.StatusOK, de["login.welcome"]+", Anna")
	expect(t, request(t, h, "GET", "/login", nil, device), http.StatusOK, `<input name="name" value="anna" autocomplete="username" hidden>`)
	// The greeting is in the language she picked, whatever the browser asks for.
	for _, l := range [][2]string{{"en", translations["en"]["login.welcome"]}, {"", de["login.welcome"]}} {
		if _, err := testDB.Exec(context.Background(), "UPDATE users SET language = NULLIF($1, '') WHERE name = 'Anna'", l[0]); err != nil {
			t.Fatal(err)
		}
		expect(t, request(t, h, "GET", "/login", nil, device), http.StatusOK, l[1]+", Anna")
	}
	expect(t, request(t, h, "GET", "/login?other", nil, device), http.StatusOK, `autocomplete="username"`)
	expect(t, request(t, h, "GET", "/login", nil), http.StatusOK, `autocomplete="username"`)
	for i := range maxFailures {
		// She typed no name there, so only the password can be wrong.
		expect(t, request(t, h, "POST", "/login", localLoginForm("Anna", fmt.Sprint("guess ", i)), device), http.StatusUnauthorized, de["error.password"])
	}
	for i := range maxFailures {
		request(t, h, "POST", "/login", localLoginForm("Anna", fmt.Sprint("guess ", i)))
	}
	expect(t, request(t, h, "POST", "/login", localLoginForm("Anna", "correct horse battery"), device), http.StatusTooManyRequests, de["error.login_locked"])
}

func TestSingleSignOnLeavesUsersToTheProvider(t *testing.T) {
	a := newTestApp(t)
	a.oidc = &oidcLogin{}
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	for _, path := range []string{"/instance/users", "/instance/users/1", "/instance/users/1/delete", "/login"} {
		if resp := request(t, h, "POST", path, url.Values{"name": {"Eve"}, "password": {"a long password"}, "admin": {"1"}}, anna); resp.StatusCode != http.StatusNotFound {
			t.Errorf("POST %s: %d, want 404", path, resp.StatusCode)
		}
	}
	expect(t, request(t, h, "GET", "/instance/users/1", nil, anna), http.StatusNotFound, "")
	expect(t, requestJSON(t, h, "PUT", "/api/me/password", `{"current":"","password":"a long password"}`, anna), http.StatusNotFound, "")
	// The instance's page shows who signed in, without anything to change.
	page := request(t, h, "GET", "/instance", nil, anna).body
	if !strings.Contains(page, `<span class="name">Anna</span>`) || strings.Contains(page, `href="/instance/users/`) || strings.Contains(page, `action="/instance/users`) {
		t.Errorf("logins with single sign-on:\n%s", page)
	}
}
