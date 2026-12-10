package main

import (
	"crypto/rand"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// The most guests a stay takes, so that its link in the wrong hands cannot fill the instance with users.
const maxGuests = 50

// stay is a stay as the household's admins see it, with the token of its link.
type stay struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Token   string `json:"token"`
	LastDay string `json:"last_day"`
}

func (a *app) stays(w http.ResponseWriter, r *http.Request, m *member) {
	rows, _ := a.db.Query(r.Context(), "SELECT id, name, token, last_day::text FROM stays ORDER BY last_day, id")
	stays, err := pgx.CollectRows(rows, pgx.RowToStructByPos[stay])
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, stays)
}

// addStay opens the household to guests until a last day, today or later, and returns the stay with its link's token.
func (a *app) addStay(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Name    string `json:"name"`
		LastDay string `json:"last_day"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	rows, _ := a.db.Query(r.Context(), `
		INSERT INTO stays (name, token, last_day)
		SELECT $1, $2, $3::date FROM households WHERE id = current_household() AND $3::date >= (now() AT TIME ZONE time_zone)::date
		RETURNING id, name, token, last_day::text`, strings.TrimSpace(in.Name), rand.Text(), in.LastDay)
	s, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[stay])
	if _, ok := inputError(err); ok || errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusUnprocessableEntity, "error.invalid")
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s)
}

// deleteStay ends a stay at once: its link stops working and its guests are signed out and gone.
func (a *app) deleteStay(w http.ResponseWriter, r *http.Request, m *member) {
	err := oneRow(a.db.Exec(r.Context(), "DELETE FROM stays WHERE id::text = $1", r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "error.not_found")
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// invitation is a stay as its link shows it to someone who is not signed in.
type invitation struct {
	ID, HouseholdID int64
	Stay, Household string
	LastDay         time.Time
	// Until is the end of the last day in the household's time zone, when a guest's session ends.
	Until time.Time
}

// invitation is the stay a link's token opens, or nil for a token that opens none: one that never did, or whose stay
// is over or was ended.
func (a *app) invitation(r *http.Request) (*invitation, error) {
	rows, _ := a.db.Query(allHouseholds(r.Context()), `
		SELECT s.id, h.id, s.name, h.name, s.last_day, (s.last_day + 1)::timestamp AT TIME ZONE h.time_zone
		FROM stays s JOIN households h ON h.id = s.household_id
		WHERE s.token = $1 AND s.last_day >= (now() AT TIME ZONE h.time_zone)::date AND NOT h.archived`, r.PathValue("token"))
	inv, err := pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[invitation])
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return inv, err
}

// joinPage asks whoever opens a stay's link for their name, or someone signed in whether to join with their login.
// Opening it makes no guest and no member: chat apps open a link to preview it. Who is in the household already
// goes on to the app.
func (a *app) joinPage(w http.ResponseWriter, r *http.Request) {
	inv, u, err := a.invited(r)
	if err != nil {
		serverError(w, err)
		return
	}
	if inv != nil && u != nil {
		var member bool
		if err := a.db.QueryRow(allHouseholds(r.Context()), "SELECT EXISTS (SELECT FROM household_members WHERE household_id = $1 AND user_id = $2)",
			inv.HouseholdID, u.ID).Scan(&member); err != nil {
			serverError(w, err)
			return
		}
		if member {
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
	}
	a.renderJoin(w, r, inv, u, "")
}

// invited is the stay a link opens and, if the request is signed in with a login, its user. A guest of another stay
// counts as nobody: here they are a new guest.
func (a *app) invited(r *http.Request) (*invitation, *user, error) {
	inv, err := a.invitation(r)
	if err != nil || inv == nil {
		return nil, nil, err
	}
	u, err := a.sessionUser(r)
	if u != nil && u.Stay != 0 && u.Stay != inv.ID {
		u = nil
	}
	return inv, u, err
}

// renderJoin shows the page of a stay's link, with the guests it has, for one of them to come back as; or, without a
// stay, that the link opens none. To a user signed in with a login it offers to join as themselves.
func (a *app) renderJoin(w http.ResponseWriter, r *http.Request, inv *invitation, u *user, errKey string) {
	data := map[string]any{"Invitation": inv, "Error": errKey, "Name": r.PostFormValue("name"), "Token": r.PathValue("token")}
	if u != nil {
		data["User"] = u
	}
	switch {
	case inv == nil:
		w.WriteHeader(http.StatusNotFound)
	case errKey != "":
		w.WriteHeader(http.StatusUnprocessableEntity)
	}
	if inv != nil {
		// A guest's colour is the one they chose, or one of four by their place among the household's members, as the app
		// shows them.
		type guest struct {
			Name   string
			Colour string
			Who    int
		}
		rows, _ := a.db.Query(allHouseholds(r.Context()), `SELECT name, colour, who FROM (
			SELECT u.name, u.stay_id, coalesce(u.colour, '') AS colour, (row_number() OVER (ORDER BY u.id) - 1) % 4 AS who
			FROM household_members m JOIN users u ON u.id = m.user_id WHERE m.household_id = $1) g
			WHERE stay_id = $2 ORDER BY name`, inv.HouseholdID, inv.ID)
		guests, err := pgx.CollectRows(rows, pgx.RowToStructByPos[guest])
		if err != nil {
			serverError(w, err)
			return
		}
		data["Guests"] = guests
	}
	a.render(w, r, "join", data)
}

// join signs in whoever sends a name to a stay's link as a guest of that name until the stay's last day: a new guest,
// unless the household has someone else of that name, or the one the stay has by that name, who lost their session
// or took another device. The link is all a guest has,
// so it is all the stay asks for. A user signed in with a login joins as themselves.
func (a *app) join(w http.ResponseWriter, r *http.Request) {
	inv, u, err := a.invited(r)
	if err != nil {
		serverError(w, err)
		return
	}
	ctx := allHouseholds(r.Context())
	if u != nil {
		// Signed in: a member until the stay goes, with their login, or the guest they are already.
		if _, err := a.db.Exec(ctx, "INSERT INTO household_members (household_id, user_id, role, stay_id) VALUES ($1, $2, 'member', $3) ON CONFLICT DO NOTHING",
			inv.HouseholdID, u.ID, inv.ID); err != nil {
			serverError(w, err)
			return
		}
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	name := strings.TrimSpace(r.PostFormValue("name"))
	if inv == nil || name == "" || utf8.RuneCountInString(name) > 40 {
		a.renderJoin(w, r, inv, nil, "error.invalid")
		return
	}
	var id int64
	errTaken := errors.New("name taken")
	err = pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, "SELECT id FROM users WHERE stay_id = $1 AND lower(name) = lower($2) ORDER BY id LIMIT 1", inv.ID, name).Scan(&id)
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		// A new guest by the name of someone the household has could not be told from them.
		var taken bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT FROM household_members m JOIN users u ON u.id = m.user_id WHERE m.household_id = $1 AND lower(u.name) = lower($2))",
			inv.HouseholdID, name).Scan(&taken); err != nil {
			return err
		}
		if taken {
			return errTaken
		}
		err = tx.QueryRow(ctx, `
			INSERT INTO users (subject, name, stay_id)
			SELECT $1, $2, $3 WHERE (SELECT count(*) FROM users WHERE stay_id = $3) < $4 RETURNING id`,
			"guest:"+rand.Text(), name, inv.ID, maxGuests).Scan(&id)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "INSERT INTO household_members (household_id, user_id, role, stay_id) VALUES ($1, $2, 'member', $3)", inv.HouseholdID, id, inv.ID)
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		a.renderJoin(w, r, inv, nil, "join.full")
		return
	}
	if errors.Is(err, errTaken) {
		a.renderJoin(w, r, inv, nil, "error.duplicate")
		return
	}
	if err == nil {
		err = a.startSessionUntil(ctx, w, id, inv.Until)
	}
	if err != nil {
		serverError(w, err)
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}
