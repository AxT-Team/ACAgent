package api

import (
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const minPassword = 8

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{2,32}$`)

// sessionOnly keeps API keys away from account and key management, so a
// leaked key cannot mint new credentials or lock the owner out.
func sessionOnly(w http.ResponseWriter, r *http.Request) bool {
	if auth.ViaAPIKey(r.Context()) {
		writeError(w, http.StatusForbidden, "this endpoint requires a signed-in session")
		return false
	}
	return true
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	var req struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Password) < minPassword {
		writeError(w, http.StatusBadRequest, "新密码至少 8 位")
		return
	}
	// a stolen session must not be a way around the login throttle
	ip, me := s.ClientIP(r), auth.UserFrom(r.Context())
	if s.throttled(w, ip, me.Username) {
		return
	}
	err := s.auth.ChangePassword(r.Context(), r, me, req.Current, req.Password)
	if errors.Is(err, auth.ErrBadPassword) {
		s.throttle.Fail(ip, me.Username)
		writeError(w, http.StatusBadRequest, "当前密码不正确")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	users, err := s.store.ListUsers(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, users)
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if !usernamePattern.MatchString(req.Username) {
		writeError(w, http.StatusBadRequest, "用户名为 2–32 位字母、数字、下划线、点或短横线")
		return
	}
	if len(req.Password) < minPassword {
		writeError(w, http.StatusBadRequest, "密码至少 8 位")
		return
	}
	if req.Role == "" {
		req.Role = store.RoleViewer
	}
	if !store.ValidRole(req.Role) {
		writeError(w, http.StatusBadRequest, "未知的权限组")
		return
	}
	u, err := s.store.CreateUser(r.Context(), req.Username, auth.HashPassword(req.Password), req.Role)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "用户名已存在")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.log.Info("user created", "user", u.Username, "role", u.Role, "by", auth.UserFrom(r.Context()).Username)
	writeJSON(w, http.StatusCreated, u)
}

// setUserRole moves another account between the administrator and viewer
// groups. Changing your own role is refused, which also guarantees at
// least one administrator remains.
func (s *Server) setUserRole(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if id == auth.UserFrom(r.Context()).ID {
		writeError(w, http.StatusBadRequest, "不能修改自己的权限组")
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !store.ValidRole(req.Role) {
		writeError(w, http.StatusBadRequest, "未知的权限组")
		return
	}
	if err := s.store.SetRole(r.Context(), id, req.Role); err != nil {
		s.internalError(w, err)
		return
	}
	s.log.Info("user role changed", "user_id", id, "role", req.Role, "by", auth.UserFrom(r.Context()).Username)
	w.WriteHeader(http.StatusNoContent)
}

// revokeUserSessions signs another account out of every browser.
func (s *Server) revokeUserSessions(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if id == auth.UserFrom(r.Context()).ID {
		writeError(w, http.StatusBadRequest, "要退出自己的其他登录，请修改密码")
		return
	}
	u, err := s.store.UserByID(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.DeleteUserSessions(r.Context(), u.Username); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) resetUserPassword(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if id == auth.UserFrom(r.Context()).ID {
		writeError(w, http.StatusBadRequest, "修改自己的密码请使用“修改密码”，需要验证当前密码")
		return
	}
	var req struct {
		Password string `json:"password"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Password) < minPassword {
		writeError(w, http.StatusBadRequest, "密码至少 8 位")
		return
	}
	u, err := s.store.UserByID(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.SetPassword(r.Context(), id, auth.HashPassword(req.Password)); err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.store.DeleteUserSessions(r.Context(), u.Username); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if id == auth.UserFrom(r.Context()).ID {
		writeError(w, http.StatusBadRequest, "不能删除当前登录的账户")
		return
	}
	if err := s.store.DeleteUser(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listKeys(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	// administrators manage every key, viewers only their own
	var owner int64
	if !isAdmin(r) {
		owner = auth.UserFrom(r.Context()).ID
	}
	keys, err := s.store.ListAPIKeys(r.Context(), owner)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, keys)
}

func (s *Server) createKey(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	var req struct {
		Name        string `json:"name"`
		ExpiresDays int    `json:"expires_days"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 64 {
		writeError(w, http.StatusBadRequest, "名称为 1–64 个字符")
		return
	}
	if req.ExpiresDays < 0 || req.ExpiresDays > 3650 {
		writeError(w, http.StatusBadRequest, "有效期为 0–3650 天")
		return
	}
	key, prefix, hash := auth.NewAPIKey()
	k := &store.APIKey{UserID: auth.UserFrom(r.Context()).ID, Username: auth.UserFrom(r.Context()).Username, Name: req.Name, Prefix: prefix}
	if req.ExpiresDays > 0 {
		k.ExpiresAt = time.Now().Add(time.Duration(req.ExpiresDays) * 24 * time.Hour).UnixMilli()
	}
	if err := s.store.CreateAPIKey(r.Context(), k, hash); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"key": key, "api_key": k})
}

func (s *Server) deleteKey(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	var owner int64
	if !isAdmin(r) {
		owner = auth.UserFrom(r.Context()).ID
	}
	if err := s.store.DeleteAPIKey(r.Context(), id, owner); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
