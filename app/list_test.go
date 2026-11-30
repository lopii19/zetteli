package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"time"
)

type listData struct {
	Stores []struct {
		ID            string   `json:"id"`
		Name          string   `json:"name"`
		CategoryOrder []string `json:"category_order"`
	} `json:"stores"`
	Categories []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"categories"`
	Products []struct {
		ID         string   `json:"id"`
		Name       string   `json:"name"`
		CategoryID string   `json:"category_id"`
		StoreIDs   []string `json:"store_ids"`
	} `json:"products"`
	Items []struct {
		ID             string   `json:"id"`
		ProductID      string   `json:"product_id"`
		Amount         *float64 `json:"amount"`
		Unit           string   `json:"unit"`
		Note           string   `json:"note"`
		Checked        bool     `json:"checked"`
		CheckedStoreID *string  `json:"checked_store_id"`
	} `json:"items"`
}

// household is a household on the test instance with admin as its admin, created by the instance's admin.
func newHousehold(t *testing.T, h http.Handler, instanceAdmin *http.Cookie, name, admin string) int64 {
	t.Helper()
	expect(t, request(t, h, "POST", "/instance/households",
		url.Values{"name": {name}, "currency": {"CHF"}, "time_zone": {"Europe/Zurich"}, "admin": {admin}}, instanceAdmin), http.StatusSeeOther, "")
	return householdID(t, name)
}

func decode[T any](t *testing.T, resp response) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(resp.body), &v); err != nil {
		t.Fatalf("%d %s: %v", resp.StatusCode, resp.body, err)
	}
	return v
}

func TestTheList(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna, ben, dora := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false), loginAs(t, a, "Dora", false)
	muster := newHousehold(t, h, anna, "Muster", "Ben")
	expect(t, requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/members", muster), `{"login":"Dora","role":"member"}`, ben), http.StatusNoContent, "")
	in := func(method, path, body string, c *http.Cookie) response {
		t.Helper()
		return requestJSON(t, h, method, fmt.Sprintf("/api/households/%d%s", muster, path), body, c)
	}
	created := func(method, path, body string, c *http.Cookie) string {
		t.Helper()
		resp := in(method, path, body, c)
		expect(t, resp, http.StatusCreated, `"id"`)
		return decode[struct{ ID string }](t, resp).ID
	}
	data := func() listData {
		t.Helper()
		return decode[listData](t, in("GET", "/data", "", dora))
	}

	// A new household starts with categories in the language of whoever created it, in a default order.
	cats := data().Categories
	if len(cats) < 8 || cats[0].Name != "Obst & Gemüse" {
		t.Fatalf("default categories: %+v", cats)
	}
	category := map[string]string{}
	for _, c := range cats {
		category[c.Name] = c.ID
	}
	fruit, drinks := category["Obst & Gemüse"], category["Getränke"]

	// The household's admin sets up the stores; a member can't.
	migros := created("POST", "/stores", `{"name":"Migros"}`, ben)
	coop := created("POST", "/stores", `{"name":"Coop"}`, ben)
	expect(t, in("POST", "/stores", `{"name":"Migros"}`, ben), http.StatusUnprocessableEntity, `"error.duplicate"`)
	expect(t, in("POST", "/stores", `{"name":"Ikea"}`, dora), http.StatusForbidden, "")
	expect(t, in("PUT", "/stores/order", fmt.Sprintf(`{"ids":[%q,%q]}`, coop, migros), ben), http.StatusNoContent, "")
	// Coop's aisles start with the drinks; the household's default order stays.
	expect(t, in("PUT", "/stores/"+coop+"/order", fmt.Sprintf(`{"ids":[%q,%q]}`, drinks, fruit), ben), http.StatusNoContent, "")
	d := data()
	if len(d.Stores) != 2 || d.Stores[0].Name != "Coop" || !slices.Equal(d.Stores[0].CategoryOrder, []string{drinks, fruit}) || len(d.Stores[1].CategoryOrder) != 0 {
		t.Fatalf("stores: %+v", d.Stores)
	}
	expect(t, in("PUT", "/categories/order", fmt.Sprintf(`{"ids":[%q,%q]}`, drinks, fruit), ben), http.StatusNoContent, "")
	if d := data(); d.Categories[0].ID != drinks || d.Categories[1].ID != fruit || len(d.Categories) != len(cats) {
		t.Fatalf("default order: %+v", d.Categories)
	}
	expect(t, in("PUT", "/categories/order", `{"ids":["not an id"]}`, ben), http.StatusUnprocessableEntity, `"error.invalid"`)

	// Members add products: a product with no store is sold anywhere.
	gurke := created("POST", "/products", fmt.Sprintf(`{"name":"Gurke","category_id":%q,"store_ids":[]}`, fruit), dora)
	oat := created("POST", "/products", fmt.Sprintf(`{"name":"Haferdrink","category_id":%q,"store_ids":[%q]}`, drinks, coop), dora)
	expect(t, in("POST", "/products", fmt.Sprintf(`{"name":"gurke","category_id":%q,"store_ids":[]}`, fruit), dora), http.StatusUnprocessableEntity, `"error.duplicate"`)
	expect(t, in("POST", "/products", `{"name":"Brot","category_id":"","store_ids":[]}`, dora), http.StatusUnprocessableEntity, `"error.invalid"`)

	// The list holds a product once: adding it again adds the amount when the unit is the same.
	item := created("POST", "/items", fmt.Sprintf(`{"product_id":%q,"amount":2,"unit":"pc","note":"Nostrami"}`, gurke), dora)
	if again := created("POST", "/items", fmt.Sprintf(`{"product_id":%q,"amount":1,"unit":"pc","note":""}`, gurke), ben); again != item {
		t.Errorf("a second item %s for the same product", again)
	}
	created("POST", "/items", fmt.Sprintf(`{"product_id":%q,"amount":1,"unit":"l","note":""}`, oat), dora)
	d = data()
	if len(d.Items) != 2 || d.Items[0].Amount == nil || *d.Items[0].Amount != 3 || d.Items[0].Note != "Nostrami" {
		t.Fatalf("items: %+v", d.Items)
	}
	expect(t, in("PUT", "/items/"+item, `{"amount":1.5,"unit":"kg","note":"bio"}`, dora), http.StatusNoContent, "")
	expect(t, in("PUT", "/items/"+item, `{"amount":-1,"unit":"kg","note":""}`, dora), http.StatusUnprocessableEntity, `"error.invalid"`)
	expect(t, in("PUT", "/items/"+item, `{"amount":1,"unit":"bucket","note":""}`, dora), http.StatusUnprocessableEntity, `"error.invalid"`)

	// Checking an item off keeps it on the list, with the store whose view it was checked in.
	oatItem := d.Items[1].ID
	expect(t, in("PUT", "/items/"+item+"/checked", fmt.Sprintf(`{"checked":true,"store_id":%q}`, migros), dora), http.StatusNoContent, "")
	expect(t, in("PUT", "/items/"+oatItem+"/checked", fmt.Sprintf(`{"checked":true,"store_id":%q}`, coop), ben), http.StatusNoContent, "")
	d = data()
	if !d.Items[0].Checked || d.Items[0].CheckedStoreID == nil || *d.Items[0].CheckedStoreID != migros {
		t.Fatalf("checked item: %+v", d.Items[0])
	}
	// Done shopping at Migros takes what that view shows and is checked off: the cucumber, not the oat drink, which Migros doesn't sell.
	expect(t, in("POST", "/done", fmt.Sprintf(`{"store_id":%q}`, migros), dora), http.StatusOK, `{"removed":1}`)
	if d := data(); len(d.Items) != 1 || d.Items[0].ID != oatItem {
		t.Fatalf("after done shopping at Migros: %+v", d.Items)
	}
	// Unchecked again, it stays; in the "All" view, done shopping takes every checked item.
	expect(t, in("PUT", "/items/"+oatItem+"/checked", `{"checked":false,"store_id":null}`, ben), http.StatusNoContent, "")
	expect(t, in("POST", "/done", `{"store_id":null}`, dora), http.StatusOK, `{"removed":0}`)
	expect(t, in("PUT", "/items/"+oatItem+"/checked", `{"checked":true,"store_id":null}`, ben), http.StatusNoContent, "")
	expect(t, in("POST", "/done", `{"store_id":null}`, dora), http.StatusOK, `{"removed":1}`)

	// A product that is checked off and added again is wanted again: it is unchecked, with the new amount.
	item = created("POST", "/items", fmt.Sprintf(`{"product_id":%q,"amount":2,"unit":"pc","note":""}`, gurke), dora)
	expect(t, in("PUT", "/items/"+item+"/checked", `{"checked":true,"store_id":null}`, dora), http.StatusNoContent, "")
	created("POST", "/items", fmt.Sprintf(`{"product_id":%q,"amount":1,"unit":"pc","note":""}`, gurke), dora)
	if d := data(); d.Items[0].Checked || *d.Items[0].Amount != 1 {
		t.Errorf("product added again after checking it off: %+v", d.Items[0])
	}
	expect(t, in("DELETE", "/items/"+item, "", dora), http.StatusNoContent, "")
	expect(t, in("DELETE", "/items/"+item, "", dora), http.StatusNotFound, "")

	// Products change their name, category and stores.
	expect(t, in("PUT", "/products/"+oat, fmt.Sprintf(`{"name":"Haferdrink Barista","category_id":%q,"store_ids":[%q,%q]}`, drinks, coop, migros), dora), http.StatusNoContent, "")
	if p := data().Products; p[1].Name != "Haferdrink Barista" || len(p[1].StoreIDs) != 2 {
		t.Errorf("products: %+v", p)
	}

	// Admins rename and delete stores and categories; a category with products stays.
	expect(t, in("PUT", "/stores/"+coop, `{"name":"Coop City"}`, ben), http.StatusNoContent, "")
	expect(t, in("DELETE", "/categories/"+drinks, "", ben), http.StatusUnprocessableEntity, `"error.in_use"`)
	snacks := created("POST", "/categories", `{"name":"Snacks"}`, ben)
	expect(t, in("PUT", "/categories/"+snacks, `{"name":"Chips"}`, ben), http.StatusNoContent, "")
	expect(t, in("DELETE", "/categories/"+snacks, "", ben), http.StatusNoContent, "")
	expect(t, in("DELETE", "/stores/"+coop, "", ben), http.StatusNoContent, "")
	if d := data(); len(d.Stores) != 1 || !slices.Equal(d.Products[1].StoreIDs, []string{migros}) {
		t.Errorf("after deleting a store: %+v %+v", d.Stores, d.Products)
	}

	// Nothing of another household can be referred to, nor reached by its ID.
	other := newHousehold(t, h, anna, "Beispiel", "Anna")
	otherData := decode[listData](t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/data", other), "", anna))
	otherStore := decode[struct{ ID string }](t, requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/stores", other), `{"name":"Denner"}`, anna)).ID
	expect(t, in("POST", "/products", fmt.Sprintf(`{"name":"Brot","category_id":%q,"store_ids":[]}`, otherData.Categories[0].ID), dora), http.StatusUnprocessableEntity, `"error.invalid"`)
	expect(t, in("POST", "/products", fmt.Sprintf(`{"name":"Brot","category_id":%q,"store_ids":[%q]}`, fruit, otherStore), dora), http.StatusUnprocessableEntity, `"error.invalid"`)
	expect(t, in("PUT", "/stores/"+otherStore, `{"name":"Mine"}`, ben), http.StatusNotFound, "")
	expect(t, in("POST", "/done", fmt.Sprintf(`{"store_id":%q}`, otherStore), dora), http.StatusOK, `{"removed":0}`)
	var n int
	if err := a.db.QueryRow(context.Background(), "SELECT (SELECT count(*) FROM categories) + (SELECT count(*) FROM products) + (SELECT count(*) FROM list_items)").Scan(&n); err != nil || n != 0 {
		t.Errorf("%d rows seen without a household (%v)", n, err)
	}
}

// Items still checked off are cleared at 04:00 in the household's time zone, in case nobody tapped "Done shopping".
func TestMorningCleanup(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	path := fmt.Sprintf("/api/households/%d", muster)
	cat := decode[listData](t, requestJSON(t, h, "GET", path+"/data", "", anna)).Categories[0].ID
	zurich, _ := time.LoadLocation("Europe/Zurich")
	for i, checked := range []time.Time{
		time.Date(2026, 12, 1, 22, 0, 0, 0, zurich), // yesterday evening: cleared
		time.Date(2026, 12, 2, 3, 59, 0, 0, zurich), // a minute before four: cleared
		time.Date(2026, 12, 2, 4, 0, 0, 0, zurich),  // at four: stays until tomorrow
		{}, // not checked: stays
	} {
		product := decode[struct{ ID string }](t, requestJSON(t, h, "POST", path+"/products", fmt.Sprintf(`{"name":"P%d","category_id":%q,"store_ids":[]}`, i, cat), anna)).ID
		requestJSON(t, h, "POST", path+"/items", fmt.Sprintf(`{"product_id":%q,"amount":null,"unit":"","note":""}`, product), anna)
		if !checked.IsZero() {
			if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE list_items SET checked_at = $2 WHERE product_id = $1", product, checked); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, now := range []time.Time{time.Date(2026, 12, 2, 3, 0, 0, 0, zurich), time.Date(2026, 12, 2, 9, 0, 0, 0, zurich)} {
		if err := a.cleanup(context.Background(), now); err != nil {
			t.Fatal(err)
		}
	}
	var left []string
	rows, _ := testDB.Query(allHouseholds(context.Background()), "SELECT p.name FROM list_items i JOIN products p ON p.id = i.product_id ORDER BY p.name")
	for rows.Next() {
		var name string
		rows.Scan(&name)
		left = append(left, name)
	}
	if !slices.Equal(left, []string{"P2", "P3"}) {
		t.Errorf("left after the cleanup: %v", left)
	}
}

// The development seed loads into an empty database, and its users sign in with their name.
func TestDevSeed(t *testing.T) {
	passwordIterations = 1000
	a := newTestApp(t)
	h := a.routes()
	if err := devSeed(context.Background(), testDB, "../dev/seed.sql"); err != nil {
		t.Fatal(err)
	}
	resp := request(t, h, "POST", "/login", localLoginForm("ben", "ben"))
	d := decode[listData](t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/data", householdID(t, "Muster")), "", cookieNamed(resp, sessionCookie)))
	if len(d.Stores) != 4 || len(d.Items) < 10 {
		t.Errorf("seeded %d stores and %d items", len(d.Stores), len(d.Items))
	}
}
