package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/ledongthuc/pdf"
	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

var errNotAReceipt = errors.New("not a known receipt")

// receiptLine is one article on a receipt: what the chain calls it, how many or how much, and what was paid for it
// after any discount.
type receiptLine struct {
	Text     string  `json:"text"`
	Quantity float64 `json:"quantity"`
	// Weighed lines are sold by the kilogram: the quantity is in kilograms.
	Weighed bool    `json:"weighed"`
	Total   float64 `json:"total"`
}

type receipt struct {
	Chain    string
	At       time.Time
	Total    float64
	Currency string
	Lines    []receiptLine
}

// pdfLines returns the text of a PDF line by line, top to bottom and page by page. Words are rebuilt from the position
// of every glyph, because receipts place each column separately.
func pdfLines(content []byte) (lines []string, err error) {
	defer func() {
		if p := recover(); p != nil {
			err = fmt.Errorf("pdf: %v", p)
		}
	}()
	r, err := pdf.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return nil, err
	}
	for i := 1; i <= r.NumPage(); i++ {
		texts := r.Page(i).Content().Text
		slices.SortStableFunc(texts, func(a, b pdf.Text) int { return -cmpFloat(a.Y, b.Y) })
		for len(texts) > 0 {
			// A line is every glyph within 2 points of the first one's baseline.
			n := 1
			for n < len(texts) && texts[0].Y-texts[n].Y <= 2 {
				n++
			}
			line := texts[:n]
			texts = texts[n:]
			slices.SortStableFunc(line, func(a, b pdf.Text) int { return cmpFloat(a.X, b.X) })
			var b strings.Builder
			end := math.Inf(-1)
			for _, t := range line {
				if t.X-end > t.FontSize*0.15 {
					b.WriteByte(' ')
				}
				b.WriteString(t.S)
				end = t.X + t.W
			}
			if s := strings.Join(strings.Fields(b.String()), " "); s != "" {
				lines = append(lines, s)
			}
		}
	}
	return lines, nil
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

// parseReceipt reads the digital receipt of Migros, Coop or Kaufland, each in the layout its app writes.
func parseReceipt(lines []string) (*receipt, error) {
	for _, l := range lines {
		switch {
		case strings.HasPrefix(l, "Artikelbezeichnung Menge Preis"):
			return parseMigros(lines), nil
		case strings.HasPrefix(l, "Artikel Menge Preis Aktion Total"):
			return parseCoop(lines), nil
		case strings.HasPrefix(l, "Kaufland"):
			return parseKaufland(lines), nil
		}
	}
	return nil, errNotAReceipt
}

var (
	// Migros: name, quantity, price, saved (with a discount), total, VAT group.
	migrosLine = regexp.MustCompile(`^(.+?) (\d+(?:\.\d+)?) (\d+\.\d{2})(?: \d+\.\d{2})? (\d+\.\d{2}) \S+$`)
	// Coop: name, quantity, price, price in a promotion, total, VAT group and code.
	coopLine     = regexp.MustCompile(`^(.+?) (\d+\.\d+) (\d+\.\d{2})(?: \d+\.\d{2})? (\d+\.\d{2}) \d+ [A-Z]$`)
	swissTotal   = regexp.MustCompile(`^Total CHF (\d+\.\d{2})$`)
	dateTime4    = regexp.MustCompile(`(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})`)
	dateTime2    = regexp.MustCompile(`(\d{2})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2})`)
	weighedCount = regexp.MustCompile(`^\d+\.\d{3}$`)
)

func parseMigros(lines []string) *receipt {
	r := &receipt{Chain: "Migros", Currency: "CHF"}
	in := false
	for _, l := range lines {
		switch {
		case strings.HasPrefix(l, "Artikelbezeichnung"):
			in = true
		case in && (strings.HasPrefix(l, "Zwischentotal") || strings.HasPrefix(l, "---") || strings.HasPrefix(l, "Total ") || strings.HasPrefix(l, "Rundungsvorteil")):
			in = false
		case in:
			if m := migrosLine.FindStringSubmatch(l); m != nil {
				r.Lines = append(r.Lines, line(m[1], m[2], m[4], weighedCount.MatchString(m[2])))
			}
		}
		if m := swissTotal.FindStringSubmatch(l); m != nil {
			r.Total, _ = strconv.ParseFloat(m[1], 64)
		}
		if m := dateTime4.FindStringSubmatch(l); m != nil && r.At.IsZero() {
			r.At = at(m[3], m[2], m[1], m[4], m[5])
		}
	}
	return r
}

func parseCoop(lines []string) *receipt {
	r := &receipt{Chain: "Coop", Currency: "CHF"}
	in := false
	for _, l := range lines {
		switch {
		case strings.HasPrefix(l, "Artikel Menge"):
			in = true
		case in && strings.HasPrefix(l, "Total "):
			in = false
		case in:
			if m := coopLine.FindStringSubmatch(l); m != nil {
				q, _ := strconv.ParseFloat(m[2], 64)
				r.Lines = append(r.Lines, line(m[1], m[2], m[4], q != math.Trunc(q)))
			}
		}
		if m := swissTotal.FindStringSubmatch(l); m != nil {
			r.Total, _ = strconv.ParseFloat(m[1], 64)
		}
		if m := dateTime2.FindStringSubmatch(l); m != nil && r.At.IsZero() {
			r.At = at("20"+m[3], m[2], m[1], m[4], m[5])
		}
	}
	return r
}

var (
	// Kaufland: a name and its total, a name with the weight and total, or a name on its own line followed by
	// "2 * 0,79 1,58". Totals have a comma and a VAT letter.
	kauflandLine     = regexp.MustCompile(`^(.+?) (-?\d+,\d{2}) [A-Z]$`)
	kauflandWeighed  = regexp.MustCompile(`^(.+?) (\d+,\d{3}) kg (\d+,\d{2}) [A-Z]$`)
	kauflandCount    = regexp.MustCompile(`^(\d+) \* \d+,\d{2} (\d+,\d{2}) [A-Z]$`)
	kauflandDiscount = regexp.MustCompile(`^(.+?) (-\d+,\d{2})$`)
	kauflandTotal    = regexp.MustCompile(`^Summe (\d+,\d{2})$`)
)

func parseKaufland(lines []string) *receipt {
	r := &receipt{Chain: "Kaufland", Currency: "EUR"}
	in := false
	pending := ""
	comma := func(s string) string { return strings.Replace(s, ",", ".", 1) }
	for _, l := range lines {
		switch {
		case l == "Preis EUR":
			in = true
			continue
		case in && strings.HasPrefix(l, "Summe"):
			in = false
		}
		if m := kauflandTotal.FindStringSubmatch(l); m != nil {
			r.Total, _ = strconv.ParseFloat(comma(m[1]), 64)
		}
		if m := dateTime2.FindStringSubmatch(l); m != nil && r.At.IsZero() {
			r.At = at("20"+m[3], m[2], m[1], m[4], m[5])
		}
		if !in {
			continue
		}
		// Bottle deposits and the savings notes are no articles.
		if strings.HasPrefix(l, "Pfand") || strings.HasPrefix(l, "Sie sparen") {
			pending = ""
			continue
		}
		if m := kauflandDiscount.FindStringSubmatch(l); m != nil && len(r.Lines) > 0 {
			d, _ := strconv.ParseFloat(comma(m[2]), 64)
			r.Lines[len(r.Lines)-1].Total = math.Round((r.Lines[len(r.Lines)-1].Total+d)*100) / 100
			continue
		}
		if m := kauflandCount.FindStringSubmatch(l); m != nil && pending != "" {
			r.Lines = append(r.Lines, line(pending, m[1], comma(m[2]), false))
			pending = ""
			continue
		}
		if m := kauflandWeighed.FindStringSubmatch(l); m != nil {
			r.Lines = append(r.Lines, line(m[1], comma(m[2]), comma(m[3]), true))
			continue
		}
		if m := kauflandLine.FindStringSubmatch(l); m != nil {
			r.Lines = append(r.Lines, line(m[1], "1", comma(m[2]), false))
			continue
		}
		pending = l
	}
	return r
}

func line(text, quantity, total string, weighed bool) receiptLine {
	q, _ := strconv.ParseFloat(quantity, 64)
	t, _ := strconv.ParseFloat(total, 64)
	return receiptLine{Text: strings.TrimSpace(text), Quantity: q, Weighed: weighed, Total: t}
}

func at(year, month, day, hour, minute string) time.Time {
	t, _ := time.Parse("2006-01-02 15:04", fmt.Sprintf("%s-%s-%s %s:%s", year, month, day, hour, minute))
	return t
}

// matchName is the product a receipt line names, when exactly one of the candidates does: every word of its name is
// in the line, as a word or in the plural, at the end of a compound ("Datteltomaten"), or abbreviated where the
// receipt abbreviates ("Rosenk."). Two candidates that both fit are no match, unless the words of one contain the
// other's ("Zwiebeln rot" over "Zwiebeln"). A candidate that fits only by a compound's end is no match either when
// another candidate's name ends the same way ("Cherrytomaten" and "Tomaten" for "Datteltomaten"): a wrong product is
// worse than none. Whole words beat the rest.
func matchName(text string, candidates []candidate) string {
	tokens := receiptTokens(text)
	type fit struct {
		c     candidate
		words []string
		weak  []string
	}
	var fits []fit
	for _, c := range candidates {
		f := fit{c: c}
		for _, w := range words(c.Name) {
			if len(w) < 3 {
				continue
			}
			strength := 0
			for _, t := range tokens {
				strength = max(strength, wordIn(w, t))
			}
			if strength == 0 {
				f.words = nil
				break
			}
			f.words = append(f.words, w)
			if strength == 1 {
				f.weak = append(f.weak, w)
			}
		}
		if len(f.words) > 0 {
			fits = append(fits, f)
		}
	}
	// Fits by whole words beat fits by a compound's end or an abbreviation: "Nüsslisalat" is Nüsslisalat, not Salat.
	if strong := slices.DeleteFunc(slices.Clone(fits), func(f fit) bool { return len(f.weak) > 0 }); len(strong) > 0 {
		fits = strong
	}
	// The fit whose words contain every other fit's words.
	var best *fit
	for i := range fits {
		if slices.ContainsFunc(fits, func(o fit) bool { return !containsAll(fits[i].words, o.words) }) {
			continue
		}
		best = &fits[i]
	}
	if best == nil {
		return ""
	}
	for _, w := range best.weak {
		for _, c := range candidates {
			if c.ID != best.c.ID && strings.HasSuffix(strings.Join(words(c.Name), ""), w) {
				return ""
			}
		}
	}
	return best.c.ID
}

func containsAll(set, sub []string) bool {
	return !slices.ContainsFunc(sub, func(w string) bool { return !slices.Contains(set, w) })
}

type candidate struct{ ID, Name string }

type receiptToken struct {
	text string
	// abbreviated is a token the receipt ends with a dot: "Rosenk.".
	abbreviated bool
}

func receiptTokens(text string) []receiptToken {
	var tokens []receiptToken
	for _, field := range strings.FieldsFunc(text, func(r rune) bool { return r == ' ' || r == '-' || r == '/' }) {
		parts := strings.Split(field, ".")
		for i, part := range parts {
			for _, w := range words(part) {
				tokens = append(tokens, receiptToken{w, i < len(parts)-1})
			}
		}
	}
	return tokens
}

// wordIn tells how well the word w of a product's name is in a receipt's token: 2 as the word or its plural, 1 at the
// end of a compound or as an abbreviation, 0 not at all.
func wordIn(w string, t receiptToken) int {
	switch {
	case w == t.text || stem(w) == stem(t.text):
		return 2
	case len(w) >= 4 && (strings.HasSuffix(t.text, w) || strings.HasSuffix(t.text, stem(w))):
		return 1
	case t.abbreviated:
		// "rosenk" of "rosenkohl", also at the end of a compound: "rahmrosenk".
		for i := 0; i+4 <= len(t.text); i++ {
			if strings.HasPrefix(w, t.text[i:]) {
				return 1
			}
		}
	}
	return 0
}

func stem(w string) string {
	for _, end := range []string{"en", "n", "e", "s"} {
		if s, ok := strings.CutSuffix(w, end); ok && len(s) >= 3 {
			return s
		}
	}
	return w
}

// words are a name's words in lower case, without accents, sizes or punctuation.
func words(s string) []string {
	s, _, _ = transform.String(transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC), strings.ToLower(s))
	return strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsLetter(r) })
}

// llm is a language model behind an OpenAI-compatible API, such as LiteLLM's. It proposes products for receipt lines,
// and reads the recipe in a caption no parser reads.
type llm struct {
	url, key, model string
}

// match asks the model which candidate each line is, and returns the candidate's ID per line number, for the lines it
// is sure of.
func (m *llm) match(ctx context.Context, store string, lines []string, candidates []candidate) (map[int]string, error) {
	type numbered struct {
		N    int    `json:"n"`
		Text string `json:"text"`
	}
	var in struct {
		Store    string     `json:"store"`
		Products []numbered `json:"products"`
		Lines    []numbered `json:"lines"`
	}
	in.Store = store
	for i, c := range candidates {
		in.Products = append(in.Products, numbered{i + 1, c.Name})
	}
	for i, l := range lines {
		in.Lines = append(in.Lines, numbered{i + 1, l})
	}
	prompt, _ := json.Marshal(in)
	var answer struct {
		Matches []struct {
			Line    int  `json:"line"`
			Product *int `json:"product"`
		} `json:"matches"`
	}
	if err := m.ask(ctx, llmInstructions, string(prompt), &answer); err != nil {
		return nil, err
	}
	matches := map[int]string{}
	for _, a := range answer.Matches {
		if a.Product != nil && a.Line >= 1 && a.Line <= len(lines) && *a.Product >= 1 && *a.Product <= len(candidates) {
			matches[a.Line-1] = candidates[*a.Product-1].ID
		}
	}
	return matches, nil
}

// ask gives the model its instructions and a prompt, and reads the JSON of its answer into answer.
func (m *llm) ask(ctx context.Context, instructions, prompt string, answer any) error {
	body, _ := json.Marshal(map[string]any{
		"model": m.model,
		"messages": []map[string]string{
			{"role": "system", "content": instructions},
			{"role": "user", "content": prompt},
		},
	})
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(m.url, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if m.key != "" {
		req.Header.Set("Authorization", "Bearer "+m.key)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("LLM: %s", resp.Status)
	}
	var out struct {
		Choices []struct {
			Message struct{ Content string }
		}
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return err
	}
	if len(out.Choices) == 0 {
		return errors.New("LLM: no answer")
	}
	// The answer is JSON, maybe wrapped in prose or a code fence.
	content := out.Choices[0].Message.Content
	start, end := strings.Index(content, "{"), strings.LastIndex(content, "}")
	if start < 0 || end < start {
		return errors.New("LLM: no JSON in the answer")
	}
	return json.Unmarshal([]byte(content[start:end+1]), answer)
}

const llmInstructions = `You match the lines of a supermarket receipt to the products on a household's shopping list.
Receipt lines are abbreviated and carry brands, labels and sizes: "M-Budget Hackfl. Rind 500G" is minced beef, "Peterli" is parsley.
The products are named the way the household names them, often in Swiss German.
Match a line to a product only when you are sure it is that product, else give null. Several lines may match one product.
Answer with JSON only: {"matches": [{"line": <line n>, "product": <product n or null>}]}`

// storedLine is a receipt line as phones see it: with the product it means, how that was found (memory, name, llm or
// member), or that it is ignored.
type storedLine struct {
	receiptLine
	ProductID *string `json:"product_id"`
	By        *string `json:"by"`
	Ignored   bool    `json:"ignored"`
}

// maxReceipt is the largest PDF read as a receipt; the phone says so before it sends a larger one.
const maxReceipt = 5 << 20

// addReceipt reads a receipt's PDF and keeps its lines, matched as far as they can be, for a member to confirm.
func (a *app) addReceipt(w http.ResponseWriter, r *http.Request, m *member) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxReceipt+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	if len(body) > maxReceipt {
		writeError(w, http.StatusRequestEntityTooLarge, "error.too_large")
		return
	}
	lines, err := pdfLines(body)
	var rc *receipt
	if err == nil {
		rc, err = parseReceipt(lines)
	}
	if err != nil || len(rc.Lines) == 0 || rc.At.IsZero() {
		writeError(w, http.StatusUnprocessableEntity, "error.not_a_receipt")
		return
	}
	id, err := a.importReceipt(r.Context(), m, rc)
	answer(w, err, func() { writeJSON(w, http.StatusCreated, map[string]string{"id": id}) })
}

func (a *app) importReceipt(ctx context.Context, m *member, rc *receipt) (string, error) {
	day := rc.At.Format(time.DateOnly)
	// The same receipt sent again is the one the household has.
	var known string
	err := a.db.QueryRow(ctx, `
		SELECT r.id::text FROM receipts r JOIN households h ON h.id = r.household_id
		WHERE r.chain = $1 AND r.at = $2::timestamp AT TIME ZONE h.time_zone AND r.total = $3 AND jsonb_array_length(r.lines) = $4 LIMIT 1`,
		rc.Chain, rc.At.Format("2006-01-02 15:04"), rc.Total, len(rc.Lines)).Scan(&known)
	if err == nil {
		return known, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	// The store is the household's of the chain's name, "Coop City" for Coop; the member can choose another.
	var store *string
	if err := a.db.QueryRow(ctx, "SELECT id::text FROM stores WHERE strpos(lower(name), lower($1)) > 0 ORDER BY position LIMIT 1", rc.Chain).Scan(&store); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	// The candidates are what was checked off at that store that day, and for a line none of them fits every product:
	// what was bought without being on the list.
	rows, _ := a.db.Query(ctx, `
		SELECT DISTINCT p.id::text, p.name FROM trips t CROSS JOIN jsonb_array_elements(t.items) AS i
		JOIN products p ON p.id = (i->>'product_id')::uuid
		JOIN households h ON h.id = t.household_id
		WHERE t.store_id = $1::uuid AND (t.at AT TIME ZONE h.time_zone)::date = $2::date`, store, day)
	bought, err := pgx.CollectRows(rows, pgx.RowToStructByPos[candidate])
	if err != nil {
		return "", err
	}
	rows, _ = a.db.Query(ctx, "SELECT id::text, name FROM products")
	candidates, err := pgx.CollectRows(rows, pgx.RowToStructByPos[candidate])
	if err != nil {
		return "", err
	}
	remembered := map[string]*string{}
	rows, _ = a.db.Query(ctx, "SELECT lower(text), product_id::text FROM receipt_matches")
	var text string
	var product *string
	if _, err := pgx.ForEachRow(rows, []any{&text, &product}, func() error { remembered[text] = product; return nil }); err != nil {
		return "", err
	}

	by := func(s string) *string { return &s }
	lines := make([]storedLine, len(rc.Lines))
	var open []int
	for i, l := range rc.Lines {
		lines[i] = storedLine{receiptLine: l}
		if p, ok := remembered[strings.ToLower(l.Text)]; ok {
			lines[i].ProductID, lines[i].By, lines[i].Ignored = p, by("memory"), p == nil
		} else if id := cmp.Or(matchName(l.Text, bought), matchName(l.Text, candidates)); id != "" {
			lines[i].ProductID, lines[i].By = &id, by("name")
		} else {
			open = append(open, i)
		}
	}
	// What neither memory nor names match goes to the language model, if one is set up.
	if a.llm != nil && len(open) > 0 {
		texts := make([]string, len(open))
		for i, n := range open {
			texts[i] = lines[n].Text
		}
		matches, err := a.llm.match(ctx, rc.Chain, texts, candidates)
		if err != nil {
			log.Printf("matching receipt lines with the language model: %v", err)
		}
		for i, id := range matches {
			lines[open[i]].ProductID, lines[open[i]].By = &id, by("llm")
		}
	}

	var id string
	err = a.write(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			INSERT INTO receipts (store_id, chain, at, total, currency, lines, created_by)
			SELECT $1::uuid, $2, $3::timestamp AT TIME ZONE time_zone, $4, $5, $6, $7 FROM households WHERE id = current_household()
			RETURNING id::text`, store, rc.Chain, rc.At.Format("2006-01-02 15:04"), rc.Total, rc.Currency, lines, m.ID).Scan(&id)
	})
	return id, err
}
