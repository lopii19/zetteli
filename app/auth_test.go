package main

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
)

func TestHealthz(t *testing.T) {
	expect(t, request(t, newTestApp(t).routes(), "GET", "/healthz", nil), http.StatusOK, "ok")
}

// Without a session, a page leads to the sign-in, and the app's requests are told so.
func TestSignedOut(t *testing.T) {
	h := newTestApp(t).routes()
	if resp := request(t, h, "GET", "/", nil); resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != "/login" {
		t.Fatalf("got %d to %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	expect(t, request(t, h, "GET", "/api/me", nil), http.StatusUnauthorized, `"error":"error.signed_out"`)
	expect(t, request(t, h, "GET", "/api/households/1/members", nil), http.StatusUnauthorized, "")
}

func TestLogout(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	expect(t, request(t, h, "GET", "/", nil, anna), http.StatusOK, `<script src="/static/app.js" type="module">`)
	if resp := request(t, h, "GET", "/login", nil, anna); resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != "/" {
		t.Errorf("the sign-in page with a session: %d to %q", resp.StatusCode, resp.Header.Get("Location"))
	}

	resp := request(t, h, "POST", "/logout", nil, anna)
	if resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != "/logged-out" {
		t.Fatalf("logout: %d to %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	if c := cookieNamed(resp, sessionCookie); c == nil || c.MaxAge >= 0 {
		t.Errorf("session cookie not cleared: %+v", c)
	}
	if resp := request(t, h, "GET", "/", nil, anna); resp.Header.Get("Location") != "/login" {
		t.Errorf("old session after logout: %d to %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	expect(t, request(t, h, "GET", "/logged-out", nil), http.StatusOK, translations["de"]["loggedout.message"])
}

// The language follows the browser until the user picks one, which applies on every device.
func TestLanguage(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	english := func() response {
		req := httptest.NewRequest("GET", "/instance", nil)
		req.Header.Set("Accept-Language", "en-GB,en;q=0.9")
		req.AddCookie(anna)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return response{rec.Result(), rec.Body.String()}
	}
	expect(t, english(), http.StatusOK, `<html lang="en">`)
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"language":"fr"}`, anna), http.StatusUnprocessableEntity, "")
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"language":"de"}`, anna), http.StatusNoContent, "")
	expect(t, english(), http.StatusOK, `<html lang="de">`)
	expect(t, request(t, h, "GET", "/api/me", nil, anna), http.StatusOK, `"language":"de"`)
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"language":""}`, anna), http.StatusNoContent, "")
	expect(t, english(), http.StatusOK, `<html lang="en">`)
}

func TestAccessFromGroups(t *testing.T) {
	tests := []struct {
		groups    []string
		admin, ok bool
	}{
		{nil, false, false},
		{[]string{"family"}, false, false},
		{[]string{"zetteli-users"}, false, true},
		{[]string{"zetteli-admins", "zetteli-users"}, true, true},
		{[]string{"zetteli-admins"}, true, true},
	}
	for _, tt := range tests {
		admin, ok := accessFromGroups(tt.groups)
		if admin != tt.admin || ok != tt.ok {
			t.Errorf("accessFromGroups(%v) = %v, %v; want %v, %v", tt.groups, admin, ok, tt.admin, tt.ok)
		}
	}
}

func TestOIDCLogin(t *testing.T) {
	idp := newFakeIDP(t)
	a := newTestApp(t)
	var err error
	if a.oidc, err = newOIDCLogin(context.Background(), idp.URL, "zetteli", "secret", "http://app/auth/callback"); err != nil {
		t.Fatal(err)
	}
	h := a.routes()

	// The sign-in page names the provider; its button starts the redirect.
	expect(t, request(t, h, "GET", "/login", nil), http.StatusOK, `href="/login?go"`)

	start := func() (url.Values, *http.Cookie) {
		resp := request(t, h, "GET", "/login?go", nil)
		loc, _ := url.Parse(resp.Header.Get("Location"))
		if resp.StatusCode != http.StatusFound || !strings.HasPrefix(loc.String(), idp.URL+"/authorize") {
			t.Fatalf("login: %d to %s", resp.StatusCode, loc)
		}
		q := loc.Query()
		if q.Get("code_challenge") == "" || q.Get("nonce") == "" {
			t.Fatalf("authorize URL without PKCE or nonce: %s", loc)
		}
		return q, cookieNamed(resp, oidcCookie)
	}

	t.Run("member signs in", func(t *testing.T) {
		q, c := start()
		idp.claims = map[string]any{"sub": "u1", "name": "David", "nonce": q.Get("nonce"), "groups": []string{"zetteli-users"}}
		resp := request(t, h, "GET", "/auth/callback?code=x&state="+q.Get("state"), nil, c)
		session := cookieNamed(resp, sessionCookie)
		if resp.StatusCode != http.StatusSeeOther || session == nil {
			t.Fatalf("callback: %d %s", resp.StatusCode, resp.body)
		}
		// Whoever the provider admits is in no household until a household's admin adds them.
		expect(t, request(t, h, "GET", "/api/me", nil, session), http.StatusOK, `"name":"David","language":"","admin":false,"guest":false,"local":false,"left_handed":false,"colour":"","account_url":"","households":[]`)
		var admin bool
		if err := testDB.QueryRow(context.Background(), "SELECT admin FROM users WHERE subject = 'u1'").Scan(&admin); err != nil || admin {
			t.Fatalf("instance admin %v, %v", admin, err)
		}
		// Signing out ends the session here and goes on to the provider, to end its session too.
		out := request(t, h, "POST", "/logout", nil, session)
		if out.StatusCode != http.StatusSeeOther || out.Header.Get("Location") != idp.URL+"/end-session" {
			t.Errorf("signing out: %d to %q", out.StatusCode, out.Header.Get("Location"))
		}
		if csp := out.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "form-action 'self' "+idp.URL+";") {
			t.Errorf("the redirect to the provider is blocked by form-action: %s", csp)
		}
		if resp := request(t, h, "GET", "/", nil, session); resp.Header.Get("Location") != "/login" {
			t.Errorf("the session after signing out: %d", resp.StatusCode)
		}
	})

	// A provider without the profile scope sends no name; the login is then known by its email rather than by nothing.
	t.Run("email stands in for a missing name", func(t *testing.T) {
		q, c := start()
		idp.claims = map[string]any{"sub": "u3", "email": "user@example.com", "nonce": q.Get("nonce"), "groups": []string{"zetteli-users"}}
		if resp := request(t, h, "GET", "/auth/callback?code=x&state="+q.Get("state"), nil, c); resp.StatusCode != http.StatusSeeOther {
			t.Fatalf("callback: %d %s", resp.StatusCode, resp.body)
		}
		var name string
		if err := testDB.QueryRow(context.Background(), "SELECT name FROM users WHERE subject = 'u3'").Scan(&name); err != nil || name != "user@example.com" {
			t.Fatalf("name %q, %v", name, err)
		}
	})

	t.Run("wrong state is rejected", func(t *testing.T) {
		_, c := start()
		if resp := request(t, h, "GET", "/auth/callback?code=x&state=forged", nil, c); resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("status %d", resp.StatusCode)
		}
	})

	t.Run("wrong nonce is rejected", func(t *testing.T) {
		q, c := start()
		idp.claims = map[string]any{"sub": "u1", "name": "David", "nonce": "replayed", "groups": []string{"zetteli-users"}}
		if resp := request(t, h, "GET", "/auth/callback?code=x&state="+q.Get("state"), nil, c); resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("status %d", resp.StatusCode)
		}
	})

	t.Run("user outside zetteli is refused", func(t *testing.T) {
		q, c := start()
		idp.claims = map[string]any{"sub": "u2", "name": "Eve", "nonce": q.Get("nonce"), "groups": []string{"family"}}
		if resp := request(t, h, "GET", "/auth/callback?code=x&state="+q.Get("state"), nil, c); resp.StatusCode != http.StatusForbidden {
			t.Fatalf("status %d", resp.StatusCode)
		}
	})
}

type fakeIDP struct {
	*httptest.Server
	claims map[string]any
}

// newFakeIDP serves OIDC discovery, keys and a token endpoint that returns an ID token with idp.claims.
func newFakeIDP(t *testing.T) *fakeIDP {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, (&jose.SignerOptions{}).WithHeader("kid", "k1"))
	if err != nil {
		t.Fatal(err)
	}
	idp := &fakeIDP{}
	mux := http.NewServeMux()
	idp.Server = httptest.NewServer(mux)
	t.Cleanup(idp.Close)
	writeJSON := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("GET /.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{
			"issuer":                                idp.URL,
			"authorization_endpoint":                idp.URL + "/authorize",
			"token_endpoint":                        idp.URL + "/token",
			"jwks_uri":                              idp.URL + "/keys",
			"end_session_endpoint":                  idp.URL + "/end-session",
			"id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("GET /keys", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, KeyID: "k1", Algorithm: "RS256", Use: "sig"}}})
	})
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("code_verifier") == "" {
			http.Error(w, "missing PKCE verifier", http.StatusBadRequest)
			return
		}
		claims := map[string]any{"iss": idp.URL, "aud": "zetteli", "exp": time.Now().Add(time.Minute).Unix(), "iat": time.Now().Unix()}
		for k, v := range idp.claims {
			claims[k] = v
		}
		payload, _ := json.Marshal(claims)
		sig, err := signer.Sign(payload)
		if err != nil {
			t.Error(err)
			return
		}
		token, _ := sig.CompactSerialize()
		writeJSON(w, map[string]any{"access_token": "at", "token_type": "Bearer", "id_token": token})
	})
	return idp
}
