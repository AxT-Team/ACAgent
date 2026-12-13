package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

// statusThemeKey stores the theme of the default /status page.
const statusThemeKey = "status_theme"

const (
	maxThemeCode    = 64 << 10 // custom CSS and JavaScript
	maxServiceOrder = 1000
	maxThemeHTML    = 16 << 10  // header and footer HTML
	maxThemeImage   = 256 << 10 // logo and favicon, data: URLs included
	maxThemeLinks   = 8
)

var (
	themeEnums = []struct {
		label   string
		get     func(*store.StatusTheme) *string
		allowed []string
	}{
		{"预设主题", func(t *store.StatusTheme) *string { return &t.Preset }, []string{"", "default", "ocean", "forest", "sunset", "grape", "rose", "paper", "terminal", "midnight"}},
		{"配色模式", func(t *store.StatusTheme) *string { return &t.Mode }, []string{"", "auto", "light", "dark"}},
		{"圆角", func(t *store.StatusTheme) *string { return &t.Radius }, []string{"", "sharp", "normal", "round"}},
		{"字体", func(t *store.StatusTheme) *string { return &t.Font }, []string{"", "sans", "system", "serif", "mono"}},
		{"页面宽度", func(t *store.StatusTheme) *string { return &t.Width }, []string{"", "narrow", "normal", "wide"}},
		{"背景", func(t *store.StatusTheme) *string { return &t.Background }, []string{"", "plain", "gradient", "grid", "dots"}},
		{"公告样式", func(t *store.StatusTheme) *string { return &t.AnnouncementTone }, []string{"", "info", "success", "warning", "danger"}},
		{"节点样式", func(t *store.StatusTheme) *string { return &t.NodeStyle }, []string{"", "detail", "compact"}},
	}
	serviceKey     = regexp.MustCompile(`^[gm]:[1-9][0-9]{0,17}$`)
	statusSections = []string{"summary", "uptime", "services", "nodes"}
	accentPattern  = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	imageDataURL   = regexp.MustCompile(`^data:image/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$`)
)

// normalizeTheme trims a theme and rejects values the status page would
// not render safely. Custom code is size-limited only: it runs inside the
// sandboxed status document, never in the console.
func normalizeTheme(t *store.StatusTheme) error {
	for _, e := range themeEnums {
		v := e.get(t)
		*v = strings.TrimSpace(*v)
		if !slices.Contains(e.allowed, *v) {
			return fmt.Errorf("%s的取值无效", e.label)
		}
	}
	t.Accent = strings.TrimSpace(t.Accent)
	if t.Accent != "" && !accentPattern.MatchString(t.Accent) {
		return errors.New("强调色格式为 #RRGGBB")
	}
	var err error
	if t.Title, err = plainText("标题", t.Title, 64, false); err != nil {
		return err
	}
	if t.Footer, err = plainText("页脚文字", t.Footer, 300, false); err != nil {
		return err
	}
	if t.Announcement, err = plainText("公告", t.Announcement, 1000, true); err != nil {
		return err
	}
	if t.LogoURL, err = imageURL("Logo", t.LogoURL); err != nil {
		return err
	}
	if t.FaviconURL, err = imageURL("网站图标", t.FaviconURL); err != nil {
		return err
	}

	if len(t.Links) > maxThemeLinks {
		return fmt.Errorf("页头链接最多 %d 个", maxThemeLinks)
	}
	links := []store.StatusLink{}
	for _, l := range t.Links {
		label, err := plainText("链接文字", l.Label, 32, false)
		if err != nil {
			return err
		}
		href := strings.TrimSpace(l.URL)
		if label == "" && href == "" {
			continue
		}
		if label == "" || !linkURL(href) {
			return fmt.Errorf("链接 %q 需要文字和 http(s)://、mailto: 或 / 开头的地址", label)
		}
		links = append(links, store.StatusLink{Label: label, URL: href})
	}
	t.Links = links

	sections := []string{}
	for _, s := range t.Sections {
		if !slices.Contains(statusSections, s) {
			return fmt.Errorf("未知的版块 %q", s)
		}
		if !slices.Contains(sections, s) {
			sections = append(sections, s)
		}
	}
	t.Sections = sections
	if !slices.Contains([]int{0, 30, 60, 90}, t.UptimeDays) {
		return errors.New("可用率天数为 30、60 或 90")
	}
	if !slices.Contains([]int{0, 10, 15, 30, 60, 300}, t.RefreshS) {
		return errors.New("刷新间隔为 10、15、30、60 或 300 秒")
	}
	if !slices.Contains([]string{"", "recent", "daily"}, t.BarMode) {
		return errors.New("服务条形图为 recent 或 daily")
	}
	if len(t.ServiceOrder) > maxServiceOrder {
		return fmt.Errorf("服务顺序最多 %d 项", maxServiceOrder)
	}
	order := []string{}
	for _, k := range t.ServiceOrder {
		if !serviceKey.MatchString(k) {
			return fmt.Errorf("未知的服务 %q", k)
		}
		if !slices.Contains(order, k) {
			order = append(order, k)
		}
	}
	t.ServiceOrder = order

	for _, c := range []struct {
		label string
		v     *string
		limit int
	}{
		{"自定义 CSS", &t.CSS, maxThemeCode},
		{"自定义 JavaScript", &t.JS, maxThemeCode},
		{"页头 HTML", &t.HeaderHTML, maxThemeHTML},
		{"页脚 HTML", &t.FooterHTML, maxThemeHTML},
	} {
		if len(*c.v) > c.limit {
			return fmt.Errorf("%s最多 %d KB", c.label, c.limit>>10)
		}
		if !utf8.ValidString(*c.v) || strings.ContainsRune(*c.v, 0) {
			return fmt.Errorf("%s包含无效字符", c.label)
		}
		if strings.TrimSpace(*c.v) == "" {
			*c.v = ""
		}
	}
	return nil
}

func plainText(label, s string, limit int, multiline bool) (string, error) {
	s = strings.TrimSpace(s)
	if !utf8.ValidString(s) || utf8.RuneCountInString(s) > limit {
		return "", fmt.Errorf("%s最多 %d 个字符", label, limit)
	}
	for _, r := range s {
		if (r < 0x20 && !(multiline && (r == '\n' || r == '\t'))) || r == 0x7f {
			return "", fmt.Errorf("%s包含无效字符", label)
		}
	}
	return s, nil
}

// linkURL accepts web, mail and same-site links; javascript: and other
// schemes are refused.
func linkURL(raw string) bool {
	if strings.ContainsAny(raw, "\\ \t\r\n") || len(raw) > 2048 {
		return false
	}
	if strings.HasPrefix(raw, "/") {
		return !strings.HasPrefix(raw, "//")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
		return u.Host != ""
	case "mailto":
		return u.Opaque != ""
	}
	return false
}

func imageURL(label, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	switch {
	case raw == "":
		return "", nil
	case len(raw) > maxThemeImage:
		return "", fmt.Errorf("%s 图片最大 %d KB", label, maxThemeImage>>10)
	case strings.HasPrefix(raw, "data:"):
		if imageDataURL.MatchString(raw) {
			return raw, nil
		}
	case linkURL(raw) && !strings.HasPrefix(strings.ToLower(raw), "mailto:"):
		return raw, nil
	}
	return "", fmt.Errorf("%s 需要 http(s):// 地址、/ 开头的路径或 base64 图片", label)
}

func (s *Server) defaultTheme(r *http.Request) store.StatusTheme {
	var t store.StatusTheme
	if raw, err := s.store.Setting(r.Context(), statusThemeKey); err == nil {
		_ = json.Unmarshal(raw, &t)
	}
	return t
}

// getStatusTheme returns the theme of the default /status page.
func (s *Server) getStatusTheme(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.defaultTheme(r))
}

func (s *Server) putStatusTheme(w http.ResponseWriter, r *http.Request) {
	var t store.StatusTheme
	if !readJSON(w, r, &t) {
		return
	}
	if err := normalizeTheme(&t); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	raw, _ := json.Marshal(t)
	if err := s.store.SetSetting(r.Context(), statusThemeKey, raw); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func isStatusPath(p string) bool {
	return p == "/status" || strings.HasPrefix(p, "/status/")
}

var originHost = regexp.MustCompile(`^[A-Za-z0-9.\-]+(:[0-9]+)?$|^\[[0-9A-Fa-f:.]+\](:[0-9]+)?$`)

// requestOrigin is the scheme and host the visitor used.
func (s *Server) requestOrigin(r *http.Request) string {
	scheme, host := "http", r.Host
	if r.TLS != nil {
		scheme = "https"
	}
	if s.cfg.TrustedProxy(r.RemoteAddr) {
		if v := r.Header.Get("X-Forwarded-Proto"); v == "https" || v == "http" {
			scheme = v
		}
		if v := r.Header.Get("X-Forwarded-Host"); v != "" {
			host = strings.TrimSpace(strings.Split(v, ",")[0])
		}
	}
	if !originHost.MatchString(host) {
		return ""
	}
	return scheme + "://" + host
}

// statusDocument isolates a public status page, which may carry custom
// HTML and JavaScript written in the panel. The CSP sandbox gives the
// document an opaque origin: its scripts cannot read the console's cookies
// or storage, and requests they make to the API are cross-origin and carry
// no credentials. Only the console itself may frame it, for the editor's
// live preview.
func (s *Server) statusDocument(w http.ResponseWriter, r *http.Request) {
	ancestors := "'self'"
	if o := s.requestOrigin(r); o != "" {
		ancestors += " " + o
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads; frame-ancestors "+ancestors)
	h.Set("X-Frame-Options", "SAMEORIGIN")
}
