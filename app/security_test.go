package main

import (
	"io/fs"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func TestSecurityHeaders(t *testing.T) {
	h := newTestApp(t).routes()
	for _, path := range []string{"/logged-out", "/", "/static/app.js"} {
		resp := request(t, h, "GET", path, nil)
		for header, want := range map[string]string{
			"Content-Security-Policy": "script-src 'self'; style-src 'self';",
			"X-Content-Type-Options":  "nosniff",
			"Referrer-Policy":         "same-origin",
		} {
			if got := resp.Header.Get(header); !strings.Contains(got, want) {
				t.Errorf("%s: %s %q, want it to contain %q", path, header, got, want)
			}
		}
	}
	for path, contentType := range map[string]string{"/static/app.css": "text/css", "/static/app.js": "javascript", "/static/i18n/en.json": "application/json"} {
		if resp := request(t, h, "GET", path, nil); resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Type"), contentType) {
			t.Errorf("%s: %d %s", path, resp.StatusCode, resp.Header.Get("Content-Type"))
		}
	}
}

// The Content Security Policy forbids inline scripts and styles, so no page may need one.
func TestNoInlineScriptsOrStyles(t *testing.T) {
	inline := regexp.MustCompile(`<script>|<script [^>]*>[^<]|\son[a-z]+="|<style|\sstyle="`)
	files, _ := fs.Glob(assets, "templates/*.html")
	for _, f := range append(files, "static/app.html") {
		src, _ := assets.ReadFile(f)
		if m := inline.Find(src); m != nil {
			t.Errorf("%s has an inline script or style: %s", f, m)
		}
	}
}

func TestTranslationsHaveTheSameKeys(t *testing.T) {
	want := slices.Sorted(maps.Keys(translations[languages[0]]))
	for _, l := range languages[1:] {
		if got := slices.Sorted(maps.Keys(translations[l])); !slices.Equal(got, want) {
			t.Errorf("%s has keys %v, %s has %v", l, got, languages[0], want)
		}
	}
}

// The service worker keeps every file of the app, and is new with every new version of one.
func TestServiceWorker(t *testing.T) {
	resp := request(t, newTestApp(t).routes(), "GET", "/sw.js", nil)
	for _, want := range []string{`const version = "`, `"/static/app.html"`, `"/static/app.js"`, `"/static/i18n/de.json"`, "caches.open(version)"} {
		if !strings.Contains(resp.body, want) {
			t.Errorf("sw.js lacks %s", want)
		}
	}
	if strings.Contains(resp.body, `"/static/sw.js"`) || !strings.Contains(resp.Header.Get("Content-Type"), "javascript") {
		t.Errorf("sw.js: %s\n%s", resp.Header.Get("Content-Type"), resp.body)
	}
}
