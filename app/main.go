package main

import (
	"cmp"
	"context"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type app struct {
	db   *pgxpool.Pool
	oidc *oidcLogin
	// accountURL is where a user of the provider changes their password, if the instance names it.
	accountURL     string
	secure         bool
	broker         broker
	frankfurterURL string
	// fetchPrivate lets recipes come from addresses in the server's own network.
	fetchPrivate bool
	fetchOnce    sync.Once
	fetchHTTP    *http.Client
	// llm matches receipt lines to products, if one is set up.
	llm *llm
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	// An empty DATABASE_URL makes pgx read the libpq variables PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
	db, err := newDB(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer db.Close()
	if err := migrate(ctx, db); err != nil {
		return err
	}
	if seed := os.Getenv("ZETTELI_DEV_SEED"); seed != "" {
		if err := devSeed(ctx, db, seed); err != nil {
			return err
		}
	}

	baseURL := os.Getenv("ZETTELI_URL")
	a := &app{db: db, secure: strings.HasPrefix(baseURL, "https://"), frankfurterURL: frankfurterURL, fetchPrivate: os.Getenv("ZETTELI_FETCH_PRIVATE") != ""}
	if issuer := os.Getenv("OIDC_ISSUER"); issuer != "" {
		a.oidc, err = newOIDCLogin(ctx, issuer, os.Getenv("OIDC_CLIENT_ID"), os.Getenv("OIDC_CLIENT_SECRET"), baseURL+"/auth/callback")
		if err != nil {
			return err
		}
		a.accountURL = os.Getenv("OIDC_ACCOUNT_URL")
	}
	if u := os.Getenv("ZETTELI_LLM_URL"); u != "" {
		a.llm = &llm{url: u, key: os.Getenv("ZETTELI_LLM_KEY"), model: os.Getenv("ZETTELI_LLM_MODEL")}
	}
	if err := a.newSetupCode(ctx); err != nil {
		return err
	}

	go a.cleanupEvery(ctx, 5*time.Minute)
	go a.listen(ctx)
	// The development seed's stores need no rates from the network.
	if os.Getenv("ZETTELI_NO_FETCH") == "" {
		go a.fetchRatesEvery(ctx)
		go a.refreshRecipesEvery(ctx)
	}

	addr := cmp.Or(os.Getenv("ZETTELI_ADDR"), ":8080")
	srv := &http.Server{Addr: addr, Handler: a.routes(),
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: time.Minute, IdleTimeout: 2 * time.Minute}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv.Shutdown(shutdown)
	}()
	log.Print("listening on " + addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /static/", http.FileServerFS(assets))
	mux.HandleFunc("GET /sw.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(serviceWorker)
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /login", a.login)
	mux.HandleFunc("POST /login", a.localLogin)
	mux.HandleFunc("GET /auth/callback", a.callback)
	mux.HandleFunc("POST /logout", a.logout)
	mux.HandleFunc("GET /logged-out", func(w http.ResponseWriter, r *http.Request) {
		data := map[string]any{"SignedOut": true, "Guest": r.URL.Query().Has("guest")}
		if a.oidc != nil {
			data["Provider"] = a.oidc.host
		}
		a.render(w, r, "loggedout", data)
	})
	mux.HandleFunc("GET /join/{token}", a.joinPage)
	mux.HandleFunc("POST /join/{token}", a.join)
	mux.HandleFunc("GET /instance", a.requireInstanceAdmin(a.instance))
	mux.HandleFunc("GET /instance/households/{id}", a.requireInstanceAdmin(a.instance))
	mux.HandleFunc("GET /instance/users/{id}", a.requireLocalAdmin(a.instance))
	mux.HandleFunc("POST /instance/households", a.requireInstanceAdmin(a.createHousehold))
	mux.HandleFunc("POST /instance/households/{id}", a.requireInstanceAdmin(a.updateHousehold))
	mux.HandleFunc("POST /instance/households/{id}/delete", a.requireInstanceAdmin(a.deleteHousehold))
	mux.HandleFunc("POST /instance/households/{id}/admins", a.requireInstanceAdmin(a.addHouseholdAdmin))
	mux.HandleFunc("POST /instance/households/{id}/admins/{user}/delete", a.requireInstanceAdmin(a.removeHouseholdAdmin))
	mux.HandleFunc("POST /instance/users", a.requireLocalAdmin(a.adminCreateUser))
	mux.HandleFunc("POST /instance/users/{id}", a.requireLocalAdmin(a.adminUpdateUser))
	mux.HandleFunc("POST /instance/users/{id}/delete", a.requireLocalAdmin(a.adminDeleteUser))

	// The app itself is a page that renders in the browser from what it asks of /api.
	mux.HandleFunc("GET /{$}", a.requireUser(func(w http.ResponseWriter, r *http.Request, u *user) {
		http.ServeFileFS(w, r, assets, "static/app.html")
	}))
	mux.HandleFunc("GET /api/me", a.apiUser(a.me))
	mux.HandleFunc("PUT /api/me", a.apiUser(a.updateMe))
	mux.HandleFunc("PUT /api/me/password", a.apiUser(a.changePassword))
	mux.HandleFunc("POST /api/households", a.apiUser(a.addHousehold))

	// What belongs to one household, under /api/households/{household}; inHousehold takes that off the path.
	household := http.NewServeMux()
	mux.Handle("/api/households/{household}/", a.inHousehold(household))
	household.HandleFunc("PUT /hidden", a.telling(householdUser(a.hideHousehold)))
	household.HandleFunc("PUT /archived", a.telling(requireAdmin(a.archiveHousehold)))
	household.HandleFunc("PUT /accent", a.telling(householdUser(a.setAccent)))
	household.HandleFunc("PUT /prices", a.telling(requireAdmin(a.setPrices)))
	household.HandleFunc("PUT /details", a.telling(requireAdmin(a.setDetails)))
	household.HandleFunc("DELETE /{$}", a.telling(requireAdmin(a.removeHousehold)))
	household.HandleFunc("GET /members", householdUser(a.members))
	household.HandleFunc("POST /members", a.telling(requireAdmin(a.addMember)))
	household.HandleFunc("PUT /members/{id}", a.telling(requireAdmin(a.updateMember)))
	household.HandleFunc("DELETE /members/{id}", a.telling(householdUser(a.deleteMember)))
	household.HandleFunc("GET /stays", requireAdmin(a.stays))
	household.HandleFunc("POST /stays", a.telling(requireAdmin(a.addStay)))
	household.HandleFunc("DELETE /stays/{id}", a.telling(requireAdmin(a.deleteStay)))
	household.HandleFunc("POST /ops", householdUser(a.ops))
	household.HandleFunc("GET /changes", householdUser(a.changes))
	household.HandleFunc("GET /events", householdUser(a.events))
	household.HandleFunc("POST /recipes", householdUser(a.addRecipe))
	household.HandleFunc("GET /recipes/{id}/image", householdUser(a.recipeImage))
	household.HandleFunc("POST /receipts", householdUser(a.addReceipt))
	household.HandleFunc("GET /sources/books", householdUser(a.sourceBooks))
	household.HandleFunc("POST /sources", requireAdmin(a.addSource))
	household.HandleFunc("POST /sources/{id}/refresh", requireAdmin(a.refreshSource))
	household.HandleFunc("DELETE /sources/{id}", requireAdmin(a.deleteSource))

	// Browsers apply form-action to the redirects a form submission follows, so signing out needs the provider allowed.
	formAction := "'self'"
	if a.oidc != nil {
		if u, err := url.Parse(a.oidc.endSession); err == nil && u.Host != "" {
			formAction += " " + u.Scheme + "://" + u.Host
		}
	}
	return securityHeaders(formAction, http.NewCrossOriginProtection().Handler(http.MaxBytesHandler(mux, maxBody)))
}

// maxBody is the largest request the server reads: a receipt's 5 MB and some room.
const maxBody = 6 << 20

// securityHeaders forbid framing, inline and foreign scripts and styles, forms that post elsewhere, and content
// sniffing.
func securityHeaders(formAction string, next http.Handler) http.Handler {
	csp := "default-src 'self'; script-src 'self'; style-src 'self'; " +
		"img-src 'self'; form-action " + formAction + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}
