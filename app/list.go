package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// defaultCategories are the categories a new household starts with, in the language of whoever creates it.
var defaultCategories = map[string][]string{
	"de": {"Obst & Gemüse", "Brot & Backwaren", "Milchprodukte & Eier", "Fleisch & Fisch", "Vorrat", "Tiefkühl", "Getränke", "Süsses & Snacks", "Drogerie", "Haushalt"},
	"en": {"Fruit & vegetables", "Bread & bakery", "Dairy & eggs", "Meat & fish", "Pantry", "Frozen", "Drinks", "Sweets & snacks", "Toiletries", "Household"},
}

func addDefaultCategories(ctx context.Context, tx pgx.Tx, household int64, lang string) error {
	_, err := tx.Exec(ctx, "INSERT INTO categories (household_id, name, position) SELECT $1, name, ord FROM unnest($2::text[]) WITH ORDINALITY AS c(name, ord)",
		household, defaultCategories[lang])
	return err
}

// listData is all the household's list: its stores, categories, products and items, for the app to show in any view.
const listDataSQL = `
SELECT json_build_object(
    'stores', coalesce((SELECT json_agg(json_build_object('id', id, 'name', name, 'category_order', category_order) ORDER BY position, lower(name)) FROM stores), '[]'),
    'categories', coalesce((SELECT json_agg(json_build_object('id', id, 'name', name) ORDER BY position, lower(name)) FROM categories), '[]'),
    'products', coalesce((SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'category_id', p.category_id, 'added', p.added,
                                 'store_ids', coalesce((SELECT json_agg(s.store_id) FROM product_stores s WHERE s.product_id = p.id), '[]'))
                                 ORDER BY lower(p.name)) FROM products p), '[]'),
    'items', coalesce((SELECT json_agg(json_build_object('id', i.id, 'product_id', i.product_id, 'amount', i.amount, 'unit', i.unit, 'note', i.note,
                              'checked', i.checked_at IS NOT NULL, 'checked_store_id', i.checked_store_id)
                              ORDER BY lower(p.name)) FROM list_items i JOIN products p ON p.id = i.product_id), '[]'))`

func (a *app) listData(w http.ResponseWriter, r *http.Request, m *member) {
	var data []byte
	if err := a.db.QueryRow(r.Context(), listDataSQL).Scan(&data); err != nil {
		serverError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

// ids is the body of a request that puts rows in an order.
type ids struct {
	IDs []string `json:"ids"`
}

type named struct {
	Name string `json:"name"`
}

func (a *app) createStore(w http.ResponseWriter, r *http.Request, m *member) {
	create(a, w, r, func(ctx context.Context, tx pgx.Tx, in named) (string, error) {
		var id string
		err := tx.QueryRow(ctx, "INSERT INTO stores (name, position) VALUES ($1, (SELECT coalesce(max(position), 0) + 1 FROM stores)) RETURNING id",
			strings.TrimSpace(in.Name)).Scan(&id)
		return id, err
	})
}

func (a *app) renameStore(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in named) error {
		return oneRow(tx.Exec(ctx, "UPDATE stores SET name = $2 WHERE id::text = $1", r.PathValue("id"), strings.TrimSpace(in.Name)))
	})
}

func (a *app) deleteStore(w http.ResponseWriter, r *http.Request, m *member) {
	a.delete(w, r, "DELETE FROM stores WHERE id::text = $1")
}

// reorderSQL puts the rows of a table in the order of the IDs in $1. Rows it leaves out follow in their order.
const reorderSQL = `
	UPDATE %[1]s t SET position = n.pos FROM (
	    SELECT t.id, row_number() OVER (ORDER BY o.ord NULLS LAST, t.position, lower(t.name)) AS pos
	    FROM %[1]s t LEFT JOIN unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord) ON o.id = t.id) n
	WHERE t.id = n.id`

func (a *app) orderStores(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in ids) error {
		_, err := tx.Exec(ctx, fmt.Sprintf(reorderSQL, "stores"), in.IDs)
		return err
	})
}

// orderAisles sets the order of a store's aisles. Categories of other households are left out.
func (a *app) orderAisles(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in ids) error {
		return oneRow(tx.Exec(ctx, `
			UPDATE stores SET category_order = ARRAY(
			    SELECT o.id FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord) JOIN categories c ON c.id = o.id ORDER BY o.ord)
			WHERE id::text = $1`, r.PathValue("id"), in.IDs))
	})
}

func (a *app) createCategory(w http.ResponseWriter, r *http.Request, m *member) {
	create(a, w, r, func(ctx context.Context, tx pgx.Tx, in named) (string, error) {
		var id string
		err := tx.QueryRow(ctx, "INSERT INTO categories (name, position) VALUES ($1, (SELECT coalesce(max(position), 0) + 1 FROM categories)) RETURNING id",
			strings.TrimSpace(in.Name)).Scan(&id)
		return id, err
	})
}

func (a *app) renameCategory(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in named) error {
		return oneRow(tx.Exec(ctx, "UPDATE categories SET name = $2 WHERE id::text = $1", r.PathValue("id"), strings.TrimSpace(in.Name)))
	})
}

func (a *app) deleteCategory(w http.ResponseWriter, r *http.Request, m *member) {
	a.delete(w, r, "DELETE FROM categories WHERE id::text = $1")
}

func (a *app) orderCategories(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in ids) error {
		_, err := tx.Exec(ctx, fmt.Sprintf(reorderSQL, "categories"), in.IDs)
		return err
	})
}

type productForm struct {
	Name       string   `json:"name"`
	CategoryID string   `json:"category_id"`
	StoreIDs   []string `json:"store_ids"`
}

func (a *app) createProduct(w http.ResponseWriter, r *http.Request, m *member) {
	create(a, w, r, func(ctx context.Context, tx pgx.Tx, in productForm) (string, error) {
		var id string
		if err := tx.QueryRow(ctx, "INSERT INTO products (name, category_id) VALUES ($1, $2::uuid) RETURNING id",
			strings.TrimSpace(in.Name), in.CategoryID).Scan(&id); err != nil {
			return "", err
		}
		return id, setProductStores(ctx, tx, id, in.StoreIDs)
	})
}

func (a *app) updateProduct(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in productForm) error {
		if err := oneRow(tx.Exec(ctx, "UPDATE products SET name = $2, category_id = $3::uuid WHERE id::text = $1",
			r.PathValue("id"), strings.TrimSpace(in.Name), in.CategoryID)); err != nil {
			return err
		}
		return setProductStores(ctx, tx, r.PathValue("id"), in.StoreIDs)
	})
}

func setProductStores(ctx context.Context, tx pgx.Tx, product string, stores []string) error {
	if _, err := tx.Exec(ctx, "DELETE FROM product_stores WHERE product_id = $1::uuid", product); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "INSERT INTO product_stores (product_id, store_id) SELECT $1::uuid, unnest($2::uuid[])", product, stores)
	return err
}

type itemForm struct {
	ProductID string   `json:"product_id"`
	Amount    *float64 `json:"amount"`
	Unit      string   `json:"unit"`
	Note      string   `json:"note"`
}

// addItem puts a product on the list. One already there gets the amount added when the units match, and the new
// amount when they don't; one checked off is wanted again, so it is unchecked with the new amount.
func (a *app) addItem(w http.ResponseWriter, r *http.Request, m *member) {
	create(a, w, r, func(ctx context.Context, tx pgx.Tx, in itemForm) (string, error) {
		var id string
		// ponytail: different units replace the amount; recipes (step 6) need both kept, "500 g + 1 Pck.".
		if err := tx.QueryRow(ctx, `
			INSERT INTO list_items (product_id, amount, unit, note) VALUES ($1::uuid, $2, $3, $4)
			ON CONFLICT (household_id, product_id) DO UPDATE SET
			    amount = CASE WHEN list_items.checked_at IS NOT NULL THEN EXCLUDED.amount
			                  WHEN EXCLUDED.amount IS NULL THEN list_items.amount
			                  WHEN list_items.unit = EXCLUDED.unit THEN list_items.amount + EXCLUDED.amount
			                  ELSE EXCLUDED.amount END,
			    unit = CASE WHEN list_items.checked_at IS NULL AND EXCLUDED.amount IS NULL THEN list_items.unit ELSE EXCLUDED.unit END,
			    note = coalesce(NULLIF(EXCLUDED.note, ''), list_items.note),
			    checked_at = NULL, checked_by = NULL, checked_store_id = NULL
			RETURNING id`, in.ProductID, in.Amount, in.Unit, strings.TrimSpace(in.Note)).Scan(&id); err != nil {
			return "", err
		}
		_, err := tx.Exec(ctx, "UPDATE products SET added = added + 1 WHERE id = $1::uuid", in.ProductID)
		return id, err
	})
}

func (a *app) updateItem(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in itemForm) error {
		return oneRow(tx.Exec(ctx, "UPDATE list_items SET amount = $2, unit = $3, note = $4 WHERE id::text = $1",
			r.PathValue("id"), in.Amount, in.Unit, strings.TrimSpace(in.Note)))
	})
}

type checkForm struct {
	Checked bool    `json:"checked"`
	StoreID *string `json:"store_id"`
}

// checkItem checks an item off in the view of a store, or of none for the "All" view, or unchecks it.
func (a *app) checkItem(w http.ResponseWriter, r *http.Request, m *member) {
	update(a, w, r, func(ctx context.Context, tx pgx.Tx, in checkForm) error {
		return oneRow(tx.Exec(ctx, `
			UPDATE list_items SET checked_at = CASE WHEN $2 THEN now() END, checked_by = CASE WHEN $2 THEN $3::bigint END,
			                      checked_store_id = CASE WHEN $2 THEN $4::uuid END
			WHERE id::text = $1`, r.PathValue("id"), in.Checked, m.ID, in.StoreID))
	})
}

func (a *app) deleteItem(w http.ResponseWriter, r *http.Request, m *member) {
	a.delete(w, r, "DELETE FROM list_items WHERE id::text = $1")
}

// visibleSQL holds for a list item i that the view of store $1 shows: every item for the "All" view, else the items
// whose product is bought there or anywhere.
const visibleSQL = `($1::uuid IS NULL OR NOT EXISTS (SELECT FROM product_stores s WHERE s.product_id = i.product_id)
	OR EXISTS (SELECT FROM product_stores s WHERE s.product_id = i.product_id AND s.store_id = $1::uuid))`

// done ends a trip: the checked items the view shows leave the list.
func (a *app) done(w http.ResponseWriter, r *http.Request, m *member) {
	var in checkForm
	if !decodeBody(w, r, &in) {
		return
	}
	tag, err := a.db.Exec(r.Context(), "DELETE FROM list_items i WHERE i.checked_at IS NOT NULL AND "+visibleSQL, in.StoreID)
	answer(w, err, func() { writeJSON(w, http.StatusOK, map[string]int64{"removed": tag.RowsAffected()}) })
}

// cleanup takes the items still checked off at the last 04:00 in each household's time zone off its list.
func (a *app) cleanup(ctx context.Context, now time.Time) error {
	_, err := a.db.Exec(allHouseholds(ctx), `
		DELETE FROM list_items i USING households h
		WHERE i.household_id = h.id
		  AND i.checked_at < (date_trunc('day', ($1::timestamptz AT TIME ZONE h.time_zone) - interval '4 hours') + interval '4 hours') AT TIME ZONE h.time_zone`, now)
	return err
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

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "error.invalid")
		return false
	}
	return true
}

// create runs fn with the request's body in a transaction and answers with the ID of what it created.
func create[T any](a *app, w http.ResponseWriter, r *http.Request, fn func(context.Context, pgx.Tx, T) (string, error)) {
	var in T
	if !decodeBody(w, r, &in) {
		return
	}
	var id string
	err := pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) (err error) {
		id, err = fn(r.Context(), tx, in)
		return err
	})
	answer(w, err, func() { writeJSON(w, http.StatusCreated, map[string]string{"id": id}) })
}

// update runs fn with the request's body in a transaction.
func update[T any](a *app, w http.ResponseWriter, r *http.Request, fn func(context.Context, pgx.Tx, T) error) {
	var in T
	if !decodeBody(w, r, &in) {
		return
	}
	err := pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error { return fn(r.Context(), tx, in) })
	answer(w, err, func() { w.WriteHeader(http.StatusNoContent) })
}

// delete deletes the row of the ID in the path with sql. A row others still refer to stays.
func (a *app) delete(w http.ResponseWriter, r *http.Request, sql string) {
	err := oneRow(a.db.Exec(r.Context(), sql, r.PathValue("id")))
	if pg := (*pgconn.PgError)(nil); errors.As(err, &pg) && pg.Code == "23503" {
		writeError(w, http.StatusUnprocessableEntity, "error.in_use")
		return
	}
	answer(w, err, func() { w.WriteHeader(http.StatusNoContent) })
}

// answer calls ok after a change that worked, and otherwise tells the app why it didn't.
func answer(w http.ResponseWriter, err error, ok func()) {
	if err == nil {
		ok()
		return
	}
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "error.not_found")
		return
	}
	if key, ok := inputError(err); ok {
		writeError(w, http.StatusUnprocessableEntity, key)
		return
	}
	serverError(w, err)
}
