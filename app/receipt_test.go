package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// makePDF writes a one-page PDF with each line of text on a line of its own, as the receipts of the chains' apps are.
func makePDF(lines []string) []byte {
	var content strings.Builder
	content.WriteString("BT /F1 10 Tf 40 800 Td 12 TL\n")
	for _, l := range lines {
		escaped := strings.NewReplacer(`\`, `\\`, "(", `\(`, ")", `\)`).Replace(l)
		fmt.Fprintf(&content, "(%s) Tj T*\n", latin1(escaped))
	}
	content.WriteString("ET")
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", content.Len(), content.String()),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
	}
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects))
	for i, o := range objects {
		offsets[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
	for _, off := range offsets {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return b.Bytes()
}

// latin1 is s in the encoding of the PDF's font, so that umlauts survive.
func latin1(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r < 256 {
			b.WriteByte(byte(r))
		} else {
			b.WriteByte('?')
		}
	}
	return b.String()
}

func TestPDFLines(t *testing.T) {
	want := []string{"Artikelbezeichnung Menge Preis Gespart Total #", "Rüebli 0.512 1.95 1.00 1", "Total CHF 1.00"}
	got, err := pdfLines(makePDF(want))
	if err != nil || strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("%q (%v)", got, err)
	}
}

// Made-up receipts in the layout of each chain's app.
var (
	migrosReceipt = []string{
		"GENOSSENSCHAFT MIGROS BEISPIEL", "MM Musterhausen", "Artikelbezeichnung Menge Preis Gespart Total #",
		"Rispentomaten 0.412 4.50 1.85 1", "Gurke 2 1.00 2.00 1", "MBud Hackfl. Rind 500g 1 7.50 2.50 5.00 1",
		"Peterli glatt 1 1.60 1.60 1", "Zwischentotal 10.45", "Total CHF 10.45", "BUCHUNG Visa", "02.12.2026 18:05",
	}
	coopReceipt = []string{
		"Musterhausen", "03.12.26 09:12 01234 00999999 020 0000001", "Artikel Menge Preis Aktion Total Zusatz",
		"Prix Garantie Zitronen St 1.0 0.50 0.50 0 A", "Naturaplan Bio Rüebli 1kg 2.0 2.95 1.95 3.90 0 A",
		"Clementinen lose 0.812 3.95 3.20 0 A", "Total CHF 7.60", "COOP GENOSSENSCHAFT, CHE-000.000.000 MWST",
	}
	kauflandReceipt = []string{
		"Kaufland - Musterweg 1", "Preis EUR", "Mineral Classic 3,99 A", "Pfandartikel 2,40 A", "Joghurt Natur",
		"2 * 0,79 1,58 B", "K.RahmRosenk. 1,99 B", "Skyr Natur 1,99 B", "K Card XTRA Rabatt -0,50", "WS Hüftsteak 0,206 kg 4,01 B",
		"Sie sparen 11% oder 0,52 EUR!", "Summe 13,46", "Datum 04.12.26 17:30 Uhr",
	}
)

func TestParseReceipts(t *testing.T) {
	for _, tt := range []struct {
		lines             []string
		chain, at, lines2 string
		total             float64
	}{
		{migrosReceipt, "Migros", "2026-12-02 18:05", "Rispentomaten 0.412 kg 1.85|Gurke 2 2.00|MBud Hackfl. Rind 500g 1 5.00|Peterli glatt 1 1.60", 10.45},
		{coopReceipt, "Coop", "2026-12-03 09:12", "Prix Garantie Zitronen St 1 0.50|Naturaplan Bio Rüebli 1kg 2 3.90|Clementinen lose 0.812 kg 3.20", 7.60},
		// The deposit is no article; the card discount lowers the line above it.
		{kauflandReceipt, "Kaufland", "2026-12-04 17:30", "Mineral Classic 1 3.99|Joghurt Natur 2 1.58|K.RahmRosenk. 1 1.99|Skyr Natur 1 1.49|WS Hüftsteak 0.206 kg 4.01", 13.46},
	} {
		r, err := parseReceipt(tt.lines)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, l := range r.Lines {
			kg := ""
			if l.Weighed {
				kg = " kg"
			}
			got = append(got, fmt.Sprintf("%s %g%s %.2f", l.Text, l.Quantity, kg, l.Total))
		}
		if r.Chain != tt.chain || r.At.Format("2006-01-02 15:04") != tt.at || r.Total != tt.total || strings.Join(got, "|") != tt.lines2 {
			t.Errorf("%s: %s %s %.2f\n%s", tt.chain, r.Chain, r.At, r.Total, strings.Join(got, "|"))
		}
	}
	if _, err := parseReceipt([]string{"Kontoauszug", "Saldo 12.00"}); err == nil {
		t.Error("a bank statement read as a receipt")
	}
}

func TestMatchName(t *testing.T) {
	c := func(names ...string) []candidate {
		var cs []candidate
		for _, n := range names {
			cs = append(cs, candidate{n, n})
		}
		return cs
	}
	for _, tt := range []struct {
		line       string
		candidates []candidate
		want       string
	}{
		{"Gurke 2", c("Gurke", "Tomaten"), "Gurke"},
		{"Prix Garantie Zitronen St", c("Zitrone"), "Zitrone"},                // the plural
		{"Rispentomaten", c("Tomaten", "Gurke"), "Tomaten"},                   // a compound's end
		{"Rispentomaten", c("Tomaten", "Cherrytomaten"), ""},                  // ends like another candidate
		{"K.RahmRosenk.", c("Rosenkohl"), "Rosenkohl"},                        // abbreviated, with a dot
		{"Triosalat", c("Salatsauce"), ""},                                    // no dot, no abbreviation
		{"Planted Kebab 175G", c("Planted", "Kebab"), ""},                     // two fit
		{"Zwiebeln rot 1kg", c("Zwiebeln", "Zwiebeln rot"), "Zwiebeln rot"},   // one contains the other
		{"Betty Bossi Nüsslisalat", c("Salat", "Nüsslisalat"), "Nüsslisalat"}, // whole words first
		{"Peterli glatt", c("Petersilie"), ""},
	} {
		if got := matchName(tt.line, tt.candidates); got != tt.want {
			t.Errorf("matchName(%q) = %q, want %q", tt.line, got, tt.want)
		}
	}
}

func TestReceipts(t *testing.T) {
	a := newTestApp(t)
	h := a.routes()
	anna := loginAs(t, a, "Anna", true)
	muster := newHousehold(t, h, anna, "Muster", "Anna")
	annas := phone{t, h, muster, anna}
	cat := annas.pull(-1).Categories[0].ID
	migros, tomaten, gurke, hack, petersilie := newUUID(), newUUID(), newUUID(), newUUID(), newUUID()
	product := func(id, name string) op {
		return set("products", id, 1, map[string]any{"name": name, "category_id": cat, "store_ids": []string{}})
	}
	annas.send(
		set("stores", migros, 1, map[string]any{"name": "Migros City", "position": 1, "category_order": []string{}}),
		product(tomaten, "Tomaten"), product(gurke, "Gurke"), product(hack, "Hackfleisch"), product(petersilie, "Petersilie"),
		// The trip that day: these were checked off at Migros. The minced meat was bought without being on the list.
		set("trips", newUUID(), 1, map[string]any{"store_id": migros, "at": "2026-12-02T16:30:00Z", "items": []map[string]any{
			{"product_id": tomaten}, {"product_id": gurke}, {"product_id": petersilie}}}),
		// Remembered from an earlier receipt.
		set("receipt_matches", newUUID(), 1, map[string]any{"text": "gurke", "product_id": gurke}),
	)

	// The language model gets the lines nothing else matched, with the household's products, and knows that Peterli is
	// parsley. A product number it makes up is left out.
	var asked []string
	llmServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Model    string
			Messages []struct{ Content string }
		}
		json.NewDecoder(r.Body).Decode(&req)
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer secret" || req.Model != "small" {
			http.Error(w, "wrong request", http.StatusBadRequest)
			return
		}
		asked = append(asked, req.Messages[1].Content)
		var in struct {
			Products []struct {
				N    int
				Text string
			}
		}
		json.Unmarshal([]byte(req.Messages[1].Content), &in)
		parsley := 0
		for _, p := range in.Products {
			if p.Text == "Petersilie" {
				parsley = p.N
			}
		}
		fmt.Fprintf(w, `{"choices": [{"message": {"content": "Here you go:\n`+"```json"+`\n{\"matches\": [{\"line\": 1, \"product\": %d}, {\"line\": 1, \"product\": 99}]}\n`+"```"+`"}}]}`, parsley)
	}))
	defer llmServer.Close()
	a.llm = &llm{url: llmServer.URL + "/v1", key: "secret", model: "small"}

	resp := send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", string(makePDF(migrosReceipt)), anna)
	expect(t, resp, http.StatusCreated, `"id"`)
	d := decode[struct {
		Receipts []struct {
			ID      string
			StoreID *string `json:"store_id"`
			Chain   string
			At      string
			Total   float64
			State   string
			Lines   []struct {
				Text      string
				ProductID *string `json:"product_id"`
				By        *string
			}
		}
	}](t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/changes", muster), "", anna))
	if len(d.Receipts) != 1 {
		t.Fatalf("receipts: %+v", d.Receipts)
	}
	rc := d.Receipts[0]
	if *rc.StoreID != migros || rc.Chain != "Migros" || rc.Total != 10.45 || rc.State != "review" || !strings.HasPrefix(rc.At, "2026-12-02T17:05:00") {
		t.Errorf("receipt: %+v", rc)
	}
	got := map[string]string{}
	for _, l := range rc.Lines {
		if l.ProductID != nil {
			got[l.Text] = *l.By + " " + *l.ProductID
		} else {
			got[l.Text] = "open"
		}
	}
	want := map[string]string{"Rispentomaten": "name " + tomaten, "Gurke": "memory " + gurke, "MBud Hackfl. Rind 500g": "name " + hack, "Peterli glatt": "llm " + petersilie}
	for text, w := range want {
		if got[text] != w {
			t.Errorf("%s: %s, want %s", text, got[text], w)
		}
	}
	if len(asked) != 1 || !strings.Contains(asked[0], `"lines":[{"n":1,"text":"Peterli glatt"}]`) || !strings.Contains(asked[0], "Petersilie") {
		t.Errorf("asked the model: %v", asked)
	}

	// A file that is no receipt is refused.
	expect(t, send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", string(makePDF([]string{"Kontoauszug"})), anna),
		http.StatusUnprocessableEntity, `"error.not_a_receipt"`)
	expect(t, send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", "not a pdf", anna),
		http.StatusUnprocessableEntity, `"error.not_a_receipt"`)
	expect(t, send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", strings.Repeat(" ", maxReceipt+1), anna),
		http.StatusRequestEntityTooLarge, `"error.too_large"`)

	// Once a member confirmed "Peterli glatt" as parsley, the next receipt knows it, without the model.
	annas.send(set("receipt_matches", newUUID(), 2, map[string]any{"text": "peterli glatt", "product_id": petersilie}),
		set("receipts", rc.ID, 2, map[string]any{"state": "done"}))
	// The same line confirmed again, as a receipt with it twice does, stands for the match that is there.
	annas.send(set("receipt_matches", newUUID(), 3, map[string]any{"text": "Peterli glatt", "product_id": petersilie}))
	a.llm = nil
	// The same receipt sent again is the one the household has; the next day's is a new one.
	if again := decode[struct{ ID string }](t, send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", string(makePDF(migrosReceipt)), anna)).ID; again != rc.ID {
		t.Errorf("the same receipt sent twice became %s, want %s", again, rc.ID)
	}
	later := append(slices.Clone(migrosReceipt[:len(migrosReceipt)-1]), "03.12.2026 18:05")
	next := decode[struct{ ID string }](t, send(t, h, "POST", fmt.Sprintf("/api/households/%d/receipts", muster), "application/pdf", string(makePDF(later)), anna)).ID
	d = decode[struct {
		Receipts []struct {
			ID      string
			StoreID *string `json:"store_id"`
			Chain   string
			At      string
			Total   float64
			State   string
			Lines   []struct {
				Text      string
				ProductID *string `json:"product_id"`
				By        *string
			}
		}
	}](t, requestJSON(t, h, "GET", fmt.Sprintf("/api/households/%d/changes", muster), "", anna))
	for _, r := range d.Receipts {
		if r.ID != next {
			continue
		}
		for _, l := range r.Lines {
			if l.Text == "Peterli glatt" && (l.By == nil || *l.By != "memory" || *l.ProductID != petersilie) {
				t.Errorf("the remembered match was not used: %+v", l)
			}
		}
	}
}
