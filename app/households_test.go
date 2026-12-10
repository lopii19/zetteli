package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

// Two households on one instance: Anna, the instance's admin, creates them with Ben and Carla as their admins. Each
// household sees its own members and nothing of the other, not even that it exists.
func TestHouseholdsAreApart(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	de := translations["de"]
	anna, ben, carla := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false), loginAs(t, a, "Carla", false)
	dora := loginAs(t, a, "Dora", false)

	create := func(form url.Values, status int, text string) {
		t.Helper()
		expect(t, request(t, h, "POST", "/instance/households", form, anna), status, text)
	}
	create(url.Values{"name": {"Muster"}, "currency": {"chf"}, "time_zone": {"Europe/Zurich"}, "admin": {"Ben"}}, http.StatusSeeOther, "")
	create(url.Values{"name": {"Beispiel"}, "currency": {"EUR"}, "time_zone": {"Europe/Berlin"}, "admin": {"carla"}}, http.StatusSeeOther, "")
	create(url.Values{"name": {"Mond"}, "currency": {"CHF"}, "time_zone": {"Moon/Base"}, "admin": {"Ben"}}, http.StatusUnprocessableEntity, de["error.invalid"])
	create(url.Values{"name": {"Mond"}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}, "admin": {"Nobody"}}, http.StatusUnprocessableEntity, de["error.no_login"])
	expect(t, request(t, h, "GET", "/instance", nil, anna), http.StatusOK, `<span class="name">Beispiel</span>`)
	expect(t, request(t, h, "GET", "/instance", nil, ben), http.StatusSeeOther, "")
	expect(t, request(t, h, "POST", "/instance/households", url.Values{"name": {"Bens"}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}, "admin": {"Ben"}}, ben), http.StatusForbidden, "")
	muster, beispiel := householdID(t, "Muster"), householdID(t, "Beispiel")
	// Each household opens on a page of its own; a refused one to add opens its form again, with what was typed.
	expect(t, request(t, h, "GET", fmt.Sprintf("/instance/households/%d", muster), nil, anna), http.StatusOK, `value="Muster"`)
	expect(t, request(t, h, "GET", fmt.Sprintf("/instance/households/%d", beispiel+1000), nil, anna), http.StatusNotFound, "")
	expect(t, request(t, h, "POST", "/instance/households", url.Values{"name": {"Mond"}, "currency": {"CHF"}, "time_zone": {"Moon/Base"}, "admin": {"Ben"}}, anna),
		http.StatusUnprocessableEntity, `class="overlay open" id="new-household"`)

	// The app lists each user's own households only.
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, fmt.Sprintf(`"households":[{"id":%d,"name":"Muster","currency":"CHF","time_zone":"Europe/Zurich","role":"admin","hidden":false,"archived":false,"accent":"yellow","members":1,"prices":true}]`, muster))
	expect(t, request(t, h, "GET", "/api/me", nil, anna), http.StatusOK, `"households":[]`)

	in := func(household int64, method, path, body string, c *http.Cookie) response {
		t.Helper()
		return requestJSON(t, h, method, fmt.Sprintf("/api/households/%d%s", household, path), body, c)
	}
	// A household its user is no member of is not found, like one that does not exist, for the instance's admin too.
	for _, c := range []*http.Cookie{ben, anna} {
		expect(t, in(beispiel, "GET", "/members", "", c), http.StatusNotFound, "")
	}
	expect(t, in(beispiel+1000, "GET", "/members", "", ben), http.StatusNotFound, "")

	// Ben adds Dora by her login's name, exactly; a list to choose from would show him who else uses the instance.
	expect(t, in(muster, "POST", "/members", `{"login":"Nobody","role":"member"}`, ben), http.StatusUnprocessableEntity, `"error":"error.no_login"`)
	expect(t, in(muster, "POST", "/members", `{"login":"dora","role":"owner"}`, ben), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	expect(t, in(muster, "POST", "/members", `{"login":"dora","role":"member"}`, ben), http.StatusNoContent, "")
	members := in(muster, "GET", "/members", "", dora)
	expect(t, members, http.StatusOK, `"name":"Ben","role":"admin"}`)
	expect(t, members, http.StatusOK, `"name":"Dora","role":"member"}`)
	if strings.Contains(members.body, "Carla") {
		t.Errorf("the other household's admin is listed:\n%s", members.body)
	}
	// A member does everything but manage the members.
	expect(t, in(muster, "POST", "/members", `{"login":"Carla","role":"member"}`, dora), http.StatusForbidden, "")
	// Carla cannot reach into Ben's household, nor take Dora into hers by Ben's household's ID.
	expect(t, in(muster, "POST", "/members", `{"login":"Carla","role":"admin"}`, carla), http.StatusNotFound, "")

	// The household keeps an admin.
	benID, doraID := userID(t, "Ben"), userID(t, "Dora")
	expect(t, in(muster, "PUT", fmt.Sprintf("/members/%d", benID), `{"role":"member"}`, ben), http.StatusUnprocessableEntity, `"error":"error.last_admin"`)
	expect(t, in(muster, "DELETE", fmt.Sprintf("/members/%d", benID), "", ben), http.StatusUnprocessableEntity, `"error":"error.last_admin"`)
	expect(t, in(muster, "PUT", fmt.Sprintf("/members/%d", doraID), `{"role":"admin"}`, ben), http.StatusNoContent, "")
	expect(t, in(muster, "PUT", fmt.Sprintf("/members/%d", benID), `{"role":"member"}`, ben), http.StatusNoContent, "")
	expect(t, in(muster, "DELETE", fmt.Sprintf("/members/%d", benID), "", dora), http.StatusNoContent, "")
	expect(t, in(muster, "GET", "/members", "", ben), http.StatusNotFound, "")
	// A member of the other household is not found here.
	expect(t, in(muster, "DELETE", fmt.Sprintf("/members/%d", userID(t, "Carla")), "", dora), http.StatusNotFound, "")

	// Dora is in both households once Carla adds her, with a role in each.
	expect(t, in(beispiel, "POST", "/members", `{"login":"Dora","role":"member"}`, carla), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"role":"member","hidden":false,"archived":false,"accent":"yellow","members":2,"prices":true},{"id":`+fmt.Sprint(muster))

	// The instance's admin renames a household, makes another login its admin and an admin a member, but not the last.
	expect(t, request(t, h, "POST", fmt.Sprintf("/instance/households/%d", muster),
		url.Values{"name": {"Muster-Beispiel"}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}}, anna), http.StatusSeeOther, "")
	admins := fmt.Sprintf("/instance/households/%d/admins", muster)
	expect(t, request(t, h, "POST", admins, url.Values{"admin": {"Nobody"}}, anna), http.StatusUnprocessableEntity, de["error.no_login"])
	expect(t, request(t, h, "POST", admins, url.Values{"admin": {"Ben"}}, ben), http.StatusForbidden, "")
	expect(t, request(t, h, "POST", admins, url.Values{"admin": {"Ben"}}, anna), http.StatusSeeOther, "")
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"name":"Muster-Beispiel","currency":"CHF","time_zone":"Europe/Zurich","role":"admin"`)
	expect(t, request(t, h, "GET", fmt.Sprintf("/instance/households/%d", muster), nil, anna), http.StatusOK, "2 Mitglieder")
	expect(t, request(t, h, "POST", fmt.Sprintf("%s/%d/delete", admins, doraID), nil, anna), http.StatusSeeOther, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"name":"Muster-Beispiel","currency":"CHF","time_zone":"Europe/Zurich","role":"member"`)
	expect(t, request(t, h, "POST", fmt.Sprintf("%s/%d/delete", admins, benID), nil, anna), http.StatusUnprocessableEntity, de["error.last_admin"])
	expect(t, request(t, h, "POST", fmt.Sprintf("%s/%d/delete", admins, doraID), nil, anna), http.StatusNotFound, "")

	// A query that names no household sees none of their rows.
	var n int
	if err := a.db.QueryRow(context.Background(), "SELECT count(*) FROM household_members").Scan(&n); err != nil || n != 0 {
		t.Errorf("%d memberships seen without a household (%v)", n, err)
	}
	if err := a.db.QueryRow(withHousehold(context.Background(), fmt.Sprint(beispiel)), "SELECT count(*) FROM household_members").Scan(&n); err != nil || n != 2 {
		t.Errorf("%d memberships seen in Beispiel (%v), want Carla's and Dora's", n, err)
	}

	// The instance's admin deletes a household with all it has; the other one and the users stay.
	expect(t, request(t, h, "POST", fmt.Sprintf("/instance/households/%d/delete", beispiel), nil, ben), http.StatusForbidden, "")
	expect(t, in(beispiel, "POST", "/ops", fmt.Sprintf(`{"ops":[{"id":%q,"entity":"stores","entity_id":%q,"at":1,"fields":{"name":"Lidl"}}]}`, newUUID(), newUUID()), carla),
		http.StatusOK, `"refused":[]`)
	expect(t, request(t, h, "POST", fmt.Sprintf("/instance/households/%d/delete", beispiel), nil, anna), http.StatusSeeOther, "")
	expect(t, request(t, h, "POST", fmt.Sprintf("/instance/households/%d/delete", beispiel), nil, anna), http.StatusNotFound, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, fmt.Sprintf(`"households":[{"id":%d,`, muster))
	var stores int
	if err := testDB.QueryRow(allHouseholds(context.Background()), "SELECT count(*) FROM stores WHERE household_id = $1", beispiel).Scan(&stores); err != nil || stores != 0 {
		t.Errorf("%d stores left of the deleted household (%v)", stores, err)
	}
}

// Any user creates a household and is its admin. Each member hides it from their own list; an admin archives it for
// every member but its admins, who bring it back.
func TestOwnHouseholds(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	ben, dora := loginAs(t, a, "Ben", false), loginAs(t, a, "Dora", false)

	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"WG","currency":"chf","time_zone":"Moon/Base"}`, ben), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"","currency":"CHF","time_zone":"Europe/Zurich"}`, ben), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"WG","currency":"chf","time_zone":"Europe/Zurich","accent":"pink"}`, ben), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"WG","currency":"chf","time_zone":"Europe/Zurich","accent":"blue"}`, ben), http.StatusCreated, `"id":`)
	wg := householdID(t, "WG")
	// A name another household has is no reason to refuse: that would tell Dora it exists.
	expect(t, requestJSON(t, h, "POST", "/api/households", `{"name":"WG","currency":"EUR","time_zone":"Europe/Berlin"}`, dora), http.StatusCreated, `"id":`)
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK,
		fmt.Sprintf(`"households":[{"id":%d,"name":"WG","currency":"CHF","time_zone":"Europe/Zurich","role":"admin","hidden":false,"archived":false,"accent":"blue","members":1,"prices":true}]`, wg))

	in := func(method, path, body string, c *http.Cookie) response {
		t.Helper()
		return requestJSON(t, h, method, fmt.Sprintf("/api/households/%d%s", wg, path), body, c)
	}
	expect(t, in("GET", "/changes", "", ben), http.StatusOK, `"categories"`)
	expect(t, in("POST", "/members", `{"login":"Dora","role":"member"}`, ben), http.StatusNoContent, "")
	doraWG := fmt.Sprintf(`{"id":%d,"name":"WG","currency":"CHF","time_zone":"Europe/Zurich","role":"member"`, wg)

	// Dora hides it for herself; Ben's list stays as it is.
	expect(t, in("PUT", "/hidden", `{"hidden":true}`, dora), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, doraWG+`,"hidden":true,"archived":false,`)
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"role":"admin","hidden":false`)
	expect(t, in("PUT", "/hidden", `{"hidden":false}`, dora), http.StatusNoContent, "")

	// Only an admin archives it. Dora no longer sees or reaches it; Ben does, to bring it back.
	expect(t, in("PUT", "/archived", `{"archived":true}`, dora), http.StatusForbidden, "")
	expect(t, in("PUT", "/archived", `{"archived":true}`, ben), http.StatusNoContent, "")
	expect(t, in("GET", "/changes", "", dora), http.StatusNotFound, "")
	expect(t, in("PUT", "/archived", `{"archived":false}`, dora), http.StatusNotFound, "")
	expect(t, in("GET", "/changes", "", ben), http.StatusOK, `"categories"`)
	if r := request(t, h, "GET", "/api/me", nil, dora); strings.Contains(r.body, fmt.Sprintf(`"id":%d,`, wg)) {
		t.Errorf("the archived household is listed to a member:\n%s", r.body)
	}
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"role":"admin","hidden":false,"archived":true,`)
	expect(t, in("PUT", "/archived", `{"archived":false}`, ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, doraWG+`,"hidden":false,"archived":false,`)

	// Only an admin says whether the household follows prices.
	expect(t, in("PUT", "/prices", `{"prices":false}`, dora), http.StatusForbidden, "")
	expect(t, in("PUT", "/prices", `{"prices":false}`, ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"prices":false`)
	expect(t, in("PUT", "/prices", `{"prices":true}`, ben), http.StatusNoContent, "")
	// Only an admin renames the household and changes its time zone, to one there is.
	expect(t, in("PUT", "/details", `{"name":"WG Nord","time_zone":"Europe/Lisbon"}`, dora), http.StatusForbidden, "")
	expect(t, in("PUT", "/details", `{"name":"WG Nord","time_zone":"Mars/Olympus"}`, ben), http.StatusUnprocessableEntity, "error.invalid")
	expect(t, in("PUT", "/details", `{"name":" WG Nord ","time_zone":"Europe/Lisbon"}`, ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"name":"WG Nord","currency":"CHF","time_zone":"Europe/Lisbon"`)
	expect(t, in("PUT", "/details", `{"name":"WG","time_zone":"Europe/Zurich"}`, ben), http.StatusNoContent, "")
	// The currency is corrected while the household has no price, to three letters; with one it stays.
	expect(t, in("PUT", "/details", `{"name":"WG","time_zone":"Europe/Zurich","currency":"euro"}`, ben), http.StatusUnprocessableEntity, "error.invalid")
	expect(t, in("PUT", "/details", `{"name":"WG","time_zone":"Europe/Zurich","currency":"eur"}`, ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"name":"WG","currency":"EUR"`)
	expect(t, in("PUT", "/details", `{"name":"WG","time_zone":"Europe/Zurich","currency":"CHF"}`, ben), http.StatusNoContent, "")
	bens, store, product := phone{t, h, wg, ben}, newUUID(), newUUID()
	if r := bens.send(
		set("stores", store, 1, map[string]any{"name": "Laden", "position": 1, "category_order": []string{}}),
		set("products", product, 1, map[string]any{"name": "Brot", "category_id": bens.pull(-1).Categories[0].ID, "store_ids": []string{}}),
		set("prices", newUUID(), 2, map[string]any{"product_id": product, "store_id": store, "price": 3, "package_amount": 1, "package_unit": "pc", "source": "entered", "at": "2026-11-30T10:00:00Z"}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	expect(t, in("PUT", "/details", `{"name":"WG","time_zone":"Europe/Zurich","currency":"EUR"}`, ben), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"name":"WG","currency":"CHF"`)
	expect(t, in("PUT", "/accent", `{"accent":"pink"}`, ben), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	// Each member changes the household's colour for themselves, to one of the app's accents or one of their own.
	expect(t, in("PUT", "/accent", `{"accent":"#0b6e4f"}`, dora), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"accent":"#0b6e4f","members":2,"prices":true}`)
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"accent":"blue","members":2,"prices":true}`)

	// A user's hand goes with them, and saving it leaves their language as it is.
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"language":"en"}`, dora), http.StatusNoContent, "")
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"left_handed":true}`, dora), http.StatusNoContent, "")
	me := request(t, h, "GET", "/api/me", nil, dora)
	expect(t, me, http.StatusOK, `"language":"en"`)
	expect(t, me, http.StatusOK, `"left_handed":true`)

	// So does the colour the others see them in, which the household's phones get with its members.
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"colour":"pink"}`, dora), http.StatusUnprocessableEntity, `"error":"error.invalid"`)
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"colour":"#0b6e4f"}`, dora), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"left_handed":true,"colour":"#0b6e4f"`)
	expect(t, in("GET", "/changes", "", ben), http.StatusOK, `"name":"Dora","colour":"#0b6e4f"}`)
	// No colour is one by their place among the members again.
	expect(t, requestJSON(t, h, "PUT", "/api/me", `{"colour":""}`, dora), http.StatusNoContent, "")
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"left_handed":true,"colour":""`)

	// A member takes nobody out of the household but themselves, and the last admin stays.
	expect(t, in("DELETE", fmt.Sprintf("/members/%d", userID(t, "Ben")), "", dora), http.StatusForbidden, "")
	expect(t, in("DELETE", fmt.Sprintf("/members/%d", userID(t, "Ben")), "", ben), http.StatusUnprocessableEntity, `"error":"error.last_admin"`)
	expect(t, in("DELETE", fmt.Sprintf("/members/%d", userID(t, "Dora")), "", dora), http.StatusNoContent, "")
	expect(t, in("GET", "/changes", "", dora), http.StatusNotFound, "")

	// Only an admin deletes the household, with all it holds; Dora's own of the same name stays.
	expect(t, in("POST", "/members", `{"login":"Dora","role":"member"}`, ben), http.StatusNoContent, "")
	expect(t, in("DELETE", "/", "", dora), http.StatusForbidden, "")
	expect(t, in("DELETE", "/", "", ben), http.StatusNoContent, "")
	expect(t, in("GET", "/changes", "", ben), http.StatusNotFound, "")
	expect(t, request(t, h, "GET", "/api/me", nil, ben), http.StatusOK, `"households":[]`)
	expect(t, request(t, h, "GET", "/api/me", nil, dora), http.StatusOK, `"name":"WG","currency":"EUR","time_zone":"Europe/Berlin","role":"admin"`)
}

func householdID(t *testing.T, name string) int64 {
	t.Helper()
	var id int64
	if err := testDB.QueryRow(context.Background(), "SELECT id FROM households WHERE name = $1", name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func userID(t *testing.T, name string) int64 {
	t.Helper()
	var id int64
	if err := testDB.QueryRow(context.Background(), "SELECT id FROM users WHERE name = $1", name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}
