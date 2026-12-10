package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var errNoMatch = errors.New("no such row, or invalid input")

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type household struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Currency string `json:"currency"`
	TimeZone string `json:"time_zone"`
	Role     string `json:"role"`
	Hidden   bool   `json:"hidden"`
	Archived bool   `json:"archived"`
	Accent   string `json:"accent"`
	Members  int    `json:"members"`
	Prices   bool   `json:"prices"`
	// Until is the last day of the stay the user is in the household by, as a guest or with their login.
	Until string `json:"until,omitempty"`
}

// member is the user of a request under /api/households/{household}/, with their role there.
type member struct {
	*user
	Role      string
	household string
}

type memberKey struct{}

// inHousehold serves what belongs to one household to its members, with the database showing them that household
// only; see withHousehold. A household the user is no member of is not found, like one that does not exist, and so
// is an archived one to all but its admins.
func (a *app) inHousehold(next http.Handler) http.HandlerFunc {
	return a.apiUser(func(w http.ResponseWriter, r *http.Request, u *user) {
		id := r.PathValue("household")
		m := &member{user: u, household: id}
		err := a.db.QueryRow(allHouseholds(r.Context()), `
			SELECT m.role FROM household_members m JOIN households h ON h.id = m.household_id
			WHERE m.household_id::text = $1 AND m.user_id = $2 AND (NOT h.archived OR m.role = 'admin')`, id, u.ID).Scan(&m.Role)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "error.not_found")
			return
		}
		if err != nil {
			serverError(w, err)
			return
		}
		ctx := context.WithValue(withHousehold(r.Context(), id), memberKey{}, m)
		http.StripPrefix("/api/households/"+id, next).ServeHTTP(w, r.WithContext(ctx))
	})
}

func householdUser(next func(http.ResponseWriter, *http.Request, *member)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		next(w, r, r.Context().Value(memberKey{}).(*member))
	}
}

// requireAdmin passes the household's admins, who alone manage its members, stores and categories.
func requireAdmin(next func(http.ResponseWriter, *http.Request, *member)) http.HandlerFunc {
	return householdUser(func(w http.ResponseWriter, r *http.Request, m *member) {
		if m.Role != "admin" {
			writeError(w, http.StatusForbidden, "error.admins_only")
			return
		}
		next(w, r, m)
	})
}

// telling tells the household's phones after a request that what /api/me says of the household or its members may
// have changed: a role, a member more or less, its name, whether it follows prices. A phone asks only then, and a
// home-screen app is never loaded anew.
func (a *app) telling(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		next(w, r)
		m := r.Context().Value(memberKey{}).(*member)
		// Unheard, the phones learn of it when they are next opened.
		_, _ = a.db.Exec(r.Context(), "SELECT pg_notify('ration', $1)", m.household+" me")
	}
}

// me is who is signed in and the households they belong to, by name. An archived household is listed to its admins
// only, who can bring it back.
func (a *app) me(w http.ResponseWriter, r *http.Request, u *user) {
	rows, _ := a.db.Query(allHouseholds(r.Context()), `
		SELECT h.id, h.name, h.currency, h.time_zone, m.role, m.hidden, h.archived, coalesce(m.accent, h.accent),
		       (SELECT count(*) FROM household_members WHERE household_id = h.id), h.prices,
		       coalesce((SELECT last_day::text FROM stays WHERE id = m.stay_id), '')
		FROM households h JOIN household_members m ON m.household_id = h.id
		WHERE m.user_id = $1 AND (NOT h.archived OR m.role = 'admin') ORDER BY h.name`, u.ID)
	households, err := pgx.CollectRows(rows, pgx.RowToStructByPos[household])
	if err != nil {
		serverError(w, err)
		return
	}
	// A guest has no login, and so no password to change here or at the provider.
	guest, accountURL := u.Stay != 0, a.accountURL
	if guest {
		accountURL = ""
	}
	writeJSON(w, http.StatusOK, struct {
		ID         int64       `json:"id"`
		Name       string      `json:"name"`
		Language   string      `json:"language"`
		Admin      bool        `json:"admin"`
		Guest      bool        `json:"guest"`
		Local      bool        `json:"local"`
		LeftHanded bool        `json:"left_handed"`
		Colour     string      `json:"colour"`
		AccountURL string      `json:"account_url"`
		Households []household `json:"households"`
	}{u.ID, u.Name, u.Language, u.Admin, guest, a.local() && !guest, u.LeftHanded, u.Colour, accountURL, households})
}

// updateMe remembers, on every device, the language a user picked, or forgets it to follow the browser again, their
// hand, the colour the others see them in, or forgets it for one by their place among the members, and their name.
// What the request leaves out stays. A local user signs in by their name, so it changes with it; single sign-on
// brings a user's name with every login, and so keeps it.
func (a *app) updateMe(w http.ResponseWriter, r *http.Request, u *user) {
	var in struct {
		Language   *string `json:"language"`
		LeftHanded *bool   `json:"left_handed"`
		Colour     *string `json:"colour"`
		Name       *string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || (in.Language != nil && *in.Language != "" && !slices.Contains(languages, *in.Language)) {
		writeError(w, http.StatusUnprocessableEntity, "error.invalid")
		return
	}
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		if name == "" || utf8.RuneCountInString(name) > 40 || (u.Stay == 0 && !a.local()) {
			writeError(w, http.StatusUnprocessableEntity, "error.invalid")
			return
		}
		in.Name = &name
	}
	// A stay's guests come back by their name, so two of one name would be one, and a guest by a member's name could
	// not be told from them.
	tag, err := a.db.Exec(allHouseholds(r.Context()), `
		UPDATE users u SET language = CASE WHEN $2::text IS NULL THEN language ELSE NULLIF($2, '') END, left_handed = coalesce($3, left_handed),
		    colour = CASE WHEN $4::text IS NULL THEN colour ELSE NULLIF($4, '') END, name = coalesce($5, name),
		    subject = CASE WHEN $5::text IS NULL OR stay_id IS NOT NULL THEN subject ELSE $6 END
		WHERE id = $1 AND NOT ($5::text IS NOT NULL AND stay_id IS NOT NULL
		    AND EXISTS (SELECT FROM household_members mine JOIN household_members m ON m.household_id = mine.household_id JOIN users o ON o.id = m.user_id
		                WHERE mine.user_id = u.id AND o.id <> u.id AND lower(o.name) = lower($5)))`,
		u.ID, in.Language, in.LeftHanded, in.Colour, in.Name, localSubject(deref(in.Name)))
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusUnprocessableEntity, "error.duplicate")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// addHousehold creates a household for the user, who becomes its admin and adds its members. A guest creates none:
// it would outlast their stay.
func (a *app) addHousehold(w http.ResponseWriter, r *http.Request, u *user) {
	if u.Stay != 0 {
		writeError(w, http.StatusForbidden, "error.guest")
		return
	}
	var in struct {
		Name     string `json:"name"`
		Currency string `json:"currency"`
		TimeZone string `json:"time_zone"`
		Accent   string `json:"accent"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	ctx := allHouseholds(r.Context())
	var id int64
	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		var err error
		if id, err = insertHousehold(ctx, tx, in.Name, in.Currency, in.TimeZone, requestLang(r, u)); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "INSERT INTO household_members (household_id, user_id, role) VALUES ($1, $2, 'admin')", id, u.ID); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "UPDATE households SET accent = coalesce(NULLIF($2, ''), accent) WHERE id = $1", id, in.Accent)
		return err
	})
	if errors.Is(err, errNoMatch) {
		writeError(w, http.StatusUnprocessableEntity, "error.invalid")
		return
	}
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

// hideHousehold takes the household out of the member's list, or puts it back. The others' lists stay as they are.
func (a *app) hideHousehold(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Hidden bool `json:"hidden"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	if _, err := a.db.Exec(r.Context(), "UPDATE household_members SET hidden = $2 WHERE user_id = $1", m.ID, in.Hidden); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// archiveHousehold takes the household out of every member's list, or puts it back. Its admins still see it, to
// bring it back; nothing it keeps is deleted.
func (a *app) archiveHousehold(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Archived bool `json:"archived"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	if _, err := a.db.Exec(r.Context(), "UPDATE households SET archived = $1 WHERE id = current_household()", in.Archived); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// setAccent changes the colour the app shows the household in to the member who asks: the others keep theirs, or the
// one the household was created with. The database refuses what is neither one of the app's accents nor a colour as
// "#rrggbb".
func (a *app) setAccent(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Accent string `json:"accent"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	_, err := a.db.Exec(r.Context(), "UPDATE household_members SET accent = $2 WHERE user_id = $1", m.ID, in.Accent)
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// setDetails renames the household and changes its time zone and, while it has no price, its currency, for its
// admins. With a price recorded the currency stays: prices compare in it.
func (a *app) setDetails(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Name     string `json:"name"`
		TimeZone string `json:"time_zone"`
		Currency string `json:"currency"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	err := oneRow(a.db.Exec(r.Context(), `
		UPDATE households SET name = $1, time_zone = z.name,
		    currency = CASE WHEN $3 = '' OR EXISTS (SELECT FROM prices WHERE household_id = current_household()) THEN currency ELSE upper($3) END
		FROM pg_timezone_names z
		WHERE id = current_household() AND z.name = $2 AND $1 <> ''`, strings.TrimSpace(in.Name), strings.TrimSpace(in.TimeZone), strings.TrimSpace(in.Currency)))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusUnprocessableEntity, "error.invalid")
		return
	}
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// removeHousehold deletes the household with all it holds, for its admins, as the instance's admins do on their page.
func (a *app) removeHousehold(w http.ResponseWriter, r *http.Request, m *member) {
	if _, err := a.db.Exec(allHouseholds(r.Context()), "DELETE FROM households WHERE id::text = $1", m.household); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// setPrices says whether the household follows prices: without them, phones show no price and no cost.
func (a *app) setPrices(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Prices bool `json:"prices"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if _, err := a.db.Exec(r.Context(), "UPDATE households SET prices = $1 WHERE id = current_household()", in.Prices); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) members(w http.ResponseWriter, r *http.Request, m *member) {
	type row struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
		Role string `json:"role"`
		// Stay is the stay they came by, as a guest or with their login.
		Stay int64 `json:"stay,omitempty"`
	}
	rows, _ := a.db.Query(r.Context(), "SELECT u.id, u.name, m.role, coalesce(m.stay_id, 0) FROM household_members m JOIN users u ON u.id = m.user_id ORDER BY u.name")
	members, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, members)
}

type memberForm struct {
	Login string `json:"login"`
	Role  string `json:"role"`
}

func (a *app) addMember(w http.ResponseWriter, r *http.Request, m *member) {
	a.changeMembers(w, r, func(tx pgx.Tx, in memberForm) error {
		return addMember(r.Context(), tx, strings.TrimSpace(in.Login), in.Role, nil)
	})
}

// updateMember changes a member's role. Who came by a stay stays a member: an admin who goes with it could be the last.
func (a *app) updateMember(w http.ResponseWriter, r *http.Request, m *member) {
	a.changeMembers(w, r, func(tx pgx.Tx, in memberForm) error {
		return oneRow(tx.Exec(r.Context(), "UPDATE household_members SET role = $2 WHERE user_id::text = $1 AND stay_id IS NULL", r.PathValue("id"), in.Role))
	})
}

// deleteMember takes a member out of the household: an admin anyone, a member only themselves, to leave. A guest is
// nothing without the household, and goes altogether.
func (a *app) deleteMember(w http.ResponseWriter, r *http.Request, m *member) {
	if m.Role != "admin" && r.PathValue("id") != fmt.Sprint(m.ID) {
		writeError(w, http.StatusForbidden, "error.admins_only")
		return
	}
	a.changeMembers(w, r, func(tx pgx.Tx, _ memberForm) error {
		if err := oneRow(tx.Exec(r.Context(), "DELETE FROM household_members WHERE user_id::text = $1", r.PathValue("id"))); err != nil {
			return err
		}
		_, err := tx.Exec(r.Context(), "DELETE FROM users WHERE id::text = $1 AND stay_id IS NOT NULL", r.PathValue("id"))
		return err
	})
}

// oneRow is the error of a statement that must change a row: pgx.ErrNoRows when it changed none.
func oneRow(tag pgconn.CommandTag, err error) error {
	if err == nil && tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return err
}

// changeMembers runs change on the request's household with the request's body, if it has one, and refuses it when
// it would leave the household without an admin.
func (a *app) changeMembers(w http.ResponseWriter, r *http.Request, change func(pgx.Tx, memberForm) error) {
	var in memberForm
	if r.ContentLength != 0 {
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeError(w, http.StatusBadRequest, "error.invalid")
			return
		}
	}
	err := pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		if err := change(tx, in); err != nil {
			return err
		}
		return keepAdmin(r.Context(), tx, nil)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "error.not_found")
		return
	}
	if key, ok := userError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// addMember makes the one login with that name or email a member of the household, the connection's unless one is
// given, or changes their role. The admin names the login exactly: a list to choose from would show them who else
// uses the instance. No such login, or more than one, is errNoLogin. A guest is no login.
func addMember(ctx context.Context, tx pgx.Tx, login, role string, household *int64) error {
	tag, err := tx.Exec(ctx, `
		INSERT INTO household_members (household_id, user_id, role)
		SELECT coalesce($3, current_household()), id, $2 FROM users
		WHERE $1 <> '' AND stay_id IS NULL AND (lower(name) = lower($1) OR lower(email) = lower($1))
		  AND (SELECT count(*) FROM users WHERE stay_id IS NULL AND (lower(name) = lower($1) OR lower(email) = lower($1))) = 1
		ON CONFLICT (household_id, user_id) DO UPDATE SET role = EXCLUDED.role`, login, role, household)
	if err == nil && tag.RowsAffected() == 0 {
		return errNoLogin
	}
	return err
}

// keepAdmin refuses a change that leaves the household, the connection's unless one is given, without an admin.
func keepAdmin(ctx context.Context, tx pgx.Tx, household *int64) error {
	var admin bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT FROM household_members WHERE household_id = coalesce($1, current_household()) AND role = 'admin')",
		household).Scan(&admin); err != nil {
		return err
	}
	if !admin {
		return errLastAdmin
	}
	return nil
}

func (a *app) instance(w http.ResponseWriter, r *http.Request, u *user) {
	a.renderInstance(w, r, u, "")
}

// renderInstance shows the instance's page the request is on: its households with their admins and how many members
// they have, its users, or one of them to change, with the households they are in. A form that was refused shows its page again, with why. It shows nothing a household holds.
func (a *app) renderInstance(w http.ResponseWriter, r *http.Request, u *user, errKey string) {
	type householdRow struct {
		ID                       int64
		Name, Currency, TimeZone string
		Admins                   []string
		Priced                   bool
		AdminIDs                 []int64
		Members                  int
		Archived                 bool
	}
	rows, _ := a.db.Query(r.Context(), `
		SELECT h.id, h.name, h.currency, h.time_zone,
		       ARRAY(SELECT u.name FROM household_members m JOIN users u ON u.id = m.user_id
		             WHERE m.household_id = h.id AND m.role = 'admin' ORDER BY u.name, u.id),
		       EXISTS (SELECT FROM prices WHERE household_id = h.id),
		       ARRAY(SELECT m.user_id FROM household_members m JOIN users u ON u.id = m.user_id
		             WHERE m.household_id = h.id AND m.role = 'admin' ORDER BY u.name, u.id),
		       (SELECT count(*) FROM household_members WHERE household_id = h.id), h.archived
		FROM households h ORDER BY h.name`)
	households, err := pgx.CollectRows(rows, pgx.RowToStructByPos[householdRow])
	if err != nil {
		serverError(w, err)
		return
	}
	type userRow struct {
		ID                   int64
		Name, Email          string
		Admin, Local, Active bool
	}
	rows, _ = a.db.Query(r.Context(), "SELECT id, name, email, admin, password IS NOT NULL, active FROM users WHERE stay_id IS NULL ORDER BY active DESC, name")
	users, err := pgx.CollectRows(rows, pgx.RowToStructByPos[userRow])
	if err != nil {
		serverError(w, err)
		return
	}
	data := map[string]any{
		"User": u, "Error": errKey, "Done": r.URL.Query().Has("done"), "Households": households, "Users": users,
		"MinPassword": minPassword, "Form": r.PostForm, "Open": "",
	}
	view := "households"
	if strings.HasPrefix(r.URL.Path, "/instance/users") {
		view = "users"
	}
	// The time zones Postgres knows, to choose a household's from.
	rows, _ = a.db.Query(r.Context(), "SELECT name FROM pg_timezone_names WHERE name !~ '^(posix|right)/' ORDER BY name")
	if data["TimeZones"], err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		serverError(w, err)
		return
	}
	if id := r.PathValue("id"); id != "" {
		var selected any
		if view == "households" {
			for _, h := range households {
				if fmt.Sprint(h.ID) == id {
					selected = h
				}
			}
		} else {
			for _, x := range users {
				if x.Local && fmt.Sprint(x.ID) == id {
					selected = x
				}
			}
		}
		if selected == nil {
			http.NotFound(w, r)
			return
		}
		data["Selected"] = selected
		if view == "users" {
			type membership struct {
				ID         int64
				Name, Role string
			}
			rows, _ = a.db.Query(r.Context(), `
				SELECT h.id, h.name, m.role FROM household_members m JOIN households h ON h.id = m.household_id
				WHERE m.user_id::text = $1 ORDER BY h.name`, id)
			if data["Memberships"], err = pgx.CollectRows(rows, pgx.RowToStructByPos[membership]); err != nil {
				serverError(w, err)
				return
			}
		}
		view = strings.TrimSuffix(view, "s")
	} else if errKey != "" {
		// The form to add one was refused: it opens again, with what was typed.
		data["Open"] = "new-" + strings.TrimSuffix(view, "s")
	}
	data["View"] = view
	if errKey != "" {
		w.WriteHeader(http.StatusUnprocessableEntity)
	}
	a.render(w, r, "instance", data)
}

// createHousehold adds a household with its currency, its time zone, the default categories and its first admin,
// who sets up the rest.
func (a *app) createHousehold(w http.ResponseWriter, r *http.Request, u *user) {
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		id, err := insertHousehold(ctx, tx, r.PostFormValue("name"), r.PostFormValue("currency"), r.PostFormValue("time_zone"), requestLang(r, u))
		if err != nil {
			return err
		}
		return addMember(ctx, tx, strings.TrimSpace(r.PostFormValue("admin")), "admin", &id)
	})
	a.householdResult(w, r, u, err)
}

// insertHousehold adds a household with its currency, its time zone and the default categories. A time zone
// Postgres does not know is errNoMatch.
func insertHousehold(ctx context.Context, tx pgx.Tx, name, currency, timeZone, lang string) (int64, error) {
	var id int64
	err := tx.QueryRow(ctx, "INSERT INTO households (name, currency, time_zone) SELECT $1, upper($2), name FROM pg_timezone_names WHERE name = $3 RETURNING id",
		strings.TrimSpace(name), strings.TrimSpace(currency), strings.TrimSpace(timeZone)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errNoMatch
	}
	if err != nil {
		return 0, err
	}
	return id, addDefaultCategories(ctx, tx, id, lang)
}

// updateHousehold renames a household and changes its time zone and, while it has no price, its currency.
func (a *app) updateHousehold(w http.ResponseWriter, r *http.Request, u *user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ctx := r.Context()
	err = oneRow(a.db.Exec(ctx, `
		UPDATE households SET name = $2, time_zone = (SELECT name FROM pg_timezone_names WHERE name = $4),
		    -- Prices are compared in the household's currency, so it stays once a price is recorded.
		    currency = CASE WHEN EXISTS (SELECT FROM prices WHERE household_id = $1) THEN currency ELSE upper($3) END
		WHERE id = $1`, id, strings.TrimSpace(r.PostFormValue("name")), strings.TrimSpace(r.PostFormValue("currency")),
		strings.TrimSpace(r.PostFormValue("time_zone"))))
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	a.householdResult(w, r, u, err)
}

// addHouseholdAdmin makes the login named one of a household's admins, at once.
func (a *app) addHouseholdAdmin(w http.ResponseWriter, r *http.Request, u *user) {
	a.changeAdmins(w, r, u, func(tx pgx.Tx, id int64) error {
		return addMember(r.Context(), tx, strings.TrimSpace(r.PostFormValue("admin")), "admin", &id)
	})
}

// removeHouseholdAdmin makes one of a household's admins a member of it.
func (a *app) removeHouseholdAdmin(w http.ResponseWriter, r *http.Request, u *user) {
	a.changeAdmins(w, r, u, func(tx pgx.Tx, id int64) error {
		return oneRow(tx.Exec(r.Context(), "UPDATE household_members SET role = 'member' WHERE household_id = $1 AND user_id::text = $2 AND role = 'admin'",
			id, r.PathValue("user")))
	})
}

// changeAdmins runs change on a household, refuses it when it would leave the household without an admin, and shows
// the household's page again, with why if it was refused.
func (a *app) changeAdmins(w http.ResponseWriter, r *http.Request, u *user, change func(pgx.Tx, int64) error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	err = pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		if err := change(tx, id); err != nil {
			return err
		}
		return keepAdmin(r.Context(), tx, &id)
	})
	key, refused := userError(err)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		http.NotFound(w, r)
	case refused:
		a.renderInstance(w, r, u, key)
	case err != nil:
		serverError(w, err)
	default:
		http.Redirect(w, r, fmt.Sprintf("/instance/households/%d?done", id), http.StatusSeeOther)
	}
}

// deleteHousehold deletes a household with all it has: its list, plan, recipes, prices and receipts. Its members stay
// users of the instance.
func (a *app) deleteHousehold(w http.ResponseWriter, r *http.Request, u *user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err == nil {
		err = oneRow(a.db.Exec(allHouseholds(r.Context()), "DELETE FROM households WHERE id = $1", id))
	}
	if err != nil && (errors.Is(err, pgx.ErrNoRows) || errors.Is(err, strconv.ErrSyntax)) {
		http.NotFound(w, r)
		return
	}
	a.instanceResult(w, r, u, err)
}

// householdResult is instanceResult for a change to a household, where a duplicate is a name taken, not a user.
func (a *app) householdResult(w http.ResponseWriter, r *http.Request, u *user, err error) {
	if key, ok := inputError(err); ok {
		a.renderInstance(w, r, u, key)
		return
	}
	a.instanceResult(w, r, u, err)
}

// inputError maps a Postgres error caused by bad input to a translation key: Postgres validates most fields itself.
func inputError(err error) (string, bool) {
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		return "", false
	}
	switch {
	case pg.Code == "23505":
		return "error.duplicate", true
	case strings.HasPrefix(pg.Code, "22"), strings.HasPrefix(pg.Code, "23"):
		return "error.invalid", true
	}
	return "", false
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// writeError tells the app what went wrong as a translation key.
func writeError(w http.ResponseWriter, status int, key string) {
	writeJSON(w, status, map[string]string{"error": key})
}
