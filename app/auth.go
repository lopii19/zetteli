package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
)

type user struct {
	ID       int64
	Name     string
	Admin    bool
	Language string
	// LeftHanded puts the app's buttons on the left, on every device.
	LeftHanded bool
	// Colour is the one the others see the user in, or empty for one of the app's four.
	Colour string
	// Stay is the stay a guest came with, who has no login; 0 for everyone else.
	Stay int64
}

const (
	sessionCookie = "session"
	oidcCookie    = "oidc"
	// Long, because an expired session in the supermarket means no sync until someone signs in again. The groups are
	// only read at sign-in, so someone removed from zetteli-users keeps access this long unless a household admin
	// removes them first.
	sessionTTL = 30 * 24 * time.Hour
)

type oidcLogin struct {
	config   oauth2.Config
	verifier *oidc.IDTokenVerifier
	// Where the provider ends its own session, if it says so.
	endSession string
	// The provider's host, which the page for the signed out names.
	host string
}

func newOIDCLogin(ctx context.Context, issuer, clientID, clientSecret, redirectURL string) (*oidcLogin, error) {
	p, err := oidc.NewProvider(ctx, issuer)
	if err != nil {
		return nil, err
	}
	var discovery struct {
		EndSession string `json:"end_session_endpoint"`
	}
	if err := p.Claims(&discovery); err != nil {
		return nil, err
	}
	host, _ := url.Parse(issuer)
	return &oidcLogin{
		endSession: discovery.EndSession,
		host:       host.Host,
		config: oauth2.Config{
			ClientID:     clientID,
			ClientSecret: clientSecret,
			RedirectURL:  redirectURL,
			Endpoint:     p.Endpoint(),
			Scopes:       []string{oidc.ScopeOpenID, "profile", "email", "groups"},
		},
		verifier: p.Verifier(&oidc.Config{ClientID: clientID}),
	}, nil
}

// accessFromGroups reads from the provider's groups whether a login may use the instance, as one of zetteli-users,
// and whether as its admin, as one of zetteli-admins. What someone may do in a household is its admins' to say.
func accessFromGroups(groups []string) (admin, ok bool) {
	admin = slices.Contains(groups, "zetteli-admins")
	return admin, admin || slices.Contains(groups, "zetteli-users")
}

func (a *app) login(w http.ResponseWriter, r *http.Request) {
	// Whoever is signed in has nothing to do here: an app that asked them to sign in again, while another tab already
	// had, goes on.
	if u, _ := a.sessionUser(r); u != nil {
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	if a.local() {
		a.renderLogin(w, r, "", 0)
		return
	}
	// The page first, so that nobody lands on the provider's sign-in without seeing what it is for; its button comes
	// back with ?go.
	if !r.URL.Query().Has("go") {
		a.render(w, r, "loggedout", map[string]any{"Provider": a.oidc.host})
		return
	}
	state, verifier, nonce := rand.Text(), oauth2.GenerateVerifier(), rand.Text()
	http.SetCookie(w, &http.Cookie{
		Name: oidcCookie, Value: state + "." + verifier + "." + nonce, Path: "/auth/callback",
		MaxAge: 600, HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, a.oidc.config.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier), oidc.Nonce(nonce)), http.StatusFound)
}

func (a *app) callback(w http.ResponseWriter, r *http.Request) {
	if a.oidc == nil {
		http.NotFound(w, r)
		return
	}
	c, err := r.Cookie(oidcCookie)
	if err != nil {
		http.Error(w, "login expired, start again", http.StatusBadRequest)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: oidcCookie, Path: "/auth/callback", MaxAge: -1})
	parts := strings.Split(c.Value, ".")
	if len(parts) != 3 || r.FormValue("state") != parts[0] {
		http.Error(w, "invalid login state", http.StatusBadRequest)
		return
	}
	tok, err := a.oidc.config.Exchange(r.Context(), r.FormValue("code"), oauth2.VerifierOption(parts[1]))
	if err != nil {
		log.Printf("oidc exchange: %v", err)
		http.Error(w, "login failed", http.StatusBadGateway)
		return
	}
	raw, _ := tok.Extra("id_token").(string)
	idToken, err := a.oidc.verifier.Verify(r.Context(), raw)
	if err != nil || idToken.Nonce != parts[2] {
		log.Printf("oidc id token: %v", err)
		http.Error(w, "login failed", http.StatusBadRequest)
		return
	}
	var claims struct {
		Name     string   `json:"name"`
		Username string   `json:"preferred_username"`
		Email    string   `json:"email"`
		Groups   []string `json:"groups"`
	}
	if err := idToken.Claims(&claims); err != nil {
		http.Error(w, "login failed", http.StatusBadRequest)
		return
	}
	admin, ok := accessFromGroups(claims.Groups)
	if !ok {
		http.Error(w, "no access to zetteli", http.StatusForbidden)
		return
	}
	if err := a.signIn(r.Context(), w, idToken.Subject, cmp.Or(claims.Name, claims.Username, claims.Email), claims.Email, admin); err != nil {
		serverError(w, err)
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

// signIn creates or updates a user that single sign-on vouches for, and starts a session. Whether they are the
// instance's admin is refreshed on every login.
func (a *app) signIn(ctx context.Context, w http.ResponseWriter, subject, name, email string, admin bool) error {
	var id int64
	err := a.db.QueryRow(ctx, `
		INSERT INTO users (subject, name, email, admin) VALUES ($1, $2, $3, $4)
		ON CONFLICT (subject) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, admin = EXCLUDED.admin
		RETURNING id`, subject, name, email, admin).Scan(&id)
	if err != nil {
		return err
	}
	return a.startSession(ctx, w, id)
}

func (a *app) startSession(ctx context.Context, w http.ResponseWriter, id int64) error {
	return a.startSessionUntil(ctx, w, id, time.Now().Add(sessionTTL))
}

func (a *app) startSessionUntil(ctx context.Context, w http.ResponseWriter, id int64, until time.Time) error {
	token := rand.Text()
	hash := sha256.Sum256([]byte(token))
	if _, err := a.db.Exec(ctx, "DELETE FROM sessions WHERE expires_at < now()"); err != nil {
		return err
	}
	if _, err := a.db.Exec(ctx, "INSERT INTO sessions VALUES ($1, $2, $3)", hash[:], id, until); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/", MaxAge: int(time.Until(until).Seconds()),
		HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode,
	})
	return nil
}

// logout ends the session in this app and, with single sign-on, sends the browser on to the provider to end its
// session too: otherwise the provider would sign the next person in without a password. A guest has no session there.
func (a *app) logout(w http.ResponseWriter, r *http.Request) {
	u, _ := a.sessionUser(r)
	if c, err := r.Cookie(sessionCookie); err == nil {
		hash := sha256.Sum256([]byte(c.Value))
		if _, err := a.db.Exec(r.Context(), "DELETE FROM sessions WHERE token_hash = $1", hash[:]); err != nil {
			serverError(w, err)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Path: "/", MaxAge: -1, HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode})
	if a.oidc != nil && a.oidc.endSession != "" && (u == nil || u.Stay == 0) {
		http.Redirect(w, r, a.oidc.endSession, http.StatusSeeOther)
		return
	}
	// A guest has nothing to sign in with: the page says what brings them back.
	if u != nil && u.Stay != 0 {
		http.Redirect(w, r, "/logged-out?guest", http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, "/logged-out", http.StatusSeeOther)
}

// sessionUser is the user the request's session belongs to, or nil.
func (a *app) sessionUser(r *http.Request) (*user, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil, nil
	}
	hash := sha256.Sum256([]byte(c.Value))
	var u user
	err = a.db.QueryRow(r.Context(), `
		SELECT u.id, u.name, u.admin, coalesce(u.language, ''), u.left_handed, coalesce(u.colour, ''), coalesce(u.stay_id, 0)
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, hash[:]).Scan(&u.ID, &u.Name, &u.Admin, &u.Language, &u.LeftHanded, &u.Colour, &u.Stay)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

// requireUser passes a signed-in user to a page, and sends anyone else to sign in.
func (a *app) requireUser(next func(http.ResponseWriter, *http.Request, *user)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.sessionUser(r)
		if err != nil {
			serverError(w, err)
			return
		}
		if u == nil {
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		next(w, r, u)
	}
}

// apiUser is requireUser for the app's requests, which are told 401 rather than led to a page.
func (a *app) apiUser(next func(http.ResponseWriter, *http.Request, *user)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.sessionUser(r)
		if err != nil {
			serverError(w, err)
			return
		}
		if u == nil {
			writeError(w, http.StatusUnauthorized, "error.signed_out")
			return
		}
		next(w, r, u)
	}
}

// requireInstanceAdmin passes an admin of the instance, with the database open across households: these pages
// manage the households and logins themselves and read nothing a household holds.
func (a *app) requireInstanceAdmin(next func(http.ResponseWriter, *http.Request, *user)) http.HandlerFunc {
	return a.requireUser(func(w http.ResponseWriter, r *http.Request, u *user) {
		if !u.Admin {
			// Someone else who opens one of the instance's pages goes on to the app.
			if r.Method == http.MethodGet {
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
			http.Error(w, "instance admins only", http.StatusForbidden)
			return
		}
		next(w, r.WithContext(allHouseholds(r.Context())), u)
	})
}

func serverError(w http.ResponseWriter, err error) {
	log.Print(err)
	http.Error(w, "internal error", http.StatusInternalServerError)
}
