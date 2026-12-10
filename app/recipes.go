package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"maps"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	xhtml "golang.org/x/net/html"
	"golang.org/x/net/html/charset"
)

var (
	errFetch          = errors.New("the page could not be fetched")
	errFetchForbidden = errors.New("the address is inside the server's network")
	errNoRecipe       = errors.New("no schema.org Recipe on the page")
	errNoIngredients  = errors.New("the recipe names no ingredients")
	errNotRecipeBook  = errors.New("no books.json")
)

var (
	sharedAddresses = netip.MustParsePrefix("100.64.0.0/10") // carrier-grade NAT, which Tailscale and some clouds use inside
	nat64           = netip.MustParsePrefix("64:ff9b::/96")  // an IPv4 address in its last four bytes
)

// mayFetch says whether the server may connect to the address: never to link-local ones, such as a cloud's metadata;
// to loopback, private and shared ones only if ZETTELI_FETCH_PRIVATE allows them, for a recipe site in the same home
// network.
func (a *app) mayFetch(host string) bool {
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	ip = ip.Unmap()
	if nat64.Contains(ip) {
		b := ip.As16()
		ip = netip.AddrFrom4([4]byte(b[12:]))
	}
	if ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
		return false
	}
	return a.fetchPrivate || !(ip.IsLoopback() || ip.IsPrivate() || sharedAddresses.Contains(ip))
}

// fetchClient fetches pages that members name. It refuses to connect inside the server's network, on every redirect
// too.
func (a *app) fetchClient() *http.Client {
	a.fetchOnce.Do(func() {
		dialer := &net.Dialer{Timeout: 10 * time.Second, Control: func(network, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			if !a.mayFetch(host) {
				return errFetchForbidden
			}
			return nil
		}}
		a.fetchHTTP = &http.Client{Timeout: 30 * time.Second,
			Transport: &http.Transport{DialContext: dialer.DialContext, IdleConnTimeout: time.Minute}}
	})
	return a.fetchHTTP
}

// fetch returns the body of the page at u, at most 5 MB of it.
func (a *app) fetch(ctx context.Context, u string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, errNoMatch
	}
	req.Header.Set("User-Agent", "zetteli")
	resp, err := a.fetchClient().Do(req)
	if errors.Is(err, errFetchForbidden) {
		return nil, errFetchForbidden
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errFetch, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: %s", errFetch, resp.Status)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 5<<20))
}

// webURL is the address a member gave, if it is one on the web, without what does not name the page: the place on it
// after "#", and the "utm_" parameters that say where a visit came from.
func webURL(s string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errNoMatch
	}
	u.Fragment, u.RawFragment = "", ""
	q := u.Query()
	if n := len(q); n > 0 {
		maps.DeleteFunc(q, func(key string, _ []string) bool { return strings.HasPrefix(key, "utm_") })
		if len(q) < n {
			u.RawQuery = q.Encode()
		}
	}
	return u, nil
}

// recipe is what Zetteli keeps of a page's schema.org Recipe.
type recipe struct {
	Name, Description, Yield, Image, Language string
	Portions                                  *float64
	Minutes                                   *int
	Nutrition                                 map[string]float64
	Ingredients, Steps                        []string
}

var (
	ldJSON   = regexp.MustCompile(`(?is)<script[^>]*type\s*=\s*["']?application/ld\+json["']?[^>]*>(.*?)</script>`)
	baseHref = regexp.MustCompile(`(?is)<base[^>]*href\s*=\s*["']([^"']+)["']`)
	number   = regexp.MustCompile(`\d+(?:[.,]\d+)?`)
	duration = regexp.MustCompile(`^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?`)
	// ponytail: the words for portions in English, German and Portuguese; add a language when a site counts in it.
	servings = regexp.MustCompile(`(?i)(\d+(?:[.,]\d+)?)\s*(?:servings?|portions?|portionen|personen|people|persons?|porções|pessoas)`)
	lineEnd  = regexp.MustCompile(`(?i)</(?:p|li|div)>`)
	lineTag  = regexp.MustCompile(`(?i)<br\s*/?>`)
	tag      = regexp.MustCompile(`<[^>]+>`)
	// ponytail: hours and minutes in English and German only; add a language when a site writes its times in it.
	durationWords = regexp.MustCompile(`(?i)(\d+)\s*(hours?|hrs?|h|stunden?|std|minutes?|mins?|minuten|m)\b`)
)

// parseRecipe reads the first schema.org Recipe in the JSON-LD of a page, with its image's address made whole
// against the page's, or its <base>.
func parseRecipe(page []byte, pageURL *url.URL) (*recipe, error) {
	// A page that is not UTF-8 is in the encoding its <meta> names, or in Windows-1252, as a browser takes it.
	if !utf8.Valid(page) {
		e, _, _ := charset.DetermineEncoding(page, "")
		if decoded, err := e.NewDecoder().Bytes(page); err == nil {
			page = decoded
		}
	}
	base := pageURL
	if m := baseHref.FindSubmatch(page); m != nil {
		if b, err := pageURL.Parse(html.UnescapeString(string(m[1]))); err == nil {
			base = b
		}
	}
	for _, m := range ldJSON.FindAllSubmatch(page, -1) {
		var v any
		if json.Unmarshal(m[1], &v) != nil {
			continue
		}
		if node := findRecipe(v); node != nil {
			return readRecipe(node, v, base), nil
		}
	}
	if node := microdataRecipe(page); node != nil {
		return readRecipe(node, node, base), nil
	}
	if r := tiktokRecipe(page); r != nil {
		return r, nil
	}
	return nil, errNoRecipe
}

var (
	tiktokData = regexp.MustCompile(`(?is)<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>`)
	hashtag    = regexp.MustCompile(`#[\pL\pN_]+`)
	// ponytail: the headings of captions in English and German; add a language when its captions come.
	captionHeading = regexp.MustCompile(`(?i)(?:^|\s)(zutaten|ingredients|zubereitung|anleitung|instructions|directions|method|steps|nährwerte|nutrition|macros)\b(:?)`)
	bullet         = regexp.MustCompile(`(?:^|\s)[-–•·▪*]\s*`)
	stepNumber     = regexp.MustCompile(`(?:^|\s)\d+[.)]\s+`)
	sentenceEnd    = regexp.MustCompile(`([.!?])\s+`)
)

// tiktokRecipe is the recipe in the caption of a TikTok video's page, which carries no schema.org Recipe: nil if the
// page is no video's. The video's speech and picture are not read, so a recipe only shown or spoken has no ingredients.
func tiktokRecipe(page []byte) *recipe {
	m := tiktokData.FindSubmatch(page)
	if m == nil {
		return nil
	}
	var data struct {
		Scope struct {
			Detail struct {
				ItemInfo struct {
					ItemStruct struct {
						Desc   string
						Author struct{ UniqueID string }
						Video  struct{ Cover string }
					}
				}
			} `json:"webapp.video-detail"`
		} `json:"__DEFAULT_SCOPE__"`
	}
	json.Unmarshal(m[1], &data)
	video := data.Scope.Detail.ItemInfo.ItemStruct
	if video.Author.UniqueID == "" {
		return nil
	}
	r := captionRecipe(video.Desc)
	if r.Name == "" {
		r.Name = "TikTok @" + video.Author.UniqueID
	}
	r.Image = video.Video.Cover
	return r
}

// captionRecipe reads a recipe out of a video's caption: the ingredients and steps under their headings, which are
// followed by a colon or written in capitals, and the caption's first sentence as the name.
func captionRecipe(caption string) *recipe {
	caption = hashtag.ReplaceAllString(caption, "")
	var heads [][]int
	for _, h := range captionHeading.FindAllStringSubmatchIndex(caption, -1) {
		word := caption[h[2]:h[3]]
		if h[4] < h[5] || word == strings.ToUpper(word) {
			heads = append(heads, h)
		}
	}
	intro := caption
	if len(heads) > 0 {
		intro = caption[:heads[0][0]]
	}
	name, _, _ := strings.Cut(sentenceEnd.ReplaceAllString(strings.TrimSpace(intro), "$1\n"), "\n")
	if runes := []rune(name); len(runes) > 100 {
		name = string(runes[:100])
		name = name[:max(strings.LastIndex(name, " "), 0)] + " …"
	}
	r := &recipe{Name: name}
	for i, h := range heads {
		body := caption[h[1]:]
		if i+1 < len(heads) {
			body = caption[h[1]:heads[i+1][0]]
		}
		switch strings.ToLower(caption[h[2]:h[3]]) {
		case "zutaten", "ingredients":
			r.Ingredients, r.Yield = captionIngredients(body)
			if n := firstNumber(r.Yield); n != nil && *n > 0 {
				r.Portions = n
			}
		case "nährwerte", "nutrition", "macros":
		default:
			if !strings.Contains(strings.TrimSpace(body), "\n") {
				body = stepNumber.ReplaceAllString(body, "\n")
			}
			if !strings.Contains(strings.TrimSpace(body), "\n") {
				body = sentenceEnd.ReplaceAllString(body, "$1\n")
			}
			r.Steps = steps(body)
		}
	}
	return r
}

// captionIngredients splits the ingredients of a caption, a line or a bullet each, and takes what stands in brackets
// before them as the yield.
// ponytail: a list without lines or bullets is cut before every amount, which joins an ingredient without an amount
// to the one before it; ask the language model if such captions are common.
func captionIngredients(body string) (list []string, yield string) {
	body = strings.TrimSpace(body)
	if rest, ok := strings.CutPrefix(body, "("); ok {
		yield, body, _ = strings.Cut(rest, ")")
		body = strings.TrimSpace(body)
	}
	var parts []string
	switch {
	case strings.Contains(body, "\n"):
		parts = strings.Split(body, "\n")
	case bullet.MatchString(body):
		parts = bullet.Split(body, -1)
	default:
		amount := true
		for _, word := range strings.Fields(body) {
			starts := strings.ContainsRune("0123456789½¼¾⅓⅔", []rune(word)[0])
			if starts && !amount || len(parts) == 0 {
				parts = append(parts, word)
			} else {
				parts[len(parts)-1] += " " + word
			}
			amount = starts
		}
	}
	for _, p := range parts {
		if p = strings.TrimSpace(strings.TrimLeft(p, "-–•·▪* \t")); p != "" {
			list = append(list, p)
		}
	}
	return list, yield
}

// microdataRecipe is the first schema.org Recipe in the page's microdata, as Swissmilk marks its recipes up, read
// into the shape of a JSON-LD node.
func microdataRecipe(page []byte) map[string]any {
	doc, err := xhtml.Parse(bytes.NewReader(page))
	if err != nil {
		return nil
	}
	for n := range doc.Descendants() {
		if _, scope := attr(n, "itemscope"); scope && slices.ContainsFunc(strings.Fields(attrValue(n, "itemtype")), func(t string) bool {
			return strings.HasSuffix(t, "schema.org/Recipe")
		}) {
			return microdataItem(n)
		}
	}
	return nil
}

// microdataItem reads the properties of the item at n: a nested item as a node of its own, a property given more
// than once as a list.
func microdataItem(n *xhtml.Node) map[string]any {
	props := map[string]any{}
	var walk func(*xhtml.Node)
	walk = func(n *xhtml.Node) {
		for c := range n.ChildNodes() {
			if c.Type != xhtml.ElementNode {
				continue
			}
			_, scope := attr(c, "itemscope")
			if names := strings.Fields(attrValue(c, "itemprop")); len(names) > 0 {
				var v any
				if scope {
					v = microdataItem(c)
				} else {
					v = microdataValue(c)
				}
				for _, name := range names {
					switch old := props[name].(type) {
					case nil:
						props[name] = v
					case []any:
						props[name] = append(old, v)
					default:
						props[name] = []any{old, v}
					}
				}
			}
			if !scope {
				walk(c)
			}
		}
	}
	walk(n)
	return props
}

// microdataValue is the value of a property that is not an item: an attribute for the elements that carry it in one,
// their text for the others.
func microdataValue(n *xhtml.Node) string {
	for _, a := range []struct{ tags, key string }{
		{"meta", "content"}, {"a link area", "href"}, {"img audio video source iframe embed", "src"}, {"object", "data"},
		{"data meter", "value"}, {"time", "datetime"},
	} {
		if v, ok := attr(n, a.key); ok && slices.Contains(strings.Fields(a.tags), n.Data) {
			return v
		}
	}
	var words []string
	for d := range n.Descendants() {
		if d.Type == xhtml.TextNode {
			words = append(words, strings.Fields(d.Data)...)
		}
	}
	return strings.Join(words, " ")
}

func attr(n *xhtml.Node, key string) (string, bool) {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val, true
		}
	}
	return "", false
}

func attrValue(n *xhtml.Node, key string) string {
	v, _ := attr(n, key)
	return v
}

// findRecipe is the node of type Recipe in a JSON-LD document: itself, in a list, or in its @graph.
func findRecipe(v any) map[string]any {
	switch v := v.(type) {
	case []any:
		for _, x := range v {
			if r := findRecipe(x); r != nil {
				return r
			}
		}
	case map[string]any:
		switch t := v["@type"].(type) {
		case string:
			if t == "Recipe" {
				return v
			}
		case []any:
			for _, x := range t {
				if x == "Recipe" {
					return v
				}
			}
		}
		return findRecipe(v["@graph"])
	}
	return nil
}

// findNode is the node of a JSON-LD document with the given @id: itself, in a list, or in its @graph.
func findNode(v any, id string) map[string]any {
	switch v := v.(type) {
	case []any:
		for _, x := range v {
			if n := findNode(x, id); n != nil {
				return n
			}
		}
	case map[string]any:
		if v["@id"] == id {
			return v
		}
		return findNode(v["@graph"], id)
	}
	return nil
}

// readRecipe reads a Recipe node of the JSON-LD document doc, in which it may refer to its image by the image's @id.
func readRecipe(node map[string]any, doc any, base *url.URL) *recipe {
	text := func(v any) string {
		s, _ := v.(string)
		return strings.TrimSpace(html.UnescapeString(s))
	}
	r := &recipe{Name: text(node["name"]), Description: text(node["description"]), Language: text(node["inLanguage"])}

	// The yield as words, "4 Portionen", and the number in it, which amounts scale by.
	var yields []string
	switch y := node["recipeYield"].(type) {
	case []any:
		for _, x := range y {
			yields = append(yields, fmt.Sprint(x))
		}
	case nil:
	default:
		yields = append(yields, fmt.Sprint(y))
	}
	for _, y := range yields {
		if r.Yield == "" || strings.IndexFunc(r.Yield, isLetter) < 0 && strings.IndexFunc(y, isLetter) >= 0 {
			r.Yield = strings.TrimSpace(y)
		}
		n := firstNumber(y)
		// "Makes 1 9-inch pie (8 servings)" is for eight.
		if m := servings.FindStringSubmatch(y); m != nil {
			n = firstNumber(m[1])
		}
		if r.Portions == nil && n != nil && *n > 0 {
			r.Portions = n
		}
	}

	// A total time of nothing, "PT0M", says nothing: the time is then the preparing and the cooking.
	if m := minutes(text(node["totalTime"])); m != nil && *m > 0 {
		r.Minutes = m
	} else if total := sum(minutes(text(node["prepTime"])), minutes(text(node["cookTime"]))); total > 0 {
		r.Minutes = &total
	}

	if n, ok := node["nutrition"].(map[string]any); ok {
		r.Nutrition = map[string]float64{}
		for key, field := range map[string]string{"kcal": "calories", "carbs": "carbohydrateContent", "protein": "proteinContent", "fat": "fatContent"} {
			if v := firstNumber(text(n[field])); v != nil {
				r.Nutrition[key] = *v
			}
		}
	}

	ingredients, ok := node["recipeIngredient"].([]any)
	if !ok {
		ingredients = []any{node["recipeIngredient"]}
	}
	for _, x := range ingredients {
		if s := text(x); s != "" {
			r.Ingredients = append(r.Ingredients, s)
		}
	}

	r.Steps = steps(node["recipeInstructions"])

	image := node["image"]
	if list, ok := image.([]any); ok && len(list) > 0 {
		image = list[0]
	}
	if obj, ok := image.(map[string]any); ok {
		if id, _ := obj["@id"].(string); obj["url"] == nil && id != "" {
			obj = findNode(doc, id)
		}
		image = obj["url"]
	}
	if s := text(image); s != "" {
		if u, err := base.Parse(s); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
			r.Image = u.String()
		}
	}
	return r
}

// steps reads a recipe's instructions: a text, with a step a line, a list of texts or of HowToSteps, or
// HowToSections of them. A site's HTML in a text goes: the end of a paragraph ends a step, and a line break is a space.
func steps(v any) []string {
	var out []string
	switch v := v.(type) {
	case string:
		plain := tag.ReplaceAllString(lineTag.ReplaceAllString(lineEnd.ReplaceAllString(html.UnescapeString(v), "\n"), " "), "")
		for line := range strings.SplitSeq(plain, "\n") {
			if s := strings.Join(strings.Fields(line), " "); s != "" {
				out = append(out, s)
			}
		}
	case []any:
		for _, x := range v {
			out = append(out, steps(x)...)
		}
	case map[string]any:
		if list, ok := v["itemListElement"]; ok {
			return steps(list)
		}
		// A step that only has a name says what to do there.
		if out = steps(v["text"]); len(out) == 0 {
			out = steps(v["name"])
		}
	}
	return out
}

func sum(minutes ...*int) int {
	total := 0
	for _, m := range minutes {
		if m != nil {
			total += *m
		}
	}
	return total
}

func isLetter(r rune) bool { return r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r > 127 }

func firstNumber(s string) *float64 {
	m := number.FindString(s)
	if m == "" {
		return nil
	}
	n, err := strconv.ParseFloat(strings.Replace(m, ",", ".", 1), 64)
	if err != nil {
		return nil
	}
	return &n
}

// minutes reads an ISO 8601 duration such as PT1H5M, or one in words such as "1 hour 5 mins", as Bon Appétit and
// Epicurious write theirs.
func minutes(iso string) *int {
	m := duration.FindStringSubmatch(iso)
	if m == nil || m[0] == "P" || m[0] == "PT" {
		parts := durationWords.FindAllStringSubmatch(iso, -1)
		if parts == nil {
			return nil
		}
		total := 0
		for _, p := range parts {
			n, _ := strconv.Atoi(p[1])
			if strings.HasPrefix(strings.ToLower(p[2]), "m") {
				total += n
			} else {
				total += n * 60
			}
		}
		return &total
	}
	total := 0
	for i, per := range []int{24 * 60, 60, 1} {
		if n, err := strconv.Atoi(m[i+1]); err == nil {
			total += n * per
		}
	}
	return &total
}

// write runs change in a transaction on the household of ctx, as an operation of a phone does: under the lock on the
// household's row.
func (a *app) write(ctx context.Context, change func(tx pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT FROM households WHERE id = current_household() FOR UPDATE"); err != nil {
			return err
		}
		return change(tx)
	})
}

// importRecipe fetches the recipe at u and keeps a copy of it, a new one or the one the household has from that address,
// unless the household edited that one and does not ask, with reset, for the site's again. A recipe the household
// removed stays away when its site is read, and comes back when a member names its address.
func (a *app) importRecipe(ctx context.Context, u *url.URL, source *string, book *string, reset bool) (string, error) {
	if source != nil {
		var removed bool
		if err := a.db.QueryRow(ctx, "SELECT EXISTS (SELECT FROM removed_recipes WHERE url = $1)", u.String()).Scan(&removed); err != nil || removed {
			return "", err
		}
	}
	page, err := a.fetch(ctx, u.String())
	if err != nil {
		return "", err
	}
	r, err := parseRecipe(page, u)
	if err != nil {
		return "", err
	}
	if r.Name == "" {
		return "", errNoRecipe
	}
	// A page a member names is kept only with ingredients: without them it is a link, which the plan takes.
	if source == nil && len(r.Ingredients) == 0 {
		return "", errNoIngredients
	}
	var nutrition any
	if len(r.Nutrition) > 0 {
		nutrition = r.Nutrition
	}
	if r.Ingredients == nil {
		r.Ingredients = []string{}
	}
	if r.Steps == nil {
		r.Steps = []string{}
	}
	var id string
	err = a.write(ctx, func(tx pgx.Tx) error {
		if source == nil {
			if _, err := tx.Exec(ctx, "DELETE FROM removed_recipes WHERE url = $1", u.String()); err != nil {
				return err
			}
		}
		err := tx.QueryRow(ctx, `
			INSERT INTO recipes (source_id, url, book, name, description, yield, portions, minutes, nutrition, ingredients, image, language, steps, fetched_at)
			VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''), $7, $8, $9, $10, NULLIF($11, ''), NULLIF($12, ''), $13, now())
			ON CONFLICT (household_id, url) DO UPDATE SET
			    source_id = coalesce(EXCLUDED.source_id, recipes.source_id), book = coalesce(EXCLUDED.book, recipes.book),
			    name = EXCLUDED.name, description = EXCLUDED.description, yield = EXCLUDED.yield, portions = EXCLUDED.portions,
			    minutes = EXCLUDED.minutes, nutrition = EXCLUDED.nutrition, ingredients = EXCLUDED.ingredients, image = EXCLUDED.image,
			    language = EXCLUDED.language, steps = EXCLUDED.steps, fetched_at = now(), edited = false
			WHERE NOT recipes.edited OR $14
			RETURNING id::text`,
			source, u.String(), book, r.Name, r.Description, r.Yield, r.Portions, r.Minutes, nutrition, r.Ingredients, r.Image, r.Language, r.Steps, reset).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			// An edited recipe keeps its words, but its photo follows the page: TikTok's address of one is good for two days.
			err = tx.QueryRow(ctx, "UPDATE recipes SET image = NULLIF($2, ''), fetched_at = now() WHERE url = $1 RETURNING id::text", u.String(), r.Image).Scan(&id)
		}
		return err
	})
	return id, err
}

// importSource reads the recipes of a recipe-book: the books in its books.json, and the recipes in each book's
// listing, which nginx serves as JSON. A recipe that fails is left out and logged; the others are kept. When every
// book could be listed, the source's recipes the site no longer lists go.
func (a *app) importSource(ctx context.Context, id string, site *url.URL) error {
	books, err := a.recipeBooks(ctx, site)
	if err != nil {
		return err
	}
	listed, complete := []string{}, true
	for slug, book := range books {
		page, err := a.fetch(ctx, site.JoinPath("recipes", slug).String()+"/")
		var files []struct{ Name, Type string }
		if err == nil {
			err = json.Unmarshal(page, &files)
		}
		if err != nil {
			log.Printf("listing the recipes of %s at %s: %v", slug, site, err)
			complete = false
			continue
		}
		for _, f := range files {
			stem, isRecipe := strings.CutSuffix(f.Name, ".md")
			if f.Type != "file" || !isRecipe || strings.HasPrefix(stem, "_") {
				continue
			}
			title := book.Title
			u := site.JoinPath("r", slug, stem)
			listed = append(listed, u.String())
			if _, err := a.importRecipe(ctx, u, &id, &title, false); err != nil {
				log.Printf("importing %s/%s from %s: %v", slug, stem, site, err)
			}
		}
	}
	return a.write(ctx, func(tx pgx.Tx) error {
		if complete {
			if err := removeSourceRecipes(ctx, tx, "source_id::text = $1 AND NOT url = ANY($2)", id, listed); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, "UPDATE recipe_sources SET fetched_at = now() WHERE id = $1", id)
		return err
	})
}

// removeRecipes deletes the recipes the condition picks and says how many. Their plan entries stay as notes with their
// names, and the history keeps what was cooked under its name.
func removeRecipes(ctx context.Context, tx pgx.Tx, where string, args ...any) (int64, error) {
	rows, _ := tx.Query(ctx, "SELECT id FROM recipes WHERE "+where, args...)
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE plan_entries p SET recipe_id = NULL, text = coalesce(p.text, r.name)
		FROM recipes r WHERE r.id = ANY($1::uuid[]) AND p.recipe_id = r.id`, ids); err != nil {
		return 0, err
	}
	tag, err := tx.Exec(ctx, "DELETE FROM recipes WHERE id = ANY($1::uuid[])", ids)
	return tag.RowsAffected(), err
}

// removeSourceRecipes removes the recipes of a source that the condition picks, except those the household edited: they
// stay as its own.
func removeSourceRecipes(ctx context.Context, tx pgx.Tx, where string, args ...any) error {
	if _, err := tx.Exec(ctx, "UPDATE recipes SET source_id = NULL WHERE edited AND "+where, args...); err != nil {
		return err
	}
	_, err := removeRecipes(ctx, tx, where, args...)
	return err
}

// recipeBooks reads a recipe-book's books.json: each book's title by its folder.
func (a *app) recipeBooks(ctx context.Context, site *url.URL) (map[string]struct{ Title string }, error) {
	page, err := a.fetch(ctx, site.JoinPath("books.json").String())
	if err != nil {
		if errors.Is(err, errFetchForbidden) {
			return nil, err
		}
		return nil, errNotRecipeBook
	}
	var books map[string]struct{ Title string }
	if json.Unmarshal(page, &books) != nil || len(books) == 0 {
		return nil, errNotRecipeBook
	}
	return books, nil
}

// sourceBooks says which books the recipe-book at an address has, so that a member who pastes its address into the
// plan is offered all its recipes instead of a link.
func (a *app) sourceBooks(w http.ResponseWriter, r *http.Request, m *member) {
	site, err := webURL(r.URL.Query().Get("url"))
	var books map[string]struct{ Title string }
	if err == nil {
		site.Path, site.RawQuery, site.Fragment = strings.TrimSuffix(site.Path, "/"), "", ""
		books, err = a.recipeBooks(r.Context(), site)
	}
	titles := []string{}
	for _, b := range books {
		titles = append(titles, b.Title)
	}
	slices.Sort(titles)
	if err != nil {
		fetchAnswer(w, err, "")
		return
	}
	writeJSON(w, http.StatusOK, map[string][]string{"books": titles})
}

// addRecipe imports a recipe by its address, for any member. It says whether the household didn't have it yet, so
// that a phone that only previewed it can take it out again. With reset, a recipe the household edited takes its
// site's words again.
func (a *app) addRecipe(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		URL   string
		Reset bool
	}
	if !decodeBody(w, r, &in) {
		return
	}
	u, err := webURL(in.URL)
	var id string
	var existed bool
	if err == nil {
		err = a.db.QueryRow(r.Context(), "SELECT EXISTS (SELECT FROM recipes WHERE url = $1)", u.String()).Scan(&existed)
	}
	if err == nil {
		id, err = a.importRecipe(r.Context(), u, nil, nil, in.Reset)
	}
	if err != nil {
		fetchAnswer(w, err, "")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "created": !existed})
}

// addSource adds a recipe-book and imports its recipes, for the household's admins.
func (a *app) addSource(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct{ URL string }
	if !decodeBody(w, r, &in) {
		return
	}
	site, err := webURL(in.URL)
	if err != nil {
		fetchAnswer(w, err, "")
		return
	}
	// The site's root, as recipe-book's index links: "https://recipes.example/".
	site.Path = strings.TrimSuffix(site.Path, "/")
	var id string
	var created bool
	err = a.write(r.Context(), func(tx pgx.Tx) error {
		// xmax is zero on a row this statement inserted.
		return tx.QueryRow(r.Context(), `
			INSERT INTO recipe_sources (url) VALUES ($1) ON CONFLICT (household_id, url) DO UPDATE SET url = EXCLUDED.url
			RETURNING id::text, xmax = 0`,
			site.String()+"/").Scan(&id, &created)
	})
	if err == nil {
		// A source that was there before keeps its recipes when its site is down.
		if err = a.importSource(r.Context(), id, site); err != nil && created {
			a.deleteSourceRow(r.Context(), id)
		}
	}
	fetchAnswer(w, err, id)
}

// refreshSource reads a recipe-book again now, for an admin who doesn't want to wait for the daily refresh.
func (a *app) refreshSource(w http.ResponseWriter, r *http.Request, m *member) {
	var site string
	if err := a.db.QueryRow(r.Context(), "SELECT url FROM recipe_sources WHERE id::text = $1", r.PathValue("id")).Scan(&site); err != nil {
		answer(w, err, nil)
		return
	}
	u, err := url.Parse(strings.TrimSuffix(site, "/"))
	if err == nil {
		err = a.importSource(r.Context(), r.PathValue("id"), u)
	}
	fetchAnswer(w, err, r.PathValue("id"))
}

func (a *app) deleteSource(w http.ResponseWriter, r *http.Request, m *member) {
	answer(w, a.deleteSourceRow(r.Context(), r.PathValue("id")), func() { w.WriteHeader(http.StatusNoContent) })
}

// deleteSourceRow removes a source with its recipes, except those the household edited.
func (a *app) deleteSourceRow(ctx context.Context, id string) error {
	return a.write(ctx, func(tx pgx.Tx) error {
		if err := removeSourceRecipes(ctx, tx, "source_id::text = $1", id); err != nil {
			return err
		}
		return oneRow(tx.Exec(ctx, "DELETE FROM recipe_sources WHERE id::text = $1", id))
	})
}

// recipeImage serves a recipe's photo from its site, so that pages load images from Zetteli alone. Only the usual
// photo formats pass: an SVG could carry script.
func (a *app) recipeImage(w http.ResponseWriter, r *http.Request, m *member) {
	var image *string
	err := a.db.QueryRow(r.Context(), "SELECT image FROM recipes WHERE id::text = $1", r.PathValue("id")).Scan(&image)
	if err == nil && image == nil {
		err = pgx.ErrNoRows
	}
	if err != nil {
		answer(w, err, nil)
		return
	}
	// ponytail: fetched from the site on every request a phone's cache misses; keep a copy if sites start refusing.
	body, err := a.fetch(r.Context(), *image)
	kind := http.DetectContentType(body)
	if len(body) > 12 && string(body[4:12]) == "ftypavif" {
		kind = "image/avif"
	}
	if err != nil || !slices.Contains([]string{"image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"}, kind) {
		writeError(w, http.StatusBadGateway, "error.fetch")
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Write(body)
}

func fetchAnswer(w http.ResponseWriter, err error, id string) {
	for e, key := range map[error]string{errNoMatch: "error.invalid", errFetchForbidden: "error.fetch_forbidden", errFetch: "error.fetch",
		errNoRecipe: "error.no_recipe", errNoIngredients: "error.no_ingredients", errNotRecipeBook: "error.not_recipe_book"} {
		if errors.Is(err, e) {
			writeError(w, http.StatusUnprocessableEntity, key)
			return
		}
	}
	answer(w, err, func() { writeJSON(w, http.StatusCreated, map[string]string{"id": id}) })
}

// refreshRecipes reads again the sources and recipes read more than a day ago, so the copies follow their sites.
func (a *app) refreshRecipes(ctx context.Context) error {
	type stale struct {
		Household      int64
		Kind, ID, URL  string
		SourceID, Book *string
	}
	rows, _ := a.db.Query(allHouseholds(ctx), `
		SELECT household_id, 'sources', id::text, url, NULL, NULL FROM recipe_sources WHERE coalesce(fetched_at, '-infinity') < now() - interval '1 day'
		UNION ALL
		SELECT household_id, 'recipes', id::text, url, source_id::text, book FROM recipes WHERE url IS NOT NULL AND fetched_at < now() - interval '1 day'`)
	all, err := pgx.CollectRows(rows, pgx.RowToStructByPos[stale])
	if err != nil {
		return err
	}
	var errs []error
	for _, s := range all {
		hctx := withHousehold(ctx, strconv.FormatInt(s.Household, 10))
		u, err := url.Parse(s.URL)
		if err == nil {
			if s.Kind == "sources" {
				err = a.importSource(hctx, s.ID, u)
			} else {
				_, err = a.importRecipe(hctx, u, s.SourceID, s.Book, false)
			}
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", s.URL, err))
		}
	}
	return errors.Join(errs...)
}

func (a *app) refreshRecipesEvery(ctx context.Context) {
	for {
		if err := a.refreshRecipes(ctx); err != nil {
			log.Printf("refreshing recipes: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Hour):
		}
	}
}

// answer calls ok after a change that worked, and otherwise tells the app why it didn't.
func answer(w http.ResponseWriter, err error, ok func()) {
	switch key, isInput := inputError(err); {
	case err == nil:
		ok()
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "error.not_found")
	case isInput:
		writeError(w, http.StatusUnprocessableEntity, key)
	default:
		serverError(w, err)
	}
}
