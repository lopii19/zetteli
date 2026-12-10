package main

import (
	"context"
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

// planned is what /changes answers about recipes and the plan.
type planned struct {
	Seq     int64 `json:"seq"`
	Sources []struct {
		ID  string `json:"id"`
		URL string `json:"url"`
	} `json:"sources"`
	Recipes []struct {
		ID          string   `json:"id"`
		SourceID    *string  `json:"source_id"`
		URL         string   `json:"url"`
		Book        *string  `json:"book"`
		Name        string   `json:"name"`
		Yield       *string  `json:"yield"`
		Portions    *float64 `json:"portions"`
		Minutes     *int     `json:"minutes"`
		Ingredients []string `json:"ingredients"`
		Steps       []string `json:"steps"`
		Note        string   `json:"note"`
		FolderID    *string  `json:"folder_id"`
		Image       *string  `json:"image"`
		Nutrition   *struct {
			Kcal    *float64 `json:"kcal"`
			Carbs   *float64 `json:"carbs"`
			Protein *float64 `json:"protein"`
			Fat     *float64 `json:"fat"`
		} `json:"nutrition"`
	} `json:"recipes"`
	Folders []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"folders"`
	PlanEntries []struct {
		ID       string  `json:"id"`
		RecipeID *string `json:"recipe_id"`
		Text     *string `json:"text"`
		State    string  `json:"state"`
		Added    int     `json:"added"`
	} `json:"plan_entries"`
	Cooked []struct {
		RecipeID *string `json:"recipe_id"`
		Name     string  `json:"name"`
		Date     string  `json:"date"`
	} `json:"cooked"`
	IngredientMappings []struct {
		Name      string  `json:"name"`
		ProductID *string `json:"product_id"`
	} `json:"ingredient_mappings"`
	Items []struct {
		ID   string          `json:"id"`
		Plan json.RawMessage `json:"plan"`
	} `json:"items"`
	Deleted []struct{ Entity, ID string } `json:"deleted"`
}

func (p phone) plan(since int64) planned {
	p.t.Helper()
	return decode[planned](p.t, requestJSON(p.t, p.h, "GET", p.changesPath(since), "", p.cookie))
}

// recipeSite serves a recipe-book: books.json, a JSON listing of each book's recipes as nginx writes it, and a page
// with schema.org Recipe JSON-LD for each recipe.
func recipeSite(t *testing.T) *httptest.Server {
	pages := map[string]string{
		// As recipe-book writes it: relative to the site, through <base>.
		"/r/anna/Flammkuchen": `<html><head><base href="../../"><script type="application/ld+json">
			{"@context": "https://schema.org", "@type": "Recipe", "name": "Flammkuchen", "recipeYield": "4 Flammkuchen",
			 "recipeIngredient": ["400g Crème fraîche", "4 Zwiebeln rot", "1 Prise Salz"], "image": "recipes/anna/Flammkuchen.jpg",
			 "recipeInstructions": "Teig ausrollen.\n\n Belegen &amp; backen.", "nutrition": {"@type": "NutritionInformation", "calories": "790 kcal"}}</script></head></html>`,
		"/recipes/anna/Flammkuchen.jpg": "\xff\xd8\xff\xe0 a photo",
		"/r/anna/Pizza":                 `<html><head><script type="application/ld+json">{"@type": "Recipe", "name": "Pizza", "recipeYield": "2 Bleche", "recipeIngredient": ["500g Mehl"]}</script></head></html>`,
		// Another site, with the recipe in a graph and the time and nutrition schema.org knows.
		"/elsewhere/curry": `<html><head><script type="application/ld+json">{"@context": "https://schema.org", "@graph": [
			{"@type": ["Recipe"], "name": "Grünes Curry", "recipeYield": ["4", "4 Portionen"], "totalTime": "PT1H5M",
			 "recipeIngredient": ["2 EL Currypaste", "400 ml Kokosmilch"], "image": {"@id": "#photo"},
			 "recipeInstructions": [{"@type": "HowToSection", "itemListElement": [{"@type": "HowToStep", "text": "Paste anbraten."}]},
			   {"@type": "HowToStep", "text": "Kokosmilch dazu."}, "Servieren."],
			 "nutrition": {"calories": "520 kcal", "carbohydrateContent": "30 g", "proteinContent": "18 g", "fatContent": "36 g"}},
			{"@type": "WebPage", "name": "Curry"},
			{"@type": "ImageObject", "@id": "#photo", "url": "https://img.example/curry.jpg"}]}
			</script></head></html>`,
		"/elsewhere/no-recipe": `<html><head><title>A blog</title></head></html>`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/books.json":
			fmt.Fprint(w, `{"anna": {"title": "Annas Rezepte", "lang": "de"}, "empty": {"title": "Leer", "lang": "en"}}`)
		case "/recipes/anna/":
			fmt.Fprint(w, `[{"name": "Flammkuchen.md", "type": "file"}, {"name": "Pizza.md", "type": "file"}, {"name": "Flammkuchen.jpg", "type": "file"}, {"name": "_template.md", "type": "file"}]`)
		case "/recipes/empty/":
			fmt.Fprint(w, `[]`)
		default:
			page, ok := pages[r.URL.Path]
			if !ok {
				http.NotFound(w, r)
				return
			}
			fmt.Fprint(w, page)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestRecipes(t *testing.T) {
	a := newTestApp(t)
	a.fetchPrivate = true // The test's recipe site is on this machine.
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	annas := phone{t, h, muster, anna}
	site := recipeSite(t)
	post := func(path, body string, status int, text string) response {
		t.Helper()
		resp := requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d%s", muster, path), body, anna)
		expect(t, resp, status, text)
		return resp
	}

	// A recipe-book's address pasted into the plan: its books, so the plan offers them; another page is no recipe-book.
	books := func(u string, status int, text string) {
		t.Helper()
		expect(t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/sources/books?url=%s", muster, url.QueryEscape(u)), "", anna), status, text)
	}
	books(site.URL, http.StatusOK, `{"books":["Annas Rezepte","Leer"]}`)
	books(site.URL+"/elsewhere/no-recipe", http.StatusUnprocessableEntity, "error.not_recipe_book")

	// A recipe-book as a source: all its books' recipes, the image's address made whole.
	post("/sources", fmt.Sprintf(`{"url": %q}`, site.URL+"/"), http.StatusCreated, `"id"`)
	d := annas.plan(-1)
	if len(d.Sources) != 1 || len(d.Recipes) != 2 {
		t.Fatalf("after adding the source: %+v", d)
	}
	var flammkuchen string
	for _, r := range d.Recipes {
		if r.Name != "Flammkuchen" {
			continue
		}
		flammkuchen = r.ID
		if r.URL != site.URL+"/r/anna/Flammkuchen" || *r.Book != "Annas Rezepte" || *r.Portions != 4 || *r.Yield != "4 Flammkuchen" ||
			*r.Image != site.URL+"/recipes/anna/Flammkuchen.jpg" || *r.Nutrition.Kcal != 790 || r.Nutrition.Fat != nil ||
			!slices.Equal(r.Ingredients, []string{"400g Crème fraîche", "4 Zwiebeln rot", "1 Prise Salz"}) || r.Minutes != nil ||
			!slices.Equal(r.Steps, []string{"Teig ausrollen.", "Belegen & backen."}) {
			t.Errorf("Flammkuchen: %+v", r)
		}
	}
	post("/sources", fmt.Sprintf(`{"url": %q}`, site.URL+"/elsewhere/curry"), http.StatusUnprocessableEntity, `"error.not_recipe_book"`)

	// One recipe by its address, from any site with JSON-LD; the same address again is the same recipe.
	type added struct {
		ID      string
		Created bool
	}
	first := decode[added](t, post("/recipes", fmt.Sprintf(`{"url": %q}`, site.URL+"/elsewhere/curry"), http.StatusCreated, `"id"`))
	curry := first.ID
	if again := decode[added](t, post("/recipes", fmt.Sprintf(`{"url": %q}`, site.URL+"/elsewhere/curry"), http.StatusCreated, `"id"`)); again.ID != curry || !first.Created || again.Created {
		t.Errorf("the same recipe imported twice: %+v and %+v", first, again)
	}
	// So is the address with a place on the page, or with where the visit came from.
	for _, suffix := range []string{"#zutaten", "?utm_source=newsletter&utm_medium=mail"} {
		if again := decode[added](t, post("/recipes", fmt.Sprintf(`{"url": %q}`, site.URL+"/elsewhere/curry"+suffix), http.StatusCreated, `"id"`)); again.ID != curry || again.Created {
			t.Errorf("the recipe at its address with %s: %+v", suffix, again)
		}
	}
	for _, r := range annas.plan(-1).Recipes {
		if r.ID == curry && (r.Name != "Grünes Curry" || *r.Minutes != 65 || *r.Portions != 4 || *r.Image != "https://img.example/curry.jpg" ||
			*r.Nutrition.Carbs != 30 || *r.Nutrition.Protein != 18 || *r.Nutrition.Fat != 36 || r.SourceID != nil ||
			!slices.Equal(r.Steps, []string{"Paste anbraten.", "Kokosmilch dazu.", "Servieren."})) {
			t.Errorf("curry: %+v", r)
		}
	}
	post("/recipes", fmt.Sprintf(`{"url": %q}`, site.URL+"/elsewhere/no-recipe"), http.StatusUnprocessableEntity, `"error.no_recipe"`)
	post("/recipes", fmt.Sprintf(`{"url": %q}`, site.URL+"/missing"), http.StatusUnprocessableEntity, `"error.fetch"`)
	post("/recipes", `{"url": "file:///etc/passwd"}`, http.StatusUnprocessableEntity, `"error.invalid"`)

	// A site's recipe takes the household's note and still follows its site.
	annas.send(set("recipes", flammkuchen, 1, map[string]any{"note": "Dünner Teig"}))
	for _, r := range annas.plan(-1).Recipes {
		if r.ID == flammkuchen && (r.Name != "Flammkuchen" || len(r.Ingredients) != 3 || r.Note != "Dünner Teig") {
			t.Errorf("a phone writing a site's recipe: %+v", r)
		}
	}

	// Any recipe goes into one of the household's folders.
	folder := newUUID()
	if r := annas.send(
		set("folders", folder, 1, map[string]any{"name": "Wochenende"}),
		set("recipes", flammkuchen, 2, map[string]any{"folder_id": folder}),
		set("recipes", curry, 2, map[string]any{"folder_id": folder}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}

	// A recipe's photo comes through Zetteli, as long as it is one.
	image := func(id string) response {
		t.Helper()
		return requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/recipes/%s/image", muster, id), "", anna)
	}
	if resp := image(flammkuchen); resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != "image/jpeg" || resp.body != "\xff\xd8\xff\xe0 a photo" {
		t.Errorf("photo: %d %s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipes SET image = $1 WHERE id = $2", site.URL+"/r/anna/Pizza", curry); err != nil {
		t.Fatal(err)
	}
	expect(t, image(curry), http.StatusBadGateway, "error.fetch")
	expect(t, image(newUUID()), http.StatusNotFound, "error.not_found")

	// The plan: an entry for the recipe, its ingredients on the list with the entry they are for, and a mapping
	// remembered for the next time. Water is never bought.
	cat := annas.pull(-1).Categories[0].ID
	entry, creme, item := newUUID(), newUUID(), newUUID()
	if r := annas.send(
		set("plan_entries", entry, 1, map[string]any{"recipe_id": flammkuchen, "state": "planned", "portions": 4, "added": 1}),
		set("products", creme, 1, map[string]any{"name": "Crème fraîche", "category_id": cat, "store_ids": []string{}, "staple": false}),
		set("ingredient_mappings", newUUID(), 1, map[string]any{"name": "crème fraîche", "product_id": creme}),
		set("ingredient_mappings", newUUID(), 1, map[string]any{"name": "wasser", "product_id": nil}),
		set("items", item, 1, map[string]any{"product_id": creme, "amount": 400, "unit": "g", "note": "", "checked_at": nil, "checked_store_id": nil,
			"plan": []map[string]any{{"entry_id": entry, "amount": 400, "unit": "g"}}}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	d = annas.plan(-1)
	if len(d.PlanEntries) != 1 || d.PlanEntries[0].State != "planned" || len(d.IngredientMappings) != 2 || !strings.Contains(string(d.Items[0].Plan), entry) {
		t.Errorf("the plan: %+v", d)
	}

	// The morning cleanup buys the last item of the entry: the entry is ready.
	annas.send(set("items", item, 2, map[string]any{"checked_at": "2026-11-30T09:00:00Z"}))
	if err := a.cleanup(context.Background(), mustTime(t, "2026-12-01T06:00:00Z")); err != nil {
		t.Fatal(err)
	}
	if e := annas.plan(-1).PlanEntries; e[0].State != "ready" {
		t.Errorf("after the morning cleanup: %+v", e)
	}

	// Cooked: in the history, out of the plan.
	annas.send(set("cooked", newUUID(), 3, map[string]any{"recipe_id": flammkuchen, "name": "Flammkuchen", "date": "2026-12-04"}), del("plan_entries", entry, 3))
	d = annas.plan(-1)
	if len(d.PlanEntries) != 0 || len(d.Cooked) != 1 || *d.Cooked[0].RecipeID != flammkuchen || d.Cooked[0].Date != "2026-12-04" {
		t.Errorf("after cooking: %+v %+v", d.PlanEntries, d.Cooked)
	}

	// A product's mappings go with it.
	seq := annas.plan(-1).Seq
	annas.send(del("products", creme, 4))
	if gone := annas.plan(seq).Deleted; len(gone) != 2 {
		t.Errorf("after deleting the product: %+v", gone)
	}

	// The daily refresh reads each recipe again.
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipes SET name = 'stale', fetched_at = now() - interval '2 days'"); err != nil {
		t.Fatal(err)
	}
	if err := a.refreshRecipes(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, r := range annas.plan(-1).Recipes {
		if r.Name == "stale" {
			t.Errorf("not refreshed: %+v", r)
		}
		if r.ID == flammkuchen && (r.Note != "Dünner Teig" || r.FolderID == nil || *r.FolderID != folder) {
			t.Errorf("the refresh took the note or the folder: %+v", r)
		}
	}

	// The household's own recipe, written on a phone; the daily refresh has nothing to fetch for it.
	gulasch, planned := newUUID(), newUUID()
	if r := annas.send(
		set("recipes", gulasch, 5, map[string]any{"name": "Gulasch", "portions": 4, "ingredients": []string{"1kg Rindsragout", "4 Zwiebeln"}}),
		set("recipes", gulasch, 6, map[string]any{"ingredients": []string{"1kg Rindsragout", "4 Zwiebeln", "500ml Rotwein"}, "note": "Am Vortag"}),
		set("plan_entries", planned, 6, map[string]any{"recipe_id": gulasch, "state": "idea"}),
	); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipes SET fetched_at = now() - interval '2 days'"); err != nil {
		t.Fatal(err)
	}
	if err := a.refreshRecipes(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, r := range annas.plan(-1).Recipes {
		if r.ID == gulasch && (r.Name != "Gulasch" || len(r.Ingredients) != 3 || r.Note != "Am Vortag" || r.URL != "") {
			t.Errorf("own recipe: %+v", r)
		}
	}

	// Deleting it keeps its plan entry as a note with its name.
	annas.send(del("recipes", gulasch, 7))
	d = annas.plan(-1)
	if len(d.PlanEntries) != 1 || d.PlanEntries[0].RecipeID != nil || *d.PlanEntries[0].Text != "Gulasch" {
		t.Errorf("after deleting the own recipe: %+v", d.PlanEntries)
	}

	// A site's recipe that a phone edited keeps its address, but neither the refresh nor its recipe-book overwrites it
	// or adds it a second time. Only its photo follows the page, whose address of it may change.
	annas.send(set("recipes", curry, 9, map[string]any{"name": "Unser Curry"}), set("recipes", flammkuchen, 9, map[string]any{"ingredients": []string{"Teig"}}))
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipes SET fetched_at = now() - interval '2 days'"); err != nil {
		t.Fatal(err)
	}
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipe_sources SET fetched_at = NULL"); err != nil {
		t.Fatal(err)
	}
	if err := a.refreshRecipes(context.Background()); err != nil {
		t.Fatal(err)
	}
	flammkuchens := 0
	for _, r := range annas.plan(-1).Recipes {
		if r.ID == curry && (r.Name != "Unser Curry" || r.URL != site.URL+"/elsewhere/curry" || r.FolderID == nil || r.Image == nil || *r.Image == site.URL+"/r/anna/Pizza") {
			t.Errorf("edited curry: %+v", r)
		}
		if strings.HasSuffix(r.URL, "/r/anna/Flammkuchen") {
			flammkuchens++
			if r.ID != flammkuchen || !slices.Equal(r.Ingredients, []string{"Teig"}) {
				t.Errorf("edited flammkuchen: %+v", r)
			}
		}
	}
	if flammkuchens != 1 {
		t.Errorf("%d flammkuchen", flammkuchens)
	}

	// The household asks for the site's words again: the edited recipe has them, and follows its site as before.
	post("/recipes", fmt.Sprintf(`{"url": %q, "reset": true}`, site.URL+"/elsewhere/curry"), http.StatusCreated, `"id"`)
	if _, err := testDB.Exec(allHouseholds(context.Background()), "UPDATE recipes SET minutes = 1, fetched_at = now() - interval '2 days' WHERE id = $1", curry); err != nil {
		t.Fatal(err)
	}
	if err := a.refreshRecipes(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, r := range annas.plan(-1).Recipes {
		if r.ID == curry && (r.Name != "Grünes Curry" || *r.Minutes != 65 || r.FolderID == nil) {
			t.Errorf("the curry reset to its site: %+v", r)
		}
	}

	// A folder deleted leaves its recipes without one; a recipe added by its link can be deleted.
	if r := annas.send(del("folders", folder, 10), del("recipes", curry, 10)); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	d = annas.plan(-1)
	for _, r := range d.Recipes {
		if r.ID == curry || r.FolderID != nil {
			t.Errorf("after deleting the folder and the curry: %+v", r)
		}
	}
	if len(d.Folders) != 0 {
		t.Errorf("folders: %+v", d.Folders)
	}
}

// A recipe is fetched from wherever a member says, so the server refuses addresses inside its own network: link-local
// addresses such as cloud metadata always, loopback and private ones unless ZETTELI_FETCH_PRIVATE allows them.
func TestRecipeFetchStaysOutside(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	site := recipeSite(t)
	for _, u := range []string{site.URL + "/r/anna/Pizza", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://localhost:5432/",
		"http://100.64.0.1/", "http://[64:ff9b::a00:1]/", "http://[::ffff:127.0.0.1]/"} {
		resp := requestJSON(t, h, "POST", fmt.Sprintf("/api/households/%d/recipes", muster), fmt.Sprintf(`{"url": %q}`, u), anna)
		expect(t, resp, http.StatusUnprocessableEntity, `"error.fetch_forbidden"`)
	}
}

func mustTime(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// A source follows its site: a refresh drops the recipes the site no longer lists, and deleting the source takes its
// recipes along. Plans keep the names as notes.
func TestSourceFollowsItsSite(t *testing.T) {
	a := newTestApp(t)
	a.fetchPrivate = true
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	annas := phone{t, h, muster, anna}
	withPizza, down := true, false
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/books.json":
			fmt.Fprint(w, `{"anna": {"title": "Annas Rezepte"}}`)
		case "/recipes/anna/":
			if withPizza {
				fmt.Fprint(w, `[{"name": "Flammkuchen.md", "type": "file"}, {"name": "Pizza.md", "type": "file"}]`)
			} else {
				fmt.Fprint(w, `[{"name": "Flammkuchen.md", "type": "file"}]`)
			}
		default:
			name := strings.TrimPrefix(r.URL.Path, "/r/anna/")
			fmt.Fprintf(w, `<script type="application/ld+json">{"@type": "Recipe", "name": %q}</script>`, name)
		}
	}))
	t.Cleanup(site.Close)
	path := func(p string) string { return fmt.Sprintf("/api/households/%d%s", muster, p) }

	source := decode[struct{ ID string }](t, requestJSON(t, h, "POST", path("/sources"), fmt.Sprintf(`{"url": %q}`, site.URL), anna)).ID
	ids := map[string]string{}
	for _, r := range annas.plan(-1).Recipes {
		ids[r.Name] = r.ID
	}
	if len(ids) != 2 {
		t.Fatalf("recipes: %v", ids)
	}
	entry := newUUID()
	annas.send(set("plan_entries", entry, 1, map[string]any{"recipe_id": ids["Pizza"], "state": "idea"}))

	// Adding the source again while its site is down leaves it and its recipes.
	down = true
	if resp := requestJSON(t, h, "POST", path("/sources"), fmt.Sprintf(`{"url": %q}`, site.URL), anna); resp.StatusCode == http.StatusCreated {
		t.Errorf("added a source whose site is down")
	}
	down = false
	if d := annas.plan(-1); len(d.Sources) != 1 || len(d.Recipes) != 2 {
		t.Errorf("after adding again while down: %+v %+v", d.Sources, d.Recipes)
	}

	// The site drops Pizza; refreshing now drops it here too, and its plan entry keeps the name.
	withPizza = false
	expect(t, requestJSON(t, h, "POST", path("/sources/"+source+"/refresh"), "", anna), http.StatusCreated, source)
	d := annas.plan(-1)
	if len(d.Recipes) != 1 || d.Recipes[0].Name != "Flammkuchen" || d.PlanEntries[0].RecipeID != nil || *d.PlanEntries[0].Text != "Pizza" {
		t.Errorf("after the refresh: %+v %+v", d.Recipes, d.PlanEntries)
	}

	// Only admins refresh; deleting the source takes its recipes along, but those the household edited stay as its own.
	annas.send(set("recipes", ids["Flammkuchen"], 2, map[string]any{"name": "Unser Flammkuchen"}))
	ben := loginAs(t, a, "Ben", false)
	requestJSON(t, h, "POST", path("/members"), `{"name": "Ben", "role": "member"}`, anna)
	if resp := requestJSON(t, h, "POST", path("/sources/"+source+"/refresh"), "", ben); resp.StatusCode == http.StatusCreated {
		t.Errorf("a member refreshed a source")
	}
	if resp := requestJSON(t, h, "DELETE", path("/sources/"+source), "", anna); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete: %d %s", resp.StatusCode, resp.body)
	}
	if d := annas.plan(-1); len(d.Recipes) != 1 || d.Recipes[0].Name != "Unser Flammkuchen" || d.Recipes[0].SourceID != nil ||
		len(d.Sources) != 0 || len(d.PlanEntries) != 1 {
		t.Errorf("after deleting the source: %+v", d)
	}

	// A member removes a recipe of a site: reading the site again does not bring it back.
	withPizza = true
	source = decode[struct{ ID string }](t, requestJSON(t, h, "POST", path("/sources"), fmt.Sprintf(`{"url": %q}`, site.URL), anna)).ID
	pizza := func() string {
		for _, r := range annas.plan(-1).Recipes {
			if r.Name == "Pizza" {
				return r.ID
			}
		}
		return ""
	}
	if r := annas.send(del("recipes", pizza(), 3)); len(r.Refused) != 0 {
		t.Fatalf("refused: %+v", r)
	}
	expect(t, requestJSON(t, h, "POST", path("/sources/"+source+"/refresh"), "", anna), http.StatusCreated, source)
	if pizza() != "" {
		t.Errorf("the removed recipe is back after its site was read again")
	}
}

// TestParseRecipeMicrodata reads a recipe that only microdata marks up, as Swissmilk's pages do.
func TestParseRecipeMicrodata(t *testing.T) {
	page := `<html><body><div itemscope itemtype="http://schema.org/Recipe">
		<span itemprop="name">Kartoffelgratin</span>
		<meta itemprop="image" content="/uploads/gratin.jpg"><meta itemprop="image" content="https://img.example/other.jpg">
		<div itemprop="recipeYield">4 Portionen</div>
		<table><tr itemprop="recipeIngredient"><td><span>800</span><span>
			g</span></td><th>mehligkochende Kartoffeln</th></tr>
		<tr itemprop="recipeIngredient"><td>3 dl</td><th>Milch &amp; Rahm</th></tr></table>
		<meta content="PT70M" itemprop="totalTime">
		<ol><li itemprop="recipeInstructions" itemscope itemtype="http://schema.org/HowToStep"><span itemprop="text">Kartoffeln schneiden.</span></li>
		<li itemprop="recipeInstructions" itemscope itemtype="http://schema.org/HowToStep"><span itemprop="text">Backen.</span></li></ol>
		<div itemprop="nutrition" itemscope itemtype="http://www.schema.org/NutritionInformation">Energie:
			<span itemprop="calories">431</span> kcal</div>
		<div itemprop="video" itemscope itemtype="http://schema.org/VideoObject"><meta itemprop="name" content="Video"></div>
	</div></body></html>`
	base, _ := url.Parse("https://www.swissmilk.ch/de/rezepte/gratin/")
	r, err := parseRecipe([]byte(page), base)
	if err != nil || r.Name != "Kartoffelgratin" || r.Yield != "4 Portionen" || *r.Portions != 4 || *r.Minutes != 70 ||
		r.Nutrition["kcal"] != 431 || r.Image != "https://www.swissmilk.ch/uploads/gratin.jpg" ||
		!slices.Equal(r.Ingredients, []string{"800 g mehligkochende Kartoffeln", "3 dl Milch & Rahm"}) ||
		!slices.Equal(r.Steps, []string{"Kartoffeln schneiden.", "Backen."}) {
		t.Errorf("%v %+v", err, r)
	}
	for in, want := range map[string]int{"1 hour": 60, "1 hr 15 mins": 75, "45 Minuten": 45, "1 Std. 30 Min.": 90, "PT1H5M": 65} {
		if got := minutes(in); got == nil || *got != want {
			t.Errorf("minutes(%q) = %v, want %d", in, got, want)
		}
	}
}

// TestParseRecipeAsSitesWriteIt reads what sites put into their JSON-LD beside the plain case: a total time of
// nothing, HTML in the steps, a step with only a name, a yield that counts something else first, and a page that is
// not UTF-8.
func TestParseRecipeAsSitesWriteIt(t *testing.T) {
	page := strings.ReplaceAll(`<html><head><meta charset="iso-8859-1"><script type="application/ld+json">{"@type": "Recipe", "name": "Käsekuchen",
		"recipeYield": "Makes 1 9-inch pie (8 servings)", "totalTime": "PT0M", "prepTime": "PT10M", "cookTime": "PT30M",
		"recipeIngredient": ["200 g Käse"],
		"recipeInstructions": [{"@type": "HowToStep", "text": "<p>Boil the pasta &amp; drain.</p><p>Stir in <b>cheese</b>,<br/>and serve.</p>"},
			{"@type": "HowToStep", "name": "Rest for ten minutes."}]}</script></head></html>`, "ä", "\xe4")
	base, _ := url.Parse("https://kitchen.example/pie")
	r, err := parseRecipe([]byte(page), base)
	if err != nil || r.Name != "Käsekuchen" || *r.Portions != 8 || *r.Minutes != 40 || !slices.Equal(r.Ingredients, []string{"200 g Käse"}) ||
		!slices.Equal(r.Steps, []string{"Boil the pasta & drain.", "Stir in cheese, and serve.", "Rest for ten minutes."}) {
		t.Errorf("%v %+v", err, r)
	}
	if r, _ := parseRecipe([]byte(`<script type="application/ld+json">{"@type": "Recipe", "name": "Tee", "totalTime": "PT0M"}</script>`), base); r.Minutes != nil {
		t.Errorf("no time at all: %d", *r.Minutes)
	}
}

func TestParseRecipeTikTok(t *testing.T) {
	page := func(caption string) []byte {
		data, _ := json.Marshal(map[string]any{"__DEFAULT_SCOPE__": map[string]any{"webapp.video-detail": map[string]any{"itemInfo": map[string]any{
			"itemStruct": map[string]any{"desc": caption, "author": map[string]any{"uniqueId": "koch"}, "video": map[string]any{"cover": "https://img.example/cover.jpg"}}}}}})
		return []byte(`<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">` + string(data) + `</script></html>`)
	}
	base, _ := url.Parse("https://www.tiktok.com/@koch/video/1")

	// Bullets, the yield in brackets, and nutrition and hashtags that are no ingredients.
	r, err := parseRecipe(page("Maximal unkompliziert, VERSUCH DAS! 😊 (Rezept + Nährwerte) 👇🏽 Zutaten: (2 Portionen)  -400g Süßkartoffeln -1/2 Avocado -Salz, Dill (getrocknet) Nährwerte: (alles)  804 kcal 40g Protein #feierabend #fyp "), base)
	if err != nil || r.Name != "Maximal unkompliziert, VERSUCH DAS!" || r.Yield != "2 Portionen" || *r.Portions != 2 || r.Image != "https://img.example/cover.jpg" ||
		!slices.Equal(r.Ingredients, []string{"400g Süßkartoffeln", "1/2 Avocado", "Salz, Dill (getrocknet)"}) || len(r.Steps) != 0 {
		t.Errorf("%v %+v", err, r)
	}

	// Headings in capitals, ingredients cut before their amounts, steps a sentence each.
	r, _ = parseRecipe(page("Mac and cheese with 2 blocks of cheddar! #partner. I used squash. INGREDIENTS 1 pound elbow macaroni 3–4 cups cubed squash 2 (8-ounce) blocks cheddar 1 ½ cups whole milk, warmed INSTRUCTIONS Bring a pot of water to a boil. Air fry at 380°F for 15 minutes. Serve warm."), base)
	if r.Name != "Mac and cheese with 2 blocks of cheddar!" ||
		!slices.Equal(r.Ingredients, []string{"1 pound elbow macaroni", "3–4 cups cubed squash", "2 (8-ounce) blocks cheddar", "1 ½ cups whole milk, warmed"}) ||
		!slices.Equal(r.Steps, []string{"Bring a pot of water to a boil.", "Air fry at 380°F for 15 minutes.", "Serve warm."}) {
		t.Errorf("%+v", r)
	}

	// A caption that names the recipe elsewhere has none, and is named after who posted it if it says nothing.
	if r, _ = parseRecipe(page("The ingredients are simple, the steps too. Recipe linked in bio!"), base); len(r.Ingredients) != 0 || len(r.Steps) != 0 {
		t.Errorf("%+v", r)
	}
	if r, _ = parseRecipe(page("#pie"), base); r.Name != "TikTok @koch" {
		t.Errorf("%+v", r)
	}
	if _, err := parseRecipe([]byte(`<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{}</script>`), base); err != errNoRecipe {
		t.Error(err)
	}
}
