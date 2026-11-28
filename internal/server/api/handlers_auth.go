package api

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if !readJSON(w, r, &req) {
		return
	}
	ip := s.ClientIP(r)
	if s.throttled(w, ip, req.Username) {
		return
	}
	u, err := s.auth.Login(r.Context(), w, req.Username, req.Password)
	if errors.Is(err, auth.ErrInvalidCredentials) {
		s.throttle.Fail(ip, req.Username)
		s.log.Warn("login failed", "user", req.Username, "ip", ip)
		writeError(w, http.StatusUnauthorized, "用户名或密码错误")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.throttle.Reset(ip, req.Username)
	writeJSON(w, http.StatusOK, u)
}

// throttled answers 429 while too many recent password attempts failed for
// this address or account.
func (s *Server) throttled(w http.ResponseWriter, ip, username string) bool {
	wait := s.throttle.Wait(ip, username)
	if wait <= 0 {
		return false
	}
	secs := int((wait + time.Second - 1) / time.Second)
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	msg := fmt.Sprintf("尝试次数过多，请 %d 秒后再试", secs)
	if secs >= 60 {
		msg = fmt.Sprintf("尝试次数过多，请 %d 分钟后再试", (secs+59)/60)
	}
	writeError(w, http.StatusTooManyRequests, msg)
	return true
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	s.auth.Logout(r.Context(), w, r)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, auth.UserFrom(r.Context()))
}
