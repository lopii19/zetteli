package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

// pulled is what /changes answers.
type pulled struct {
	Seq    int64 `json:"seq"`
	Full   bool  `json:"full"`
	Stores []struct {
		ID            string   `json:"id"`
		Name          string   `json:"name"`
		Position      int      `json:"position"`
		CategoryOrder []string `json:"category_order"`
		Prices        bool     `json:"prices"`
	} `json:"stores"`
	Categories []struct {
		ID       string  `json:"id"`
		Name     string  `json:"name"`
		Position int     `json:"position"`
		StoreID  *string `json:"store_id"`
	} `json:"categories"`
	Products []struct {
		ID         string   `json:"id"`
		Name       string   `json:"name"`
		CategoryID string   `json:"category_id"`
		StoreIDs   []string `json:"store_ids"`
		Added      int      `json:"added"`
	} `json:"products"`
	Items []struct {
		ID             string   `json:"id"`
		ProductID      string   `json:"product_id"`
		Amount         *float64 `json:"amount"`
		Unit           string   `json:"unit"`
		Note           string   `json:"note"`
		CheckedAt      *string  `json:"checked_at"`
		CheckedBy      *int64   `json:"checked_by"`
		CheckedStoreID *string  `json:"checked_store_id"`
	} `json:"items"`
	PlanEntries []struct {
		State   string `json:"state"`
		AddedBy *int64 `json:"added_by"`
	} `json:"plan_entries"`
	Members []struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	} `json:"members"`
	Deleted []struct {
		Entity string `json:"entity"`
		ID     string `json:"id"`
	} `json:"deleted"`
}

// op is an operation as a phone sends it.
type op struct {
	ID       string         `json:"id"`
	Entity   string         `json:"entity"`
	EntityID string         `json:"entity_id"`
	At       int64          `json:"at"`
	Fields   map[string]any `json:"fields,omitempty"`
	Delete   bool           `json:"delete,omitempty"`
}

type opsAnswer struct {
	Seq     int64 `json:"seq"`
	Refused []struct {
		ID    string `json:"id"`
		Error string `json:"error"`
	} `json:"refused"`
}

func newUUID() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// set is an operation that sets fields of an entity, at a time by the phone's clock in milliseconds.
func set(entity, id string, at int64, fields map[string]any) op {
	return op{ID: newUUID(), Entity: entity, EntityID: id, At: at, Fields: fields}
}

func del(entity, id string, at int64) op {
	return op{ID: newUUID(), Entity: entity, EntityID: id, At: at, Delete: true}
}

// newHousehold is a household on the test instance with admin as its admin, created by the instance's admin.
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

// phone is a member's phone in a household: it sends operations and pulls changes.
type phone struct {
	t         *testing.T
	h         http.Handler
	household int64
	cookie    *http.Cookie
}

func (p phone) send(ops ...op) opsAnswer {
	p.t.Helper()
	body, _ := json.Marshal(map[string]any{"ops": ops})
	resp := requestJSON(p.t, p.h, "POST", fmt.Sprintf("/api/households/%d/ops", p.household), string(body), p.cookie)
	expect(p.t, resp, http.StatusOK, `"seq"`)
	return decode[opsAnswer](p.t, resp)
}

// pull gets what changed since the number given, or all of it for a number below zero.
func (p phone) pull(since int64) pulled {
	p.t.Helper()
	return decode[pulled](p.t, requestJSON(p.t, p.h, "GET", p.changesPath(since), "", p.cookie))
}

// changesPath asks for what changed since the number given, with the household's creation time as a phone has it from
// its last answer, or for all of it for a number below zero.
func (p phone) changesPath(since int64) string {
	p.t.Helper()
	path := fmt.Sprintf("/api/households/%d/changes", p.household)
	if since < 0 {
		return path
	}
	var created int64
	if err := testDB.QueryRow(context.Background(), "SELECT (extract(epoch FROM created_at) * 1000000)::bigint FROM households WHERE id = $1", p.household).Scan(&created); err != nil {
		p.t.Fatal(err)
	}
	return path + fmt.Sprintf("?since=%d&created=%d", since, created)
}

func refusals(a opsAnswer) []string {
	var keys []string
	for _, r := range a.Refused {
		keys = append(keys, r.Error)
	}
	return keys
}

func TestSync(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna, ben, dora := loginAs(t, a, "Anna", true), loginAs(t, a, "Ben", false), loginAs(t, a, "Dora", false)
	muster := newHousehold(t, h, anna, "Muster", "Ben")
	expect(t, requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/members", muster), `{"login":"Dora","role":"member"}`, ben), http.StatusNoContent, "")
	bens, doras := phone{t, h, muster, ben}, phone{t, h, muster, dora}

	// A phone without a copy gets all of it: a new household starts with categories in its creator's language.
	start := doras.pull(-1)
	if !start.Full || len(start.Categories) != 10 || start.Categories[0].Name != "Obst & Gemüse" {
		t.Fatalf("first pull: %+v", start)
	}
	fruit, drinks := start.Categories[0].ID, start.Categories[6].ID

	// Admins set up the stores; a member's store is refused.
	migros, coop := newUUID(), newUUID()
	if r := bens.send(set("stores", migros, 1000, map[string]any{"name": "Migros", "position": 1, "category_order": []string{}}),
		set("stores", coop, 1000, map[string]any{"name": "Coop", "position": 2, "category_order": []string{drinks, fruit}})); len(r.Refused) != 0 {
		t.Fatalf("stores refused: %+v", r)
	}
	if r := doras.send(set("stores", newUUID(), 1000, map[string]any{"name": "Ikea", "position": 3, "category_order": []string{}})); !slices.Equal(refusals(r), []string{"error.admins_only"}) {
		t.Errorf("a member's store: %+v", r)
	}

	// Dora puts a new product on the list. Ben's phone pulls it, and only what changed.
	gurke, item := newUUID(), newUUID()
	ops := []op{
		set("products", gurke, 2000, map[string]any{"name": "Gurke", "category_id": fruit, "store_ids": []string{}}),
		set("items", item, 2000, map[string]any{"product_id": gurke, "amount": 2, "unit": "pc", "note": "", "checked_at": nil, "checked_store_id": nil}),
	}
	sent := doras.send(ops...)
	changes := bens.pull(start.Seq)
	if changes.Full || changes.Seq != sent.Seq || len(changes.Stores) != 2 || len(changes.Products) != 1 || len(changes.Items) != 1 || len(changes.Categories) != 0 {
		t.Fatalf("changes since the first pull: %+v", changes)
	}
	if changes.Products[0].Added != 1 || *changes.Items[0].Amount != 2 {
		t.Errorf("the new item: %+v %+v", changes.Products[0], changes.Items[0])
	}
	// A copy of a household created anew, as after the database was seeded again, is replaced whole though its number
	// is one the household has reached: its IDs are of the old one.
	path := fmt.Sprintf("/api/households/%d/changes?since=%d", bens.household, start.Seq)
	for _, created := range []string{"", "&created=1"} {
		if anew := decode[pulled](t, requestJSON(t, h, "GET", path+created, "", bens.cookie)); !anew.Full {
			t.Errorf("changes for a copy from another household (%q): not all of them", created)
		}
	}
	// Sent again, as after a lost answer, the operations change nothing.
	if again := doras.send(ops...); again.Seq != sent.Seq {
		t.Errorf("operations sent twice moved the sequence from %d to %d", sent.Seq, again.Seq)
	}
	if nothing := bens.pull(sent.Seq); len(nothing.Items)+len(nothing.Products)+len(nothing.Deleted) != 0 {
		t.Errorf("changes after the last: %+v", nothing)
	}

	// Each field keeps its latest change by the phones' clocks, whichever arrives last.
	doras.send(set("items", item, 3000, map[string]any{"note": "Nostrami"}))
	bens.send(set("items", item, 2500, map[string]any{"amount": 5, "note": "older"}))
	it := bens.pull(-1).Items[0]
	if *it.Amount != 5 || it.Note != "Nostrami" {
		t.Errorf("after two phones changed the item: amount %v, note %q", *it.Amount, it.Note)
	}

	// Checking off records who did it, whatever the phone says.
	doras.send(set("items", item, 3100, map[string]any{"checked_at": "2026-12-01T10:00:00Z", "checked_store_id": migros, "checked_by": 999}))
	it = bens.pull(-1).Items[0]
	if it.CheckedAt == nil || it.CheckedBy == nil || *it.CheckedBy != userID(t, "Dora") || *it.CheckedStoreID != migros {
		t.Errorf("checked item: %+v", it)
	}

	// A deletion wins over an edit, even a later one from a phone that was offline.
	seq := bens.pull(-1).Seq
	doras.send(del("items", item, 4000))
	bens.send(set("items", item, 5000, map[string]any{"amount": 9}))
	after := bens.pull(seq)
	if len(after.Items) != 0 || len(after.Deleted) != 1 || after.Deleted[0].ID != item || after.Deleted[0].Entity != "items" {
		t.Errorf("after deleting the item: %+v", after)
	}

	// Two phones offline put the same product on the list: the list keeps one item, and the other phone's goes.
	first, second := newUUID(), newUUID()
	bens.send(set("items", first, 6000, map[string]any{"product_id": gurke, "amount": 1, "unit": "", "note": "", "checked_at": nil, "checked_store_id": nil}))
	seq = bens.pull(-1).Seq
	doras.send(set("items", second, 6100, map[string]any{"product_id": gurke, "amount": 3, "unit": "", "note": "bio", "checked_at": nil, "checked_store_id": nil}))
	merged := bens.pull(seq)
	if len(merged.Items) != 1 || merged.Items[0].ID != first || *merged.Items[0].Amount != 3 || merged.Items[0].Note != "bio" ||
		len(merged.Deleted) != 1 || merged.Deleted[0].ID != second {
		t.Errorf("one product added twice: %+v", merged)
	}

	// Both create the same new product, Dora's with an item: it goes to Ben's product.
	r1, r2, onR2 := newUUID(), newUUID(), newUUID()
	bens.send(set("products", r1, 7000, map[string]any{"name": "Rüebli", "category_id": fruit, "store_ids": []string{}}))
	seq = bens.pull(-1).Seq
	doras.send(set("products", r2, 7100, map[string]any{"name": "rüebli", "category_id": fruit, "store_ids": []string{}}),
		set("items", onR2, 7100, map[string]any{"product_id": r2, "amount": nil, "unit": "", "note": "", "checked_at": nil, "checked_store_id": nil}),
		set("products", r2, 7200, map[string]any{"store_ids": []string{coop}}))
	merged = bens.pull(seq)
	if len(merged.Products) != 1 || merged.Products[0].ID != r1 || merged.Products[0].Name != "rüebli" || !slices.Equal(merged.Products[0].StoreIDs, []string{coop}) ||
		len(merged.Items) != 1 || merged.Items[0].ProductID != r1 || len(merged.Deleted) != 1 || merged.Deleted[0].ID != r2 {
		t.Errorf("one product created twice: %+v", merged)
	}

	// A refused operation sends its entity back as it is: the category stays, as products are in it.
	seq = bens.pull(-1).Seq
	if r := bens.send(del("categories", fruit, 8000)); !slices.Equal(refusals(r), []string{"error.in_use"}) {
		t.Errorf("deleting a category in use: %+v", r)
	}
	if back := bens.pull(seq); len(back.Categories) != 1 || back.Categories[0].ID != fruit || len(back.Deleted) != 0 {
		t.Errorf("the refused deletion's category: %+v", back)
	}
	// So does a refused creation, which the phone then drops.
	bad := newUUID()
	if r := doras.send(set("products", bad, 8100, map[string]any{"name": "", "category_id": fruit, "store_ids": []string{}})); !slices.Equal(refusals(r), []string{"error.invalid"}) {
		t.Errorf("a product without a name: %+v", r)
	}
	if back := bens.pull(seq); len(back.Deleted) != 1 || back.Deleted[0].ID != bad {
		t.Errorf("the refused product: %+v", back)
	}
	// An unknown entity or field is refused.
	if r := doras.send(set("users", newUUID(), 8200, map[string]any{"name": "x"}), set("items", first, 8200, map[string]any{"household_id": 1})); !slices.Equal(refusals(r), []string{"error.invalid", "error.invalid"}) {
		t.Errorf("unknown entity and field: %+v", r)
	}

	// A change to what another phone deleted is refused, so its phone can say so; deleting it again is not.
	lost := newUUID()
	doras.send(set("products", lost, 8300, map[string]any{"name": "Kresse", "category_id": fruit, "store_ids": []string{}}))
	bens.send(del("products", lost, 8400))
	if r := doras.send(set("products", lost, 8500, map[string]any{"name": "Gartenkresse"}), del("products", lost, 8600)); !slices.Equal(refusals(r), []string{"error.gone"}) {
		t.Errorf("a change and a deletion of a deleted product: %+v", r)
	}

	// Deleting a store takes it off its products and the items checked off there.
	seq = bens.pull(-1).Seq
	bens.send(del("stores", coop, 9000))
	gone := bens.pull(seq)
	if len(gone.Products) != 1 || len(gone.Products[0].StoreIDs) != 0 || len(gone.Deleted) != 1 || gone.Deleted[0].ID != coop {
		t.Errorf("after deleting a store: %+v", gone)
	}

	// Nothing of another household can be referred to or seen.
	other := newHousehold(t, h, anna, "Beispiel", "Anna")
	annas := phone{t, h, other, anna}
	otherCategory := annas.pull(-1).Categories[0].ID
	if r := doras.send(set("products", newUUID(), 10000, map[string]any{"name": "Brot", "category_id": otherCategory, "store_ids": []string{}})); !slices.Equal(refusals(r), []string{"error.invalid"}) {
		t.Errorf("a product in another household's category: %+v", r)
	}
	if theirs := annas.pull(-1); len(theirs.Products) != 0 || len(theirs.Stores) != 0 {
		t.Errorf("the other household sees %+v", theirs)
	}
	expect(t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/changes?since=0", other), "", dora), http.StatusNotFound, "")
	var n int
	if err := a.db.QueryRow(context.Background(), "SELECT (SELECT count(*) FROM products) + (SELECT count(*) FROM list_items) + (SELECT count(*) FROM changes)").Scan(&n); err != nil || n != 0 {
		t.Errorf("%d rows seen without a household (%v)", n, err)
	}

	// An idea remembers who added it, whatever the phone says and whoever plans it later; phones get the members' names.
	idea := newUUID()
	doras.send(set("plan_entries", idea, 11000, map[string]any{"text": "Curry", "state": "idea", "added_by": 0}))
	bens.send(set("plan_entries", idea, 12000, map[string]any{"state": "planned"}))
	all := bens.pull(-1)
	var doraID int64
	for _, m := range all.Members {
		if m.Name == "Dora" {
			doraID = m.ID
		}
	}
	if e := all.PlanEntries; doraID == 0 || len(e) != 1 || e[0].State != "planned" || e[0].AddedBy == nil || *e[0].AddedBy != doraID {
		t.Errorf("an idea of Dora's (%d) that Ben planned: %+v, members %+v", doraID, e, all.Members)
	}

	// A store can do without prices and have an aisle of its own, which stays as the household's when the store goes.
	landi, garden := newUUID(), newUUID()
	if r := bens.send(set("stores", landi, 13000, map[string]any{"name": "Landi", "position": 3, "category_order": []string{}, "prices": false}),
		set("categories", garden, 13000, map[string]any{"name": "Garten", "position": 20, "store_id": landi})); len(r.Refused) != 0 {
		t.Fatalf("a store without prices and its aisle refused: %+v", r)
	}
	withStore := bens.pull(-1).Seq
	aisle := func(p pulled) *string {
		for _, c := range p.Categories {
			if c.ID == garden {
				return c.StoreID
			}
		}
		t.Fatalf("no aisle in %+v", p.Categories)
		return nil
	}
	withAisle := doras.pull(-1)
	if aisle(withAisle) == nil || *aisle(withAisle) != landi {
		t.Errorf("the aisle of the store: %+v", withAisle.Categories)
	}
	for _, s := range withAisle.Stores {
		if s.Prices != (s.ID != landi) {
			t.Errorf("prices of %s: %v", s.Name, s.Prices)
		}
	}
	// Another store's aisle and a category may have the aisle's name; the store's own aisles may not share one.
	otto, ottoGarden, fruitName := newUUID(), newUUID(), start.Categories[0].Name
	if r := bens.send(set("stores", otto, 13500, map[string]any{"name": "Otto", "position": 4, "category_order": []string{}}),
		set("categories", ottoGarden, 13500, map[string]any{"name": "garten", "position": 21, "store_id": otto}),
		set("categories", newUUID(), 13500, map[string]any{"name": fruitName, "position": 22, "store_id": otto})); len(r.Refused) != 0 {
		t.Fatalf("aisles of names others have refused: %+v", r)
	}
	twice := newUUID()
	bens.send(set("categories", twice, 13600, map[string]any{"name": "GARTEN", "position": 23, "store_id": otto}))
	for _, c := range bens.pull(-1).Categories {
		if c.ID == twice {
			t.Errorf("a second aisle of one name in a store: %+v", c)
		}
	}
	bens.send(del("stores", landi, 14000))
	if after := doras.pull(withStore); aisle(after) != nil {
		t.Errorf("the aisle of a store that is gone: %+v", after.Categories)
	}
	// When a store goes, its aisle of a category's name goes into that category, with its products.
	ottoFruit := ""
	for _, c := range bens.pull(-1).Categories {
		if c.StoreID != nil && *c.StoreID == otto && c.Name == fruitName {
			ottoFruit = c.ID
		}
	}
	apfel := newUUID()
	bens.send(set("products", apfel, 14500, map[string]any{"name": "Apfel", "category_id": ottoFruit, "store_ids": []string{}}))
	if r := bens.send(del("stores", otto, 15000)); len(r.Refused) != 0 {
		t.Fatalf("a store with an aisle of a category's name not deleted: %+v", r)
	}
	afterOtto := bens.pull(-1)
	for _, c := range afterOtto.Categories {
		if c.ID == ottoFruit {
			t.Errorf("the aisle stayed: %+v", c)
		}
	}
	for _, p := range afterOtto.Products {
		if p.ID == apfel && p.CategoryID != fruit {
			t.Errorf("Apfel is in %s, not in %s", p.CategoryID, fruit)
		}
	}
}

// A phone that listens is told when another phone changed the household.
func TestEvents(t *testing.T) {
	a := newTestApp(t)
	srv := httptest.NewServer(a.routes())
	defer srv.Close()
	// Cancelled first, so the stream ends before the server waits for it.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go a.listen(ctx)
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, srv.Config.Handler, anna, "Muster", "Anna")

	req, _ := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("%s/api/households/%d/events", srv.URL, muster), nil)
	req.AddCookie(anna)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}
	events := make(chan string)
	go func() {
		s := bufio.NewScanner(resp.Body)
		for s.Scan() {
			if data, ok := strings.CutPrefix(s.Text(), "data: "); ok {
				events <- data
			}
		}
	}()
	next := func() string {
		t.Helper()
		select {
		case e := <-events:
			return e
		case <-time.After(5 * time.Second):
			t.Fatal("no event")
			return ""
		}
	}
	// The stream starts with the current sequence, so a phone that was away catches up.
	all := phone{t, srv.Config.Handler, muster, anna}.pull(-1)
	if first := next(); first != fmt.Sprint(all.Seq) {
		t.Errorf("first event %q, the sequence is %d", first, all.Seq)
	}
	// The listener may not be listening yet: send until it hears.
	cat := all.Categories[0].ID
	for i := range 50 {
		phone{t, srv.Config.Handler, muster, anna}.send(set("products", newUUID(), int64(i), map[string]any{"name": fmt.Sprint("P", i), "category_id": cat, "store_ids": []string{}}))
		select {
		case e := <-events:
			if e == "0" {
				t.Errorf("event %q after a change", e)
			}
			// What /api/me says of the household changed: its phones are told to ask.
			expect(t, requestJSON(t, srv.Config.Handler, "PUT", fmt.Sprintf("/api/households/%d/prices", muster), `{"prices":false}`, anna), http.StatusNoContent, "")
			for next() != "me" {
			}
			return
		case <-time.After(100 * time.Millisecond):
		}
	}
	t.Fatal("no event after a change")
}

// Items still checked off are cleared at 04:00 in the household's time zone, in case nobody tapped "Done shopping".
// Phones learn of it like of any other deletion.
func TestMorningCleanup(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	annas := phone{t, h, muster, anna}
	cat := annas.pull(-1).Categories[0].ID
	zurich, _ := time.LoadLocation("Europe/Zurich")
	var ids []string
	for i, checked := range []time.Time{
		time.Date(2026, 12, 1, 22, 0, 0, 0, zurich), // yesterday evening: cleared
		time.Date(2026, 12, 2, 3, 59, 0, 0, zurich), // a minute before four: cleared
		time.Date(2026, 12, 2, 4, 0, 0, 0, zurich),  // at four: stays until tomorrow
		{}, // not checked: stays
	} {
		product, item := newUUID(), newUUID()
		var at any
		if !checked.IsZero() {
			at = checked.Format(time.RFC3339)
		}
		annas.send(set("products", product, 1, map[string]any{"name": fmt.Sprint("P", i), "category_id": cat, "store_ids": []string{}}),
			set("items", item, 1, map[string]any{"product_id": product, "amount": nil, "unit": "", "note": "", "checked_at": at, "checked_store_id": nil}))
		ids = append(ids, item)
	}
	seq := annas.pull(-1).Seq
	for _, now := range []time.Time{time.Date(2026, 12, 2, 3, 0, 0, 0, zurich), time.Date(2026, 12, 2, 9, 0, 0, 0, zurich)} {
		if err := a.cleanup(context.Background(), now); err != nil {
			t.Fatal(err)
		}
	}
	var left []string
	for _, i := range annas.pull(-1).Items {
		left = append(left, i.ID)
	}
	if !slices.Equal(left, ids[2:]) {
		t.Errorf("left after the cleanup: %v, want %v", left, ids[2:])
	}
	if d := annas.pull(seq).Deleted; len(d) != 2 {
		t.Errorf("deletions the phones learn of: %+v", d)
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
	d := phone{t, h, householdID(t, "Smith"), cookieNamed(resp, sessionCookie)}.pull(-1)
	oatAtCoop := false
	for _, p := range d.Products {
		oatAtCoop = oatAtCoop || p.Name == "Oat drink" && len(p.StoreIDs) == 1
	}
	if len(d.Stores) != 4 || len(d.Items) < 10 || !oatAtCoop {
		t.Errorf("seeded %d stores, %d items, products %+v", len(d.Stores), len(d.Items), d.Products)
	}
}
