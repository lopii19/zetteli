package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
)

const frankfurterURL = "https://api.frankfurter.dev"

var httpClient = &http.Client{Timeout: 30 * time.Second}

// fetchRates fetches the rate of every store's currency to its household's, where none was fetched in the last
// twelve hours: Frankfurter publishes one reference rate a working day.
func (a *app) fetchRates(ctx context.Context) error {
	ctx = allHouseholds(ctx)
	rows, _ := a.db.Query(ctx, `
		SELECT DISTINCT s.currency, h.currency FROM stores s JOIN households h ON h.id = s.household_id
		WHERE s.currency <> h.currency
		  AND NOT EXISTS (SELECT FROM exchange_rates r WHERE r.currency = s.currency AND r.quote = h.currency AND r.fetched_at > now() - interval '12 hours')`)
	pairs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct{ Currency, Quote string }])
	if err != nil {
		return err
	}
	var errs []error
	for _, p := range pairs {
		date, rate, err := a.frankfurterRate(ctx, p.Currency, p.Quote)
		if err == nil {
			_, err = a.db.Exec(ctx, `
				INSERT INTO exchange_rates (currency, quote, rate, date) VALUES ($1, $2, $3, $4)
				ON CONFLICT (currency, quote) DO UPDATE SET rate = EXCLUDED.rate, date = EXCLUDED.date, fetched_at = now()`, p.Currency, p.Quote, rate, date)
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("%s in %s: %w", p.Currency, p.Quote, err))
		}
	}
	return errors.Join(errs...)
}

// frankfurterRate is the latest reference rate from Frankfurter: so many of quote for one of currency.
func (a *app) frankfurterRate(ctx context.Context, currency, quote string) (date string, rate json.Number, err error) {
	u := a.frankfurterURL + "/v2/rates?base=" + url.QueryEscape(currency) + "&quotes=" + url.QueryEscape(quote)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", "zetteli")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("GET %s: %s", u, resp.Status)
	}
	var body []struct {
		Date string
		Rate json.Number
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return "", "", err
	}
	if len(body) == 0 {
		return "", "", errors.New("no rate")
	}
	return body[0].Date, body[0].Rate, nil
}

// fetchRatesEvery fetches the rates now and every hour after: a store's new currency gets its rate within the hour.
func (a *app) fetchRatesEvery(ctx context.Context) {
	for {
		if err := a.fetchRates(ctx); err != nil {
			log.Printf("fetching exchange rates: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Hour):
		}
	}
}
