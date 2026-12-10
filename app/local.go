package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// An instance without single sign-on keeps its users itself: they sign in with their name and a password, and the
// instance's admins create them. A household's admins make them its members.

const (
	minPassword = 10
	// Wrong passwords in a row before a user is locked for a while.
	maxFailures = 5
)

var (
	// passwordIterations follows OWASP's advice for PBKDF2 with SHA-256. Tests lower it.
	passwordIterations = 600_000

	errLastAdmin = errors.New("the last admin")
	errNoLogin   = errors.New("no login, or several, of that name")
	errPassword  = errors.New("password too short")
	errSetupCode = errors.New("wrong setup code")
)

func (a *app) local() bool { return a.oidc == nil }

// hashSlots caps the password hashes computed at once, so that a flood of sign-ins, which needs no account, cannot take
// the CPU from everything else.
var hashSlots = make(chan struct{}, 2)

func hashPassword(password string, salt []byte) []byte {
	hashSlots <- struct{}{}
	defer func() { <-hashSlots }()
	key, err := pbkdf2.Key(sha256.New, password, salt, passwordIterations, 32)
	if err != nil {
		panic(err) // Only a key length the hash cannot give, which 32 is not.
	}
	return key
}

func newPassword(password string) (hash, salt []byte, err error) {
	if len(password) < minPassword {
		return nil, nil, errPassword
	}
	salt = make([]byte, 16)
	rand.Read(salt)
	return hashPassword(password, salt), salt, nil
}

func localSubject(name string) string { return "local:" + strings.ToLower(strings.TrimSpace(name)) }

// newSetupCode makes sure an instance without a user has a setup code, and logs it: creating the first user asks for
// it besides a name and a password, so that whoever reaches a new instance first cannot make themselves its admin
// without reading its log. The code is stored, so every replica logs and accepts the same one.
func (a *app) newSetupCode(ctx context.Context) error {
	if !a.local() {
		return nil
	}
	users, err := a.hasUsers(ctx)
	if err != nil || users {
		return err
	}
	var code string
	if err := a.db.QueryRow(ctx, `
		WITH new AS (INSERT INTO setup (code) VALUES ($1) ON CONFLICT DO NOTHING RETURNING code)
		SELECT code FROM new UNION ALL SELECT code FROM setup LIMIT 1`, rand.Text()[:8]).Scan(&code); err != nil {
		return err
	}
	log.Printf("no user yet: open /login and create the first one, the admin, with the setup code %s", code)
	return nil
}

func (a *app) hasUsers(ctx context.Context) (bool, error) {
	var users bool
	err := a.db.QueryRow(ctx, "SELECT EXISTS (SELECT FROM users)").Scan(&users)
	return users, err
}

func (a *app) renderLogin(w http.ResponseWriter, r *http.Request, errKey string, status int) {
	users, err := a.hasUsers(r.Context())
	if err != nil {
		serverError(w, err)
		return
	}
	if status != 0 {
		w.WriteHeader(status)
	}
	other := r.URL.Query().Has("other")
	data := map[string]any{"Error": errKey, "Setup": !users, "Name": r.PostFormValue("name"), "MinPassword": minPassword, "Other": other}
	if users && !other {
		known, err := a.knownUser(r)
		if err != nil {
			serverError(w, err)
			return
		}
		data["Known"] = known
		// Whoever is greeted reads the page in the language they picked.
		if known != nil && known.Language != "" {
			data["Lang"] = known.Language
		}
	}
	a.render(w, r, "login", data)
}

// knownUser is who last signed in on this browser, by its device cookie: the sign-in greets them and asks only for
// their password. Nil if nobody did, or they can no longer sign in.
func (a *app) knownUser(r *http.Request) (*knownUser, error) {
	c, err := r.Cookie(deviceCookie)
	if err != nil {
		return nil, nil
	}
	hash := sha256.Sum256([]byte(c.Value))
	var k knownUser
	err = a.db.QueryRow(r.Context(), `
		SELECT u.name, u.subject, coalesce(u.colour, ''), coalesce(u.language, '') FROM devices d JOIN users u ON u.id = d.user_id
		WHERE d.token_hash = $1 AND u.active AND u.password IS NOT NULL`, hash[:]).Scan(&k.Name, &k.Login, &k.Colour, &k.Language)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	k.Login = strings.TrimPrefix(k.Login, "local:")
	return &k, err
}

type knownUser struct{ Name, Login, Colour, Language string }

// localLogin signs a user in, or creates the first one as the admin of an instance that has none.
func (a *app) localLogin(w http.ResponseWriter, r *http.Request) {
	if !a.local() {
		http.NotFound(w, r)
		return
	}
	ctx, name, password := r.Context(), strings.TrimSpace(r.PostFormValue("name")), r.PostFormValue("password")
	users, err := a.hasUsers(ctx)
	if err != nil {
		serverError(w, err)
		return
	}
	if !users {
		// The code is used up with the first user's creation: of two requests at once, one finds it gone.
		var id int64
		err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
			tag, err := tx.Exec(ctx, "DELETE FROM setup WHERE code = $1", strings.TrimSpace(r.PostFormValue("code")))
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return errSetupCode
			}
			id, err = createUser(ctx, tx, name, password, true)
			return err
		})
		if key, ok := userError(err); ok {
			a.renderLogin(w, r, key, http.StatusUnprocessableEntity)
			return
		}
		if err != nil {
			serverError(w, err)
			return
		}
		if err := a.rememberDevice(ctx, w, id, nil); err != nil {
			serverError(w, err)
			return
		}
		if err := a.startSession(ctx, w, id); err != nil {
			serverError(w, err)
			return
		}
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}

	var id int64
	var hash, salt []byte
	var active, locked bool
	err = a.db.QueryRow(ctx, "SELECT id, password, salt, active, coalesce(locked_until > now(), false) FROM users WHERE subject = $1 AND password IS NOT NULL",
		localSubject(name)).Scan(&id, &hash, &salt, &active, &locked)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		serverError(w, err)
		return
	}
	device, err := a.device(ctx, r, id)
	if err != nil {
		serverError(w, err)
		return
	}
	// The password is hashed for a name nobody has as well, so that the answer takes as long and gives no name away.
	if salt == nil {
		salt = make([]byte, 16)
	}
	right := subtle.ConstantTimeCompare(hashPassword(password, salt), hash) == 1 && hash != nil
	if locked && device == nil {
		a.renderLogin(w, r, "error.login_locked", http.StatusTooManyRequests)
		return
	}
	if !right || !active {
		if id != 0 && !right {
			// A known browser's wrong passwords count against it, and the fifth voids it; anyone else's lock the user.
			sql := `
				UPDATE users SET failures = CASE WHEN failures + 1 >= $2 THEN 0 ELSE failures + 1 END,
				                 locked_until = CASE WHEN failures + 1 >= $2 THEN now() + interval '5 minutes' END
				WHERE id = $1`
			args := []any{id, maxFailures}
			if device != nil {
				sql = `
					WITH voided AS (DELETE FROM devices WHERE token_hash = $1 AND failures + 1 >= $2 RETURNING 1)
					UPDATE devices SET failures = failures + 1 WHERE token_hash = $1 AND NOT EXISTS (SELECT FROM voided)`
				args = []any{device, maxFailures}
			}
			if _, err := a.db.Exec(ctx, sql, args...); err != nil {
				serverError(w, err)
				return
			}
		}
		a.renderLogin(w, r, "error.login", http.StatusUnauthorized)
		return
	}
	if _, err := a.db.Exec(ctx, "UPDATE users SET failures = 0, locked_until = NULL WHERE id = $1", id); err != nil {
		serverError(w, err)
		return
	}
	if err := a.rememberDevice(ctx, w, id, device); err != nil {
		serverError(w, err)
		return
	}
	if err := a.startSession(ctx, w, id); err != nil {
		serverError(w, err)
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

// deviceCookie marks a browser that has signed in as a local user, as OWASP's device cookies do: the lockout after
// wrong passwords spares it. It is only sent to the sign-in.
const deviceCookie = "device"

// device is the hash of the browser's device cookie if the cookie is user's, else nil.
func (a *app) device(ctx context.Context, r *http.Request, user int64) ([]byte, error) {
	c, err := r.Cookie(deviceCookie)
	if err != nil || user == 0 {
		return nil, nil
	}
	hash := sha256.Sum256([]byte(c.Value))
	var known bool
	if err := a.db.QueryRow(ctx, "SELECT EXISTS (SELECT FROM devices WHERE token_hash = $1 AND user_id = $2)", hash[:], user).Scan(&known); err != nil || !known {
		return nil, err
	}
	return hash[:], nil
}

// rememberDevice gives the browser a new device cookie for user, in place of old, the one it signed in with, if any.
// A browser remembers one user: signing in as another forgets the first.
func (a *app) rememberDevice(ctx context.Context, w http.ResponseWriter, user int64, old []byte) error {
	token := rand.Text()
	hash := sha256.Sum256([]byte(token))
	if _, err := a.db.Exec(ctx, `
		WITH gone AS (DELETE FROM devices WHERE token_hash = $3)
		INSERT INTO devices (token_hash, user_id) VALUES ($1, $2)`, hash[:], user, old); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name: deviceCookie, Value: token, Path: "/login", MaxAge: 365 * 24 * 60 * 60,
		HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode,
	})
	return nil
}

// createUser adds a local user, as an admin of the instance or not.
func createUser(ctx context.Context, db querier, name, password string, admin bool) (int64, error) {
	if name == "" {
		return 0, errNoMatch
	}
	hash, salt, err := newPassword(password)
	if err != nil {
		return 0, err
	}
	var id int64
	err = db.QueryRow(ctx, "INSERT INTO users (subject, name, admin, password, salt) VALUES ($1, $2, $3, $4, $5) RETURNING id",
		localSubject(name), name, admin, hash, salt).Scan(&id)
	return id, err
}

// userError is the translation key for what a form about a user got wrong.
func userError(err error) (string, bool) {
	var pg *pgconn.PgError
	switch {
	case errors.Is(err, errPassword):
		return "error.password_short", true
	case errors.Is(err, errSetupCode):
		return "error.setup_code", true
	case errors.Is(err, errLastAdmin):
		return "error.last_admin", true
	case errors.Is(err, errNoLogin):
		return "error.no_login", true
	case errors.Is(err, errNoMatch):
		return "error.invalid", true
	case errors.As(err, &pg) && pg.Code == "23505":
		return "error.user_exists", true
	case errors.As(err, &pg) && pg.Code == "23503":
		return "error.in_use", true
	}
	return "", false
}

func (a *app) requireLocalAdmin(next func(http.ResponseWriter, *http.Request, *user)) http.HandlerFunc {
	return a.requireInstanceAdmin(func(w http.ResponseWriter, r *http.Request, u *user) {
		if !a.local() {
			http.NotFound(w, r)
			return
		}
		next(w, r, u)
	})
}

// instanceResult goes back to the instance's households or users after a change to one, or shows why it was refused.
func (a *app) instanceResult(w http.ResponseWriter, r *http.Request, u *user, err error) {
	if key, ok := userError(err); ok {
		a.renderInstance(w, r, u, key)
		return
	}
	if key, ok := inputError(err); ok {
		a.renderInstance(w, r, u, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	http.Redirect(w, r, "/instance?done", http.StatusSeeOther)
}

func (a *app) adminCreateUser(w http.ResponseWriter, r *http.Request, u *user) {
	_, err := createUser(r.Context(), a.db, strings.TrimSpace(r.PostFormValue("name")), r.PostFormValue("password"), r.PostFormValue("admin") != "")
	a.instanceResult(w, r, u, err)
}

// adminUpdateUser sets whether a user is an admin of the instance and whether they may sign in, and their password when one is given. The instance
// keeps at least one admin who can sign in.
func (a *app) adminUpdateUser(w http.ResponseWriter, r *http.Request, u *user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	admin, active, password := r.PostFormValue("admin") != "", r.PostFormValue("active") != "", r.PostFormValue("password")
	err = pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(r.Context(), "UPDATE users SET admin = $2, active = $3 WHERE id = $1 AND password IS NOT NULL", id, admin, active)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNoMatch
		}
		if password != "" {
			hash, salt, err := newPassword(password)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(r.Context(), "UPDATE users SET password = $2, salt = $3, failures = 0, locked_until = NULL WHERE id = $1", id, hash, salt); err != nil {
				return err
			}
		}
		// Whoever lost access, or got a new password from someone else, is signed out everywhere.
		if !active || password != "" {
			if _, err := tx.Exec(r.Context(), "DELETE FROM sessions WHERE user_id = $1 AND $1 <> $2", id, u.ID); err != nil {
				return err
			}
		}
		return keepAnAdmin(r.Context(), tx)
	})
	a.instanceResult(w, r, u, err)
}

func (a *app) adminDeleteUser(w http.ResponseWriter, r *http.Request, u *user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	err = pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		// Their memberships go with them.
		if _, err := tx.Exec(r.Context(), "DELETE FROM users WHERE id = $1 AND password IS NOT NULL", id); err != nil {
			return err
		}
		return keepAnAdmin(r.Context(), tx)
	})
	a.instanceResult(w, r, u, err)
}

func keepAnAdmin(ctx context.Context, tx pgx.Tx) error {
	var admin bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT FROM users WHERE admin AND active AND password IS NOT NULL)").Scan(&admin); err != nil {
		return err
	}
	if !admin {
		return errLastAdmin
	}
	return nil
}

// changePassword sets the signed-in user's own password, for their current one.
func (a *app) changePassword(w http.ResponseWriter, r *http.Request, u *user) {
	if !a.local() {
		http.NotFound(w, r)
		return
	}
	var in struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	fail := func(key string) { writeError(w, http.StatusUnprocessableEntity, key) }
	var hash, salt []byte
	if err := a.db.QueryRow(r.Context(), "SELECT password, salt FROM users WHERE id = $1", u.ID).Scan(&hash, &salt); err != nil {
		serverError(w, err)
		return
	}
	if hash == nil || subtle.ConstantTimeCompare(hashPassword(in.Current, salt), hash) != 1 {
		fail("error.password_wrong")
		return
	}
	hash, salt, err := newPassword(in.Password)
	if err != nil {
		fail("error.password_short")
		return
	}
	// Other sessions of the user end: the old password may be why the new one was set.
	c, _ := r.Cookie(sessionCookie)
	current := sha256.Sum256([]byte(c.Value))
	if _, err := a.db.Exec(r.Context(), "UPDATE users SET password = $2, salt = $3 WHERE id = $1", u.ID, hash, salt); err != nil {
		serverError(w, err)
		return
	}
	if _, err := a.db.Exec(r.Context(), "DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", u.ID, current[:]); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
