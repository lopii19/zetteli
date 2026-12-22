package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// defaultCategories are the categories a new household starts with, in the language of whoever creates it. The app
// shows them in each member's language, from its own copy in app/static/model.js.
var defaultCategories = map[string][]string{
	"de": {"Obst & Gemüse", "Brot & Backwaren", "Milchprodukte & Eier", "Fleisch & Fisch", "Vorrat", "Tiefkühl", "Getränke", "Süsses & Snacks", "Drogerie", "Haushalt"},
	"en": {"Fruit & vegetables", "Bread & bakery", "Dairy & eggs", "Meat & fish", "Pantry", "Frozen", "Drinks", "Sweets & snacks", "Toiletries", "Household"},
	"pt": {"Fruta e legumes", "Pão e pastelaria", "Laticínios e ovos", "Carne e peixe", "Despensa", "Congelados", "Bebidas", "Doces e snacks", "Higiene", "Casa"},
}

// standardVAT are the default categories whose goods carry the standard VAT rate; food carries the reduced one.
var standardVAT = []string{"Drogerie", "Haushalt", "Toiletries", "Household", "Higiene", "Casa"}

// stapleCategories are the default categories whose goods are usually at home.
var stapleCategories = []string{"Vorrat", "Pantry", "Despensa"}

func addDefaultCategories(ctx context.Context, tx pgx.Tx, household int64, lang string) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO categories (household_id, name, position, vat_rate, staple)
		SELECT $1, name, ord, CASE WHEN name = ANY($3) THEN 'standard' ELSE 'reduced' END, name = ANY($4)
		FROM unnest($2::text[]) WITH ORDINALITY AS c(name, ord)`,
		household, defaultCategories[lang], standardVAT, stapleCategories)
	return err
}

// entity is what phones may change of one kind of row: its fields with their Postgres types, the fields that refer
// to other entities, and its natural key, which a row two phones created offline has twice.
type entity struct {
	table  string
	admin  bool
	key    string
	fields map[string]string
	refs   map[string]string
	// actor is the field that names who made the change: the server's to set, not the phone's.
	actor string
	// readOnly entities are the server's: it writes them from what it fetches.
	readOnly bool
	// detaching are the fields whose change makes a row the server fetched the household's own: a recipe edited on a
	// phone is no longer refreshed from its site, while one whose note or folder changed still is.
	detaching []string
}

var entities = map[string]entity{
	"stores": {
		table: "stores", admin: true, key: "name",
		fields: map[string]string{"name": "text", "position": "int", "category_order": "uuid[]", "hidden_categories": "uuid[]", "currency": "text",
			"vat_refund": "boolean", "vat_reduced": "numeric", "vat_standard": "numeric", "vat_minimum": "numeric", "prices": "boolean"},
		refs: map[string]string{"category_order": "categories", "hidden_categories": "categories"},
	},
	"categories": {
		table: "categories", admin: true, key: "name",
		fields: map[string]string{"name": "text", "position": "int", "vat_rate": "text", "staple": "boolean", "store_id": "uuid"},
		refs:   map[string]string{"store_id": "stores"},
	},
	"products": {
		table: "products", key: "name",
		fields: map[string]string{"name": "text", "category_id": "uuid", "store_ids": "uuid[]", "package_amount": "numeric", "package_unit": "text",
			"vat_rate": "text", "staple": "boolean", "piece_grams": "numeric", "loose": "boolean"},
		refs: map[string]string{"category_id": "categories", "store_ids": "stores"},
	},
	"units": {
		table: "units", key: "name",
		fields: map[string]string{"name": "text", "package_amount": "numeric", "package_unit": "text"},
	},
	"items": {
		table: "list_items", key: "product_id",
		// checked_by is not the phone's to say: it is whoever sent checked_at.
		fields: map[string]string{"product_id": "uuid", "amount": "numeric", "unit": "text", "note": "text", "checked_at": "timestamptz",
			"checked_by": "bigint", "checked_store_id": "uuid", "plan": "jsonb"},
		refs:  map[string]string{"product_id": "products", "checked_store_id": "stores"},
		actor: "checked_by",
	},
	"prices": {
		table: "prices",
		fields: map[string]string{"product_id": "uuid", "store_id": "uuid", "price": "numeric", "package_amount": "numeric", "package_unit": "text",
			"source": "text", "at": "timestamptz", "created_by": "bigint"},
		refs:  map[string]string{"product_id": "products", "store_id": "stores"},
		actor: "created_by",
	},
	"trips": {
		table:  "trips",
		fields: map[string]string{"store_id": "uuid", "at": "timestamptz", "by": "bigint", "items": "jsonb"},
		refs:   map[string]string{"store_id": "stores"},
		actor:  "by",
	},
	"sources": {
		table: "recipe_sources", readOnly: true,
	},
	"folders": {
		table: "recipe_folders", key: "name",
		fields: map[string]string{"name": "text"},
	},
	"recipes": {
		table: "recipes",
		fields: map[string]string{"name": "text", "yield": "text", "portions": "numeric", "minutes": "int", "ingredients": "text[]", "steps": "text[]",
			"nutrition": "jsonb", "note": "text", "folder_id": "uuid"},
		refs:      map[string]string{"folder_id": "folders"},
		detaching: []string{"name", "yield", "portions", "minutes", "nutrition", "ingredients", "steps"},
	},
	"plan_entries": {
		table: "plan_entries",
		fields: map[string]string{"recipe_id": "uuid", "url": "text", "text": "text", "state": "text", "date": "date", "portions": "numeric", "added": "int", "note": "text",
			"added_by": "bigint"},
		refs:  map[string]string{"recipe_id": "recipes"},
		actor: "added_by",
	},
	"cooked": {
		table:  "cooked",
		fields: map[string]string{"recipe_id": "uuid", "name": "text", "date": "date"},
		refs:   map[string]string{"recipe_id": "recipes"},
	},
	"receipts": {
		table:  "receipts",
		fields: map[string]string{"store_id": "uuid", "lines": "jsonb", "state": "text"},
		refs:   map[string]string{"store_id": "stores"},
	},
	"receipt_matches": {
		table: "receipt_matches", key: "text",
		fields: map[string]string{"text": "text", "product_id": "uuid"},
		refs:   map[string]string{"product_id": "products"},
	},
	"ingredient_mappings": {
		table: "ingredient_mappings", key: "name",
		fields: map[string]string{"name": "text", "product_id": "uuid"},
		refs:   map[string]string{"product_id": "products"},
	},
}

// operation is one change a phone made: fields of an entity set, or the entity deleted, at a time by the phone's
// clock in milliseconds. Its ID is the phone's, so one sent twice is applied once.
type operation struct {
	ID       string                     `json:"id"`
	Entity   string                     `json:"entity"`
	EntityID string                     `json:"entity_id"`
	At       int64                      `json:"at"`
	Fields   map[string]json.RawMessage `json:"fields"`
	Delete   bool                       `json:"delete"`
}

var errAdminsOnly = errors.New("admins only")

// errGone refuses a change to what another phone deleted: the phone that made it says so, instead of the change
// going nowhere without a word.
var errGone = errors.New("gone")

// syncTx applies operations to the household of its transaction, which holds the lock on the household's row.
type syncTx struct {
	ctx     context.Context
	tx      pgx.Tx
	member  *member
	aliases map[string]string // entity + ID → the ID it stands for
}

// ops applies a phone's operations in order. Each one stands alone: a refused one is answered with its reason, its
// entity is sent back as it is, and the rest apply.
func (a *app) ops(w http.ResponseWriter, r *http.Request, m *member) {
	var in struct {
		Ops []operation `json:"ops"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	type refusal struct {
		ID    string `json:"id"`
		Error string `json:"error"`
	}
	refused := []refusal{}
	var seq int64
	err := pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		s := &syncTx{ctx: r.Context(), tx: tx, member: m, aliases: map[string]string{}}
		if err := tx.QueryRow(s.ctx, "SELECT seq FROM households WHERE id = current_household() FOR UPDATE").Scan(&seq); err != nil {
			return err
		}
		rows, _ := tx.Query(s.ctx, "SELECT entity || from_id, to_id::text FROM aliases")
		var from, to string
		if _, err := pgx.ForEachRow(rows, []any{&from, &to}, func() error { s.aliases[from] = to; return nil }); err != nil {
			return err
		}
		for _, o := range in.Ops {
			if !isUUID(o.ID) {
				refused = append(refused, refusal{o.ID, "error.invalid"})
				continue
			}
			tag, err := tx.Exec(s.ctx, "INSERT INTO applied_ops (id) VALUES ($1) ON CONFLICT DO NOTHING", o.ID)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				continue
			}
			if key, err := s.applyAlone(o); err != nil {
				return err
			} else if key != "" {
				refused = append(refused, refusal{o.ID, key})
			}
		}
		return tx.QueryRow(s.ctx, "SELECT seq FROM households WHERE id = current_household()").Scan(&seq)
	})
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"seq": seq, "refused": refused})
}

// applyAlone applies an operation in a savepoint. When it is refused, the savepoint is undone, its entity is logged
// as changed, so that phones get it back as it is, and the reason is returned.
func (s *syncTx) applyAlone(o operation) (string, error) {
	sp, err := s.tx.Begin(s.ctx)
	if err != nil {
		return "", err
	}
	refused := s.apply(sp, o)
	if refused == nil {
		return "", sp.Commit(s.ctx)
	}
	if err := sp.Rollback(s.ctx); err != nil {
		return "", err
	}
	if errors.Is(refused, errGone) {
		return "error.gone", nil
	}
	key, ok := inputError(refused)
	pg := (*pgconn.PgError)(nil)
	switch {
	case o.Delete && errors.As(refused, &pg) && pg.Code == "23503":
		key = "error.in_use"
	case errors.Is(refused, errAdminsOnly):
		key, ok = "error.admins_only", true
	case errors.As(refused, &pg) && strings.HasPrefix(pg.Code, "42"):
		// A mistake in the server's SQL for one kind of operation fails every time: failing the batch would hold back
		// everything the phone sends after it, for good.
		log.Printf("operation %s on %s refused: %v", o.ID, o.Entity, refused)
		key, ok = "error.invalid", true
	case errors.Is(refused, errNoMatch):
		key, ok = "error.invalid", true
	}
	if !ok {
		return "", refused
	}
	if _, known := entities[o.Entity]; known {
		if id, err := s.resolve(o.Entity, o.EntityID); err == nil {
			return key, s.touch(s.tx, o.Entity, id, false)
		}
	}
	return key, nil
}

func (s *syncTx) resolve(entity, id string) (string, error) {
	if !isUUID(id) {
		return "", errNoMatch
	}
	if to, ok := s.aliases[entity+id]; ok {
		return to, nil
	}
	return id, nil
}

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
		} else if !strings.ContainsRune("0123456789abcdefABCDEF", c) {
			return false
		}
	}
	return true
}

func (s *syncTx) apply(tx pgx.Tx, o operation) error {
	e, ok := entities[o.Entity]
	if !ok {
		return errNoMatch
	}
	if e.readOnly {
		return errNoMatch
	}
	if e.admin && s.member.Role != "admin" {
		return errAdminsOnly
	}
	id, err := s.resolve(o.Entity, o.EntityID)
	if err != nil {
		return err
	}
	var deleted bool
	if err := tx.QueryRow(s.ctx, "SELECT deleted FROM changes WHERE entity = $1 AND entity_id = $2", o.Entity, id).Scan(&deleted); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if deleted && !o.Delete {
		return errGone
	}
	if deleted {
		return nil
	}
	if o.Delete {
		return s.delete(tx, o.Entity, id)
	}
	fields, err := s.fields(e, o)
	if err != nil {
		return err
	}
	// A phone's clock ahead of the server's would win every conflict until the server's caught up.
	at := min(o.At, time.Now().UnixMilli())
	var exists bool
	if err := tx.QueryRow(s.ctx, "SELECT EXISTS (SELECT FROM "+e.table+" WHERE id = $1)", id).Scan(&exists); err != nil {
		return err
	}
	// Who added a plan entry is who created it, not who changed it since.
	if exists && e.actor == "added_by" {
		delete(fields, e.actor)
	}
	if !exists {
		existing, err := s.insert(tx, o.Entity, e, id, fields, at)
		if err != nil {
			return err
		}
		if existing == "" {
			return nil
		}
		// Another phone created the same row: this ID stands for that one from now on.
		if _, err := tx.Exec(s.ctx, "INSERT INTO aliases (entity, from_id, to_id) VALUES ($1, $2, $3)", o.Entity, id, existing); err != nil {
			return err
		}
		s.aliases[o.Entity+id] = existing
		if err := s.touch(tx, o.Entity, id, true); err != nil {
			return err
		}
		id = existing
	}
	return s.update(tx, e, id, fields, at)
}

// fields are an operation's fields as JSON, with the IDs they refer to resolved and checked_by set to the member.
func (s *syncTx) fields(e entity, o operation) (map[string]json.RawMessage, error) {
	fields := map[string]json.RawMessage{}
	for name, value := range o.Fields {
		if _, ok := e.fields[name]; !ok {
			return nil, errNoMatch
		}
		if name == e.actor {
			continue
		}
		if target, ok := e.refs[name]; ok {
			var err error
			if value, err = s.resolveJSON(target, value); err != nil {
				return nil, err
			}
		}
		fields[name] = value
	}
	me := json.RawMessage(strconv.FormatInt(s.member.ID, 10))
	switch checked, ok := fields["checked_at"]; {
	case e.actor == "checked_by" && ok && string(checked) == "null":
		fields["checked_by"] = json.RawMessage("null")
	case e.actor == "checked_by" && ok, e.actor != "" && e.actor != "checked_by":
		fields[e.actor] = me
	}
	return fields, nil
}

// resolveJSON resolves the ID, or the list of IDs, in value.
func (s *syncTx) resolveJSON(entity string, value json.RawMessage) (json.RawMessage, error) {
	var one *string
	if json.Unmarshal(value, &one) == nil {
		if one == nil {
			return value, nil
		}
		id, err := s.resolve(entity, *one)
		if err != nil {
			return nil, err
		}
		return json.Marshal(id)
	}
	var list []string
	if err := json.Unmarshal(value, &list); err != nil {
		return nil, errNoMatch
	}
	for i := range list {
		var err error
		if list[i], err = s.resolve(entity, list[i]); err != nil {
			return nil, err
		}
	}
	return json.Marshal(list)
}

// cast is the SQL that turns parameter n, a JSON value, into a column of type typ.
func cast(n int, typ string) string {
	switch typ {
	case "uuid[]", "text[]":
		return fmt.Sprintf("ARRAY(SELECT jsonb_array_elements_text($%d::jsonb))::%s", n, typ)
	case "jsonb":
		return fmt.Sprintf("$%d::jsonb", n)
	}
	return fmt.Sprintf("($%d::jsonb #>> '{}')::%s", n, typ)
}

// insert creates the row. When the row's natural key is another row's, it creates nothing and returns that row's ID.
func (s *syncTx) insert(tx pgx.Tx, name string, e entity, id string, fields map[string]json.RawMessage, at int64) (string, error) {
	names := slices.Sorted(maps.Keys(fields))
	columns, values, args := []string{"id", "versions"}, []string{"$1", "$2"}, []any{id, versionsOf(names, at)}
	for _, f := range names {
		args = append(args, string(fields[f]))
		columns = append(columns, f)
		values = append(values, cast(len(args), e.fields[f]))
	}
	sp, err := tx.Begin(s.ctx)
	if err != nil {
		return "", err
	}
	_, err = sp.Exec(s.ctx, fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)", e.table, strings.Join(columns, ", "), strings.Join(values, ", ")), args...)
	if pg := (*pgconn.PgError)(nil); errors.As(err, &pg) && pg.Code == "23505" && fields[e.key] != nil {
		if err := sp.Rollback(s.ctx); err != nil {
			return "", err
		}
		keySQL := e.key + " = " + cast(1, e.fields[e.key])
		if e.fields[e.key] == "text" {
			keySQL = "lower(" + e.key + ") = lower(" + cast(1, "text") + ")"
		}
		keyArgs := []any{string(fields[e.key])}
		// A category's name is its own within its store, or among the household's.
		if name == "categories" {
			keySQL += " AND store_id IS NOT DISTINCT FROM " + cast(2, "uuid")
			keyArgs = append(keyArgs, cmp.Or(string(fields["store_id"]), "null"))
		}
		var existing string
		err := tx.QueryRow(s.ctx, "SELECT id FROM "+e.table+" WHERE "+keySQL, keyArgs...).Scan(&existing)
		return existing, err
	}
	if err != nil {
		sp.Rollback(s.ctx)
		return "", err
	}
	if err := sp.Commit(s.ctx); err != nil {
		return "", err
	}
	// The usual products come first when adding.
	if name == "items" {
		_, err = tx.Exec(s.ctx, "UPDATE products SET added = added + 1 WHERE id = (SELECT product_id FROM list_items WHERE id = $1)", id)
	}
	return "", err
}

func versionsOf(fields []string, at int64) string {
	v := map[string]int64{}
	for _, f := range fields {
		v[f] = at
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// update sets each field whose last write is older than at.
func (s *syncTx) update(tx pgx.Tx, e entity, id string, fields map[string]json.RawMessage, at int64) error {
	names := slices.Sorted(maps.Keys(fields))
	args := []any{id, at, names}
	var sets []string
	for _, f := range names {
		args = append(args, string(fields[f]))
		sets = append(sets, fmt.Sprintf("%s = CASE WHEN coalesce((versions->>'%s')::bigint, 0) <= $2 THEN %s ELSE %s END", f, f, cast(len(args), e.fields[f]), f))
	}
	if slices.ContainsFunc(names, func(f string) bool { return slices.Contains(e.detaching, f) }) {
		sets = append(sets, "edited = true")
	}
	sets = append(sets, `versions = versions || coalesce((SELECT jsonb_object_agg(f, $2::bigint) FROM unnest($3::text[]) AS f
	                                                         WHERE coalesce((versions->>f)::bigint, 0) <= $2), '{}')`)
	_, err := tx.Exec(s.ctx, fmt.Sprintf("UPDATE %s SET %s WHERE id = $1", e.table, strings.Join(sets, ", ")), args...)
	return err
}

// delete deletes the row. What refers to it goes or lets go of it by its foreign key.
func (s *syncTx) delete(tx pgx.Tx, name, id string) error {
	switch name {
	case "recipes":
		// A source's recipe is remembered as removed, so that reading its site again does not bring it back.
		if _, err := tx.Exec(s.ctx, `INSERT INTO removed_recipes (source_id, url) SELECT source_id, url FROM recipes
			WHERE id = $1 AND source_id IS NOT NULL ON CONFLICT DO NOTHING`, id); err != nil {
			return err
		}
		if n, err := removeRecipes(s.ctx, tx, "id = $1", id); err != nil || n == 0 {
			return cmp.Or(err, errNoMatch)
		}
		return nil
	case "stores":
		if _, err := tx.Exec(s.ctx, "UPDATE products SET store_ids = array_remove(store_ids, $1) WHERE $1 = ANY(store_ids)", id); err != nil {
			return err
		}
		// The store's aisles stay as the household's categories, and one with a category's name goes into that one.
		if _, err := tx.Exec(s.ctx, `UPDATE products p SET category_id = c.id FROM categories a JOIN categories c
			ON c.household_id = a.household_id AND c.store_id IS NULL AND lower(c.name) = lower(a.name)
			WHERE a.store_id = $1 AND p.category_id = a.id`, id); err != nil {
			return err
		}
		if _, err := tx.Exec(s.ctx, `DELETE FROM categories a USING categories c
			WHERE a.store_id = $1 AND c.household_id = a.household_id AND c.store_id IS NULL AND lower(c.name) = lower(a.name)`, id); err != nil {
			return err
		}
	}
	_, err := tx.Exec(s.ctx, "DELETE FROM "+entities[name].table+" WHERE id = $1", id)
	return err
}

// touch logs a change of an entity no row was written for: one refused, or an ID that stands for another row.
func (s *syncTx) touch(tx pgx.Tx, entity, id string, deleted bool) error {
	_, err := tx.Exec(s.ctx, "SELECT touch(current_household(), $1, $2, $3)", entity, id, deleted)
	return err
}

// changes answers a phone with what changed since the number it has: the rows as they are now, and the IDs of those
// gone. A phone without a copy asks without a number and gets all of it, as does one with a number the household
// hasn't reached, such as after the database was restored, and one whose copy is of a household created anew, such as
// after the database was seeded again: its numbers and IDs are of another household. The household's creation time
// tells them apart.
func (a *app) changes(w http.ResponseWriter, r *http.Request, m *member) {
	since, err := strconv.ParseInt(cmp.Or(r.URL.Query().Get("since"), "0"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return
	}
	type gone struct {
		Entity string `json:"entity"`
		ID     string `json:"id"`
	}
	out := map[string]any{}
	err = pgx.BeginTxFunc(r.Context(), a.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		ctx := r.Context()
		var seq, created int64
		if err := tx.QueryRow(ctx, "SELECT seq, (extract(epoch FROM created_at) * 1000000)::bigint FROM households WHERE id = current_household()").Scan(&seq, &created); err != nil {
			return err
		}
		full := !r.URL.Query().Has("since") || since > seq || r.URL.Query().Get("created") != strconv.FormatInt(created, 10)
		out["seq"], out["full"], out["created"] = seq, full, created
		changed := map[string][]string{}
		deleted := []gone{}
		if !full {
			rows, _ := tx.Query(ctx, "SELECT entity, entity_id::text, deleted FROM changes WHERE seq > $1", since)
			var entity, id string
			var isDeleted bool
			if _, err := pgx.ForEachRow(rows, []any{&entity, &id, &isDeleted}, func() error {
				if isDeleted {
					deleted = append(deleted, gone{entity, id})
				} else {
					changed[entity] = append(changed[entity], id)
				}
				return nil
			}); err != nil {
				return err
			}
		}
		for name, e := range entities {
			var filter []string
			if !full {
				filter = changed[name]
				if filter == nil {
					out[name] = []any{}
					continue
				}
			}
			var list []json.RawMessage
			rows, _ := tx.Query(ctx, "SELECT to_jsonb(t) - 'household_id' - 'versions', id::text FROM "+e.table+" t WHERE $1::uuid[] IS NULL OR id = ANY($1)", filter)
			var row json.RawMessage
			var id string
			found := map[string]bool{}
			if _, err := pgx.ForEachRow(rows, []any{&row, &id}, func() error {
				list = append(list, slices.Clone(row))
				found[id] = true
				return nil
			}); err != nil {
				return err
			}
			// A row logged as changed that isn't there was refused when it was created.
			for _, id := range filter {
				if !found[id] {
					deleted = append(deleted, gone{name, id})
				}
			}
			if list == nil {
				list = []json.RawMessage{}
			}
			out[name] = list
		}
		out["deleted"] = deleted
		// The rates change without the household: a phone gets them with every answer.
		rows, _ := tx.Query(ctx, `
			SELECT r.currency, r.rate::text, r.date::text FROM exchange_rates r JOIN households h ON h.currency = r.quote
			WHERE h.id = current_household() AND r.currency IN (SELECT currency FROM stores)`)
		var currency, rate, date string
		// A rate is the latest one published, which after a weekend is days old: its day goes with it.
		rates, dates := map[string]json.Number{}, map[string]string{}
		if _, err := pgx.ForEachRow(rows, []any{&currency, &rate, &date}, func() error {
			rates[currency], dates[currency] = json.Number(rate), date
			return nil
		}); err != nil {
			return err
		}
		out["rates"], out["rate_dates"] = rates, dates
		// The members' names and colours, for what says who did it: few, so a phone gets them with every answer too.
		type who struct {
			ID     int64  `json:"id"`
			Name   string `json:"name"`
			Colour string `json:"colour"`
		}
		rows, _ = tx.Query(ctx, "SELECT u.id, u.name, coalesce(u.colour, '') FROM household_members m JOIN users u ON u.id = m.user_id ORDER BY u.id")
		out["members"], err = pgx.CollectRows(rows, pgx.RowToStructByPos[who])
		return err
	})
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// cleanup ends the trips nobody ended: it takes the items still checked off at the last 04:00 in each household's time
// zone off its list and records them as trips, as a phone does for "Done shopping".
func (a *app) cleanup(ctx context.Context, now time.Time) error {
	// A stay past its last day goes, and its guests with it.
	if _, err := a.db.Exec(allHouseholds(ctx), `
		DELETE FROM stays s USING households h
		WHERE h.id = s.household_id AND s.last_day < ($1::timestamptz AT TIME ZONE h.time_zone)::date`, now); err != nil {
		return err
	}
	rows, _ := a.db.Query(allHouseholds(ctx), `
		SELECT DISTINCT h.id FROM list_items i JOIN households h ON h.id = i.household_id
		WHERE i.checked_at < (date_trunc('day', ($1::timestamptz AT TIME ZONE h.time_zone) - interval '4 hours') + interval '4 hours') AT TIME ZONE h.time_zone`, now)
	households, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, h := range households {
		hctx := withHousehold(ctx, strconv.FormatInt(h, 10))
		err := pgx.BeginFunc(hctx, a.db, func(tx pgx.Tx) error {
			if _, err := tx.Exec(hctx, "SELECT FROM households WHERE id = current_household() FOR UPDATE"); err != nil {
				return err
			}
			// Each store's items make a trip, with the price shown: the latest at that store. That price is
			// recorded again, as when a phone ends the trip.
			_, err := tx.Exec(hctx, `
				WITH gone AS (
				    DELETE FROM list_items i USING households h
				    WHERE h.id = current_household()
				      AND i.checked_at < (date_trunc('day', ($1::timestamptz AT TIME ZONE h.time_zone) - interval '4 hours') + interval '4 hours') AT TIME ZONE h.time_zone
				    RETURNING i.id, i.product_id, i.amount, i.unit, i.checked_store_id AS store_id, i.checked_at, i.checked_by, i.plan),
				shown AS (
				    SELECT g.*, p.price, p.package_amount, p.package_unit,
				           coalesce(s.currency, (SELECT currency FROM households WHERE id = current_household())) AS currency
				    FROM gone g LEFT JOIN stores s ON s.id = g.store_id
				    LEFT JOIN LATERAL (SELECT price, package_amount, package_unit FROM prices p
				                       WHERE p.product_id = g.product_id AND p.store_id = g.store_id ORDER BY p.at DESC LIMIT 1) p ON true),
				new_trips AS (
				    INSERT INTO trips (store_id, at, by, items)
				    SELECT store_id, max(checked_at), (array_agg(checked_by))[1],
				           jsonb_agg(jsonb_build_object('product_id', product_id, 'amount', amount, 'unit', unit, 'price', price, 'currency', currency))
				    FROM shown GROUP BY store_id RETURNING id),
				new_prices AS (
				    INSERT INTO prices (product_id, store_id, price, package_amount, package_unit, source, at, created_by)
				    SELECT product_id, store_id, price, package_amount, package_unit, 'trip', checked_at, checked_by FROM shown WHERE price IS NOT NULL
				    RETURNING id),
				-- A planned entry whose last item was bought is ready. The statement sees the items before the delete.
				ready AS (
				    UPDATE plan_entries e SET state = 'ready', versions = versions || jsonb_build_object('state', (extract(epoch FROM now()) * 1000)::bigint)
				    WHERE e.state = 'planned' AND e.id IN (SELECT (jsonb_array_elements(g.plan)->>'entry_id')::uuid FROM gone g)
				      AND NOT EXISTS (SELECT FROM list_items i WHERE i.plan @> jsonb_build_array(jsonb_build_object('entry_id', e.id::text))
				                                                AND i.id NOT IN (SELECT id FROM gone))
				    RETURNING e.id)
				SELECT`, now)
			return err
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func (a *app) cleanupEvery(ctx context.Context, interval time.Duration) {
	for {
		if err := a.cleanup(ctx, time.Now()); err != nil {
			log.Printf("morning cleanup: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
	}
}

// broker tells the event streams of a household that it changed. Postgres notifies every replica, see listen.
type broker struct {
	mu   sync.Mutex
	subs map[string]map[chan struct{}]bool
}

func (b *broker) subscribe(household string) (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.subs == nil {
		b.subs = map[string]map[chan struct{}]bool{}
	}
	if b.subs[household] == nil {
		b.subs[household] = map[chan struct{}]bool{}
	}
	b.subs[household][ch] = true
	return ch, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		delete(b.subs[household], ch)
	}
}

func (b *broker) publish(household string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs[household] {
		select {
		case ch <- struct{}{}:
		default: // one waiting is enough: the stream sends the latest number
		}
	}
}

// listen passes the notifications of changes from Postgres to the event streams, reconnecting when it loses the
// connection.
func (a *app) listen(ctx context.Context) {
	for ctx.Err() == nil {
		err := func() error {
			conn, err := pgx.ConnectConfig(ctx, a.db.Config().ConnConfig.Copy())
			if err != nil {
				return err
			}
			defer conn.Close(context.Background())
			if _, err := conn.Exec(ctx, "LISTEN ration"); err != nil {
				return err
			}
			for {
				n, err := conn.WaitForNotification(ctx)
				if err != nil {
					return err
				}
				a.broker.publish(n.Payload)
			}
		}()
		if ctx.Err() == nil {
			log.Printf("listening for changes: %v", err)
			time.Sleep(2 * time.Second)
		}
	}
}

// events streams the household's sequence number: once at the start, then after every change, so the phone pulls
// what it misses. An event named me says that what /api/me tells of the household or its members changed, see
// telling. A comment every 25 seconds keeps proxies from closing the stream.
func (a *app) events(w http.ResponseWriter, r *http.Request, m *member) {
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	rc.SetWriteDeadline(time.Time{})
	changed, done := a.broker.subscribe(m.household)
	defer done()
	me, done := a.broker.subscribe(m.household + " me")
	defer done()
	send := func() error {
		var seq int64
		if err := a.db.QueryRow(r.Context(), "SELECT seq FROM households WHERE id = current_household()").Scan(&seq); err != nil {
			return err
		}
		fmt.Fprintf(w, "data: %d\n\n", seq)
		return rc.Flush()
	}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for err := send(); err == nil; {
		select {
		case <-r.Context().Done():
			return
		case <-changed:
			err = send()
		case <-me:
			fmt.Fprint(w, "event: me\ndata: me\n\n")
			err = rc.Flush()
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
			err = rc.Flush()
		}
	}
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return false
	}
	return true
}
