package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

// Ben invites guests to his household for a stay. Whoever opens its link types a name and is in, without a login,
// until the stay's last day or until Ben ends it.
func TestGuestsJoinAStay(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	ctx := allHouseholds(context.Background())
	de := translations["de"]
	anna, ben, dora := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false), loginAs(t, a, "Dora", false)
	expect(t, request(t, h, "POST", "/instance/households", url.Values{"name": {"Muster"}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}, "admin": {"Ben"}}, anna),
		http.StatusSeeOther, "")
	muster := householdID(t, "Muster")
	in := func(method, path, body string, c *http.Cookie) response {
		t.Helper()
		return requestJSON(t, h, method, fmt.Sprintf("/api/households/%d%s", muster, path), body, c)
	}
	expect(t, in("POST", "/members", `{"login":"Dora","role":"member"}`, ben), http.StatusNoContent, "")
	invite := func(name string) (stay, string) {
		t.Helper()
		// Tomorrow is not over in any time zone.
		resp := in("POST", "/stays", fmt.Sprintf(`{"name":%q,"last_day":%q}`, name, time.Now().AddDate(0, 0, 1).Format(time.DateOnly)), ben)
		expect(t, resp, http.StatusCreated, fmt.Sprintf(`"name":%q`, name))
		var s stay
		if err := json.Unmarshal([]byte(resp.body), &s); err != nil {
			t.Fatal(err)
		}
		return s, "/join/" + s.Token
	}
	join := func(link, name string) *http.Cookie {
		t.Helper()
		resp := request(t, h, "POST", link, url.Values{"name": {name}})
		expect(t, resp, http.StatusSeeOther, "")
		return cookieNamed(resp, sessionCookie)
	}

	// Only an admin invites, with a name and not until a day gone by, and only admins see the link.
	expect(t, in("POST", "/stays", `{"name":"Skiwoche","last_day":"2099-01-01"}`, dora), http.StatusForbidden, "")
	expect(t, in("POST", "/stays", `{"name":"Skiwoche","last_day":"2020-01-01"}`, ben), http.StatusUnprocessableEntity, "error.invalid")
	expect(t, in("POST", "/stays", `{"name":" ","last_day":"2099-01-01"}`, ben), http.StatusUnprocessableEntity, "error.invalid")
	ski, link := invite("Skiwoche")
	expect(t, in("GET", "/stays", "", ben), http.StatusOK, ski.Token)
	expect(t, in("GET", "/stays", "", dora), http.StatusForbidden, "")

	// The link names the household and asks for a name. Opening it makes no guest, and a link that opens no stay says
	// so whether it ever did or not.
	expect(t, request(t, h, "GET", link, nil), http.StatusOK, `<h1 class="small">Muster</h1>`)
	expect(t, request(t, h, "GET", "/join/nothing", nil), http.StatusNotFound, de["join.ended"])
	expect(t, request(t, h, "POST", link, url.Values{"name": {" "}}), http.StatusUnprocessableEntity, de["error.invalid"])
	expect(t, in("GET", "/members", "", ben), http.StatusOK, `[{"id":2,"name":"Ben","role":"admin"},{"id":3,"name":"Dora","role":"member"}]`)
	// Whoever is signed in goes on to the app.
	expect(t, request(t, h, "GET", link, nil, ben), http.StatusSeeOther, "")

	// Mara types her name and is a guest: a member of this household, who does what a member does.
	mara := join(link, "Mara")
	maraID := userID(t, "Mara")
	expect(t, request(t, h, "GET", "/api/me", nil, mara), http.StatusOK, `"guest":true,"local":false`)
	expect(t, request(t, h, "GET", "/api/me", nil, mara), http.StatusOK, `"name":"Muster","currency":"CHF","time_zone":"Europe/Zurich","role":"member"`)
	expect(t, in("GET", "/members", "", mara), http.StatusOK, fmt.Sprintf(`{"id":%d,"name":"Mara","role":"member","stay":%d}`, maraID, ski.ID))
	expect(t, in("POST", "/ops", fmt.Sprintf(`{"ops":[{"id":%q,"entity":"plan_entries","entity_id":%q,"at":1,"fields":{"text":"Raclette","state":"idea"}}]}`, newUUID(), newUUID()), mara),
		http.StatusOK, `"refused":[]`)
	expect(t, request(t, h, "GET", link, nil, mara), http.StatusSeeOther, "")
	// Her session ends with the stay's last day.
	var long bool
	if err := a.db.QueryRow(ctx, "SELECT max(expires_at) > now() + interval '3 days' FROM sessions WHERE user_id = $1", maraID).Scan(&long); err != nil || long {
		t.Errorf("the guest's session outlasts the stay (%v)", err)
	}

	// A guest creates no household, invites nobody, and is no login: nobody adds her to a household by her name,
	// makes her an admin or finds her among the instance's users.
	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"Maras","currency":"CHF","time_zone":"Europe/Zurich"}`, mara), http.StatusForbidden, "error.guest")
	expect(t, in("POST", "/stays", `{"name":"Mehr","last_day":"2099-01-01"}`, mara), http.StatusForbidden, "")
	expect(t, in("POST", "/members", `{"login":"Mara","role":"admin"}`, ben), http.StatusUnprocessableEntity, "error.no_login")
	expect(t, in("PUT", fmt.Sprintf("/members/%d", maraID), `{"role":"admin"}`, ben), http.StatusNotFound, "")
	if users := request(t, h, "GET", "/instance", nil, anna); users.StatusCode != http.StatusOK || strings.Contains(users.body, "Mara") {
		t.Errorf("the instance lists a guest:\n%s", users.body)
	}

	// The link shows the stay's guests, each in the colour the app shows them in: Mara is third of the household's
	// members. She comes back on another phone as the same guest, however she writes her name.
	expect(t, request(t, h, "GET", link, nil), http.StatusOK, `<button class="pill" name="name" value="Mara"><span class="avatar who" data-who="2" aria-hidden="true">M</span>Mara</button>`)
	expect(t, request(t, h, "GET", "/api/me", nil, join(link, "mara")), http.StatusOK, fmt.Sprintf(`{"id":%d,"name":"Mara"`, maraID))
	// A member's name makes no guest, typed at the link or taken later.
	expect(t, request(t, h, "POST", link, url.Values{"name": {"dora"}}), http.StatusUnprocessableEntity, de["error.duplicate"])
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":"Dora"}`, mara), http.StatusUnprocessableEntity, "error.duplicate")

	// Carla has a login and opens the link signed in: she joins as herself, a member until the stay goes, whom nobody
	// makes an admin.
	carla := loginAs(t, a, "Carla", false)
	expect(t, request(t, h, "GET", link, nil, carla), http.StatusOK, `<span class="value">Carla</span>`)
	expect(t, request(t, h, "GET", "/api/me", nil, carla), http.StatusOK, `"households":[]`)
	expect(t, request(t, h, "POST", link, nil, carla), http.StatusSeeOther, "")
	expect(t, request(t, h, "GET", "/api/me", nil, carla), http.StatusOK, `"name":"Carla","language":"","admin":false,"guest":false`)
	expect(t, request(t, h, "GET", "/api/me", nil, carla), http.StatusOK, fmt.Sprintf(`"prices":true,"until":%q}`, ski.LastDay))
	expect(t, request(t, h, "GET", "/api/me", nil, mara), http.StatusOK, fmt.Sprintf(`"prices":true,"until":%q}`, ski.LastDay))
	expect(t, request(t, h, "GET", link, nil, carla), http.StatusSeeOther, "")
	carlaID := userID(t, "Carla")
	expect(t, in("GET", "/members", "", ben), http.StatusOK, fmt.Sprintf(`{"id":%d,"name":"Carla","role":"member","stay":%d}`, carlaID, ski.ID))
	expect(t, in("PUT", fmt.Sprintf("/members/%d", carlaID), `{"role":"admin"}`, ben), http.StatusNotFound, "")

	// Ben removes a guest, who is signed out.
	jonas := join(link, "Jonas")
	// A guest changes their name, but not to another guest's: the stay's link tells them apart by it.
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":"mara"}`, jonas), http.StatusUnprocessableEntity, "error.duplicate")
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"name":" Jonas K "}`, jonas), http.StatusNoContent, "")
	expect(t, in("DELETE", fmt.Sprintf("/members/%d", userID(t, "Jonas K")), "", ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, jonas), http.StatusUnauthorized, "")

	// Ben ends the stay: its guests are signed out and its link opens nothing.
	expect(t, in("DELETE", fmt.Sprintf("/stays/%d", ski.ID), "", dora), http.StatusForbidden, "")
	expect(t, in("DELETE", fmt.Sprintf("/stays/%d", ski.ID), "", ben), http.StatusNoContent, "")
	expect(t, in("DELETE", fmt.Sprintf("/stays/%d", ski.ID), "", ben), http.StatusNotFound, "")
	expect(t, request(t, h, "GET", "/api/me", nil, mara), http.StatusUnauthorized, "")
	// Carla keeps her login and is out of the household.
	expect(t, request(t, h, "GET", "/api/me", nil, carla), http.StatusOK, `"households":[]`)
	expect(t, request(t, h, "GET", link, nil), http.StatusNotFound, de["join.ended"])
	expect(t, request(t, h, "POST", link, url.Values{"name": {"Mara"}}), http.StatusNotFound, de["join.ended"])

	// After its last day a stay's link opens nothing, and the cleanup takes the stay and its guests away.
	_, link = invite("Sommer")
	timo := join(link, "Timo")
	if _, err := a.db.Exec(ctx, "UPDATE stays SET last_day = last_day - 3"); err != nil {
		t.Fatal(err)
	}
	expect(t, request(t, h, "GET", link, nil), http.StatusNotFound, de["join.ended"])
	if err := a.cleanup(context.Background(), time.Now()); err != nil {
		t.Fatal(err)
	}
	expect(t, request(t, h, "GET", "/api/me", nil, timo), http.StatusUnauthorized, "")
	expect(t, in("GET", "/members", "", ben), http.StatusOK, `[{"id":2,"name":"Ben","role":"admin"},{"id":3,"name":"Dora","role":"member"}]`)
}
