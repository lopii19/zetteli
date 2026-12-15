package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"testing"
	"time"
)

// priced is what /changes answers about prices, trips and rates, besides the list.
type priced struct {
	Seq    int64 `json:"seq"`
	Stores []struct {
		ID          string   `json:"id"`
		Currency    *string  `json:"currency"`
		VATRefund   bool     `json:"vat_refund"`
		VATReduced  *float64 `json:"vat_reduced"`
		VATStandard *float64 `json:"vat_standard"`
		VATMinimum  *float64 `json:"vat_minimum"`
	} `json:"stores"`
	Categories []struct {
		Name    string `json:"name"`
		VATRate string `json:"vat_rate"`
	} `json:"categories"`
	Products []struct {
		ID            string   `json:"id"`
		PackageAmount *float64 `json:"package_amount"`
		PackageUnit   string   `json:"package_unit"`
		VATRate       *string  `json:"vat_rate"`
	} `json:"products"`
	Prices []struct {
		ID            string  `json:"id"`
		ProductID     string  `json:"product_id"`
		StoreID       string  `json:"store_id"`
		Price         float64 `json:"price"`
		PackageAmount float64 `json:"package_amount"`
		PackageUnit   string  `json:"package_unit"`
		Source        string  `json:"source"`
		CreatedBy     int64   `json:"created_by"`
	} `json:"prices"`
	Trips []struct {
		ID      string  `json:"id"`
		StoreID *string `json:"store_id"`
		By      int64   `json:"by"`
		Items   []struct {
			ProductID string   `json:"product_id"`
			Price     *float64 `json:"price"`
		} `json:"items"`
	} `json:"trips"`
	Rates     map[string]float64 `json:"rates"`
	RateDates map[string]string  `json:"rate_dates"`
	Deleted   []struct {
		Entity string `json:"entity"`
		ID     string `json:"id"`
	} `json:"deleted"`
}

func (p phone) prices(since int64) priced {
	p.t.Helper()
	return decode[priced](p.t, requestJSON(p.t, p.h, "GET", p.changesPath(since), "", p.cookie))
}

func TestPrices(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna, ben := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	expect(t, requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/members", muster), `{"login":"Ben","role":"member"}`, anna), http.StatusNoContent, "")
	annas, bens := phone{t, h, muster, anna}, phone{t, h, muster, ben}

	// Household and drugstore goods carry the standard VAT rate, food the reduced one.
	start := annas.prices(-1)
	vat := map[string]string{}
	for _, c := range start.Categories {
		vat[c.Name] = c.VATRate
	}
	if vat["Obst & Gemüse"] != "reduced" || vat["Drogerie"] != "standard" || vat["Haushalt"] != "standard" {
		t.Errorf("VAT rates of the categories: %v", vat)
	}
	fruit := annas.pull(-1).Categories[0].ID

	// A store abroad has its currency and a VAT refund; a store at home has the household's currency.
	migros, kaufland, gurke := newUUID(), newUUID(), newUUID()
	if r := annas.send(
		set("stores", migros, 1, map[string]any{"name": "Migros", "position": 1, "category_order": []string{}}),
		set("stores", kaufland, 1, map[string]any{"name": "Kaufland", "position": 2, "category_order": []string{}, "currency": "EUR",
			"vat_refund": true, "vat_reduced": 7, "vat_standard": 19, "vat_minimum": 50.01}),
		set("products", gurke, 1, map[string]any{"name": "Gurke", "category_id": fruit, "store_ids": []string{}, "package_amount": 500, "package_unit": "g", "vat_rate": nil}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	d := annas.prices(-1)
	for _, s := range d.Stores {
		if s.ID == kaufland && (s.Currency == nil || *s.Currency != "EUR" || !s.VATRefund || *s.VATStandard != 19 || *s.VATMinimum != 50.01) {
			t.Errorf("Kaufland: %+v", s)
		}
		if s.ID == migros && s.Currency != nil {
			t.Errorf("Migros has its own currency: %+v", s)
		}
	}
	if p := d.Products[0]; *p.PackageAmount != 500 || p.PackageUnit != "g" || p.VATRate != nil {
		t.Errorf("product: %+v", p)
	}
	if r := annas.send(set("stores", kaufland, 2, map[string]any{"currency": "euro"})); !slices.Equal(refusals(r), []string{"error.invalid"}) {
		t.Errorf("a currency that is none: %+v", r)
	}

	// Ben enters a price; who did is the server's to say.
	price := newUUID()
	if r := bens.send(set("prices", price, 2, map[string]any{"product_id": gurke, "store_id": kaufland, "price": 0.79, "package_amount": 1, "package_unit": "pc",
		"source": "entered", "at": "2026-11-30T10:00:00Z", "created_by": 1})); len(r.Refused) != 0 {
		t.Fatalf("price refused: %+v", r)
	}
	if r := bens.send(set("prices", newUUID(), 2, map[string]any{"product_id": gurke, "store_id": kaufland, "price": -1, "package_amount": 1, "package_unit": "pc",
		"source": "entered", "at": "2026-11-30T10:00:00Z"})); !slices.Equal(refusals(r), []string{"error.invalid"}) {
		t.Errorf("a negative price: %+v", r)
	}
	if p := annas.prices(-1).Prices; len(p) != 1 || p[0].Price != 0.79 || p[0].CreatedBy != userID(t, "Ben") || p[0].Source != "entered" {
		t.Errorf("prices: %+v", p)
	}

	// Done shopping records the trip, with the prices shown.
	trip := newUUID()
	bens.send(set("trips", trip, 3, map[string]any{"store_id": kaufland, "at": "2026-11-30T11:00:00Z",
		"items": []map[string]any{{"product_id": gurke, "amount": 2, "unit": "pc", "price": 0.79, "currency": "EUR"}}}))
	if tr := annas.prices(-1).Trips; len(tr) != 1 || tr[0].By != userID(t, "Ben") || *tr[0].StoreID != kaufland || *tr[0].Items[0].Price != 0.79 {
		t.Errorf("trips: %+v", tr)
	}

	// The household's currency follows the store's at today's rate, which comes from Frankfurter.
	frankfurter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/rates" || r.URL.Query().Get("base") != "EUR" || r.URL.Query().Get("quotes") != "CHF" {
			http.NotFound(w, r)
			return
		}
		json.NewEncoder(w).Encode([]map[string]any{{"date": "2026-11-27", "base": "EUR", "quote": "CHF", "rate": 0.9412}})
	}))
	defer frankfurter.Close()
	a.frankfurterURL = frankfurter.URL
	if err := a.fetchRates(context.Background()); err != nil {
		t.Fatal(err)
	}
	if d := annas.prices(-1); d.Rates["EUR"] != 0.9412 || len(d.Rates) != 1 || d.RateDates["EUR"] != "2026-11-27" {
		t.Errorf("rates: %v of %v", d.Rates, d.RateDates)
	}
	// So does a phone that asks for changes only: the rate changes without any.
	if r := annas.prices(annas.prices(-1).Seq).Rates; r["EUR"] != 0.9412 {
		t.Errorf("rates with the changes: %v", r)
	}

	// With a price recorded, the household's currency stays: changing it would revalue every price.
	expect(t, request(t, h, "POST", fmt.Sprintf("/instance/households/%d", muster),
		url.Values{"name": {"Muster"}, "currency": {"EUR"}, "time_zone": {"Europe/Zurich"}}, anna), http.StatusSeeOther, "")
	var currency string
	if err := testDB.QueryRow(allHouseholds(context.Background()), "SELECT currency FROM households WHERE id = $1", muster).Scan(&currency); err != nil || currency != "CHF" {
		t.Errorf("currency %q (%v), want CHF", currency, err)
	}

	// A store's prices go with it, and its trips keep their items without it; a product's prices go with it.
	seq := annas.prices(-1).Seq
	annas.send(del("stores", kaufland, 4))
	after := annas.prices(seq)
	if len(after.Trips) != 1 || after.Trips[0].StoreID != nil || len(after.Deleted) != 2 {
		t.Errorf("after deleting the store: %+v", after)
	}
	price = newUUID()
	annas.send(set("prices", price, 5, map[string]any{"product_id": gurke, "store_id": migros, "price": 1.1, "package_amount": 1, "package_unit": "pc", "source": "entered", "at": "2026-11-30T12:00:00Z"}))
	seq = annas.prices(-1).Seq
	annas.send(del("products", gurke, 6))
	if gone := annas.prices(seq).Deleted; len(gone) != 2 {
		t.Errorf("after deleting the product: %+v", gone)
	}
}

// The morning cleanup ends the trip nobody ended: it records the trip, and the prices shown, for the store each item was
// checked off in.
func TestCleanupRecordsTrips(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	annas := phone{t, h, muster, anna}
	cat := annas.pull(-1).Categories[0].ID
	migros, milk, bread := newUUID(), newUUID(), newUUID()
	annas.send(
		set("stores", migros, 1, map[string]any{"name": "Migros", "position": 1, "category_order": []string{}}),
		set("products", milk, 1, map[string]any{"name": "Milch", "category_id": cat, "store_ids": []string{}}),
		set("products", bread, 1, map[string]any{"name": "Brot", "category_id": cat, "store_ids": []string{}}),
		set("prices", newUUID(), 1, map[string]any{"product_id": milk, "store_id": migros, "price": 1.6, "package_amount": 1, "package_unit": "l", "source": "entered", "at": "2026-11-30T08:00:00Z"}),
		set("items", newUUID(), 1, map[string]any{"product_id": milk, "amount": 2, "unit": "l", "note": "", "checked_at": "2026-11-30T09:00:00Z", "checked_store_id": migros}),
		set("items", newUUID(), 1, map[string]any{"product_id": bread, "amount": nil, "unit": "", "note": "", "checked_at": "2026-11-30T09:00:00Z", "checked_store_id": nil}),
	)
	if err := a.cleanup(context.Background(), time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	d := annas.prices(-1)
	if len(d.Trips) != 2 {
		t.Fatalf("trips: %+v", d.Trips)
	}
	for _, tr := range d.Trips {
		switch {
		case tr.StoreID != nil && *tr.StoreID == migros:
			if len(tr.Items) != 1 || tr.Items[0].ProductID != milk || *tr.Items[0].Price != 1.6 {
				t.Errorf("trip at Migros: %+v", tr)
			}
		case tr.StoreID == nil:
			if len(tr.Items) != 1 || tr.Items[0].ProductID != bread || tr.Items[0].Price != nil {
				t.Errorf("trip without a store: %+v", tr)
			}
		}
	}
	if len(d.Prices) != 2 || d.Prices[1].Source != "trip" && d.Prices[0].Source != "trip" {
		t.Errorf("prices after the cleanup: %+v", d.Prices)
	}
}

func TestLooseAndOwnUnits(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna, ben := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	expect(t, requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/members", muster), `{"login":"Ben","role":"member"}`, anna), http.StatusNoContent, "")
	annas, bens := phone{t, h, muster, anna}, phone{t, h, muster, ben}
	category := annas.pull(-1).Categories[0].ID

	// Any member gives the household a unit, with what it holds or without, and counts an item in it.
	dose, sixer, ginger, item := newUUID(), newUUID(), newUUID(), newUUID()
	if r := bens.send(
		set("units", dose, 1, map[string]any{"name": "Dose"}),
		set("units", sixer, 1, map[string]any{"name": "6er", "package_amount": 6, "package_unit": "pc"}),
		set("products", ginger, 1, map[string]any{"name": "Ingwer", "category_id": category, "store_ids": []string{}, "loose": true}),
		set("items", item, 1, map[string]any{"product_id": ginger, "amount": 2, "unit": "Dose", "note": ""}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	type household struct {
		Units []struct {
			ID            string   `json:"id"`
			Name          string   `json:"name"`
			PackageAmount *float64 `json:"package_amount"`
			PackageUnit   string   `json:"package_unit"`
		} `json:"units"`
		Products []struct {
			Loose bool `json:"loose"`
		} `json:"products"`
		Items []struct {
			Unit string `json:"unit"`
		} `json:"items"`
	}
	pull := func() household {
		return decode[household](t, requestJSON(t, h, "GET", annas.changesPath(-1), "", anna))
	}
	d := pull()
	if len(d.Units) != 2 || len(d.Products) != 1 || !d.Products[0].Loose || len(d.Items) != 1 || d.Items[0].Unit != "Dose" {
		t.Fatalf("household: %+v", d)
	}
	for _, u := range d.Units {
		if u.ID == dose && (u.PackageAmount != nil || u.PackageUnit != "") {
			t.Errorf("Dose holds something: %+v", u)
		}
		if u.ID == sixer && (u.PackageAmount == nil || *u.PackageAmount != 6 || u.PackageUnit != "pc") {
			t.Errorf("6er: %+v", u)
		}
	}

	// A unit of a name the household has is that unit, and one that holds grams of nothing is refused.
	if r := annas.send(set("units", newUUID(), 2, map[string]any{"name": "dose"})); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	if r := annas.send(set("units", newUUID(), 2, map[string]any{"name": "Glas", "package_amount": 0, "package_unit": "g"})); !slices.Equal(refusals(r), []string{"error.invalid"}) {
		t.Errorf("a unit that holds nothing: %+v", r)
	}
	if d := pull(); len(d.Units) != 2 {
		t.Errorf("units: %+v", d.Units)
	}
}
