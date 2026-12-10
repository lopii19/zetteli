package main

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/text/language"
)

//go:embed templates static
var assets embed.FS

// languages[0] is the fallback when Accept-Language matches none of them. The app in the browser reads the same
// translations from /static/i18n/.
var (
	languages    = []string{"de", "en", "pt"}
	matcher      = language.NewMatcher([]language.Tag{language.German, language.English, language.Portuguese})
	translations = loadTranslations()
	pages        = map[string]*template.Template{
		"login":     parsePage("login"),
		"loggedout": parsePage("loggedout"),
		"instance":  parsePage("instance"),
		"join":      parsePage("join"),
	}
)

// serviceWorker is sw.js with the app's version and its files above it: a new version of any file is a new service
// worker, which the browser installs, so that phones get the new app.
var serviceWorker = func() []byte {
	var files []string
	sum := sha256.New()
	fs.WalkDir(assets, "static", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if path != "static/sw.js" {
			files = append(files, "/"+path)
		}
		b, _ := assets.ReadFile(path)
		sum.Write(b)
		return nil
	})
	sw, _ := assets.ReadFile("static/sw.js")
	list, _ := json.Marshal(files)
	return fmt.Appendf(nil, "const version = %q;\nconst files = %s;\n\n%s", hex.EncodeToString(sum.Sum(nil))[:12], list, sw)
}()

func loadTranslations() map[string]map[string]string {
	all := map[string]map[string]string{}
	for _, l := range languages {
		data, err := assets.ReadFile("static/i18n/" + l + ".json")
		if err != nil {
			panic(err)
		}
		m := map[string]string{}
		if err := json.Unmarshal(data, &m); err != nil {
			panic(l + ": " + err.Error())
		}
		all[l] = m
	}
	return all
}

func parsePage(name string) *template.Template {
	funcs := template.FuncMap{
		"t": func(lang, key string) string {
			if s, ok := translations[lang][key]; ok {
				return s
			}
			return key
		},
		// tn translates a key with a count: key_one for one, key for any other number.
		"tn": func(lang, key string, n int) string {
			s, ok := translations[lang][key+"_one"]
			if n != 1 || !ok {
				s = translations[lang][key]
			}
			return strings.ReplaceAll(s, "{n}", strconv.Itoa(n))
		},
		"join": strings.Join,
		// initial is the first letter of a name, for the circle that stands for its user.
		"initial": func(name string) string {
			for _, r := range name {
				return strings.ToUpper(string(r))
			}
			return ""
		},
	}
	return template.Must(template.New("").Funcs(funcs).ParseFS(assets, "templates/layout.html", "templates/"+name+".html"))
}

// requestLang is the language the user picked, else the best match for Accept-Language.
func requestLang(r *http.Request, u *user) string {
	if u != nil && u.Language != "" {
		return u.Language
	}
	tags, _, _ := language.ParseAcceptLanguage(r.Header.Get("Accept-Language"))
	_, i, _ := matcher.Match(tags...)
	return languages[i]
}

func (a *app) render(w http.ResponseWriter, r *http.Request, page string, data map[string]any) {
	u, _ := data["User"].(*user)
	// The sign-in sets the language of whoever it greets.
	if data["Lang"] == nil {
		data["Lang"] = requestLang(r, u)
	}
	data["Local"] = a.local()
	var buf bytes.Buffer
	if err := pages[page].ExecuteTemplate(&buf, "layout", data); err != nil {
		serverError(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	buf.WriteTo(w)
}
