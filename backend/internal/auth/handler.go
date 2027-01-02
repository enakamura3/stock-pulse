package auth

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/onigiri/stock-pulse/backend/internal/config"
	"github.com/onigiri/stock-pulse/backend/internal/httputils"
)

type contextKey string

// Chaves usadas para armazenar e resgatar o ID e o papel (role) do usuário autenticado no contexto HTTP.
const (
	UserIDKey   contextKey = "user_id"
	UserRoleKey contextKey = "user_role"
)

// Constantes de papéis de usuário (RBAC)
const (
	RoleUser  = "USER"
	RoleAdmin = "ADMIN"
)

// AuthService define os casos de uso de autenticação que o Handler pode consumir.
type AuthService interface {
	Register(ctx context.Context, name, email, password string) (*User, error)
	Login(ctx context.Context, email, password string) (*User, string, string, error)
	RevokeRefreshToken(ctx context.Context, token string) error
	ValidateRefreshToken(ctx context.Context, token string) (string, error)
	RotateRefreshToken(ctx context.Context, oldToken string) (string, string, error)
	GetUserByID(ctx context.Context, id string) (*User, error)
	GenerateAccessToken(user *User) (string, error)
	GenerateRefreshToken(ctx context.Context, userID string) (string, error)
	UpdateProfile(ctx context.Context, id, name, email string) (*User, error)
	UpdatePassword(ctx context.Context, id, currentPassword, newPassword string) error
	DeleteUser(ctx context.Context, id, currentPassword string) error
	ListUsers(ctx context.Context) ([]*User, error)
	UpdateUserRole(ctx context.Context, callerID, targetID, newRole string) error
}

// Handler expõe os métodos HTTP da API de Autenticação.
type Handler struct {
	service         AuthService
	cookieSecure    bool
	accessTokenTTL  time.Duration
	refreshTokenTTL time.Duration
}

// NewHandler cria uma nova instância de Handler.
func NewHandler(service AuthService) *Handler {
	// Em modo de desenvolvimento local, cookieSecure pode ser desativado para permitir testes sem HTTPS
	cookieSecure := config.Envs.Env != "development"

	accessTTL := config.Envs.JWTAccessTokenTTL
	if accessTTL <= 0 {
		accessTTL = 15 * time.Minute
	}
	refreshTTL := config.Envs.JWTRefreshTokenTTL
	if refreshTTL <= 0 {
		refreshTTL = 12 * time.Hour
	}

	return &Handler{
		service:         service,
		cookieSecure:    cookieSecure,
		accessTokenTTL:  accessTTL,
		refreshTokenTTL: refreshTTL,
	}
}

type registerPayload struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

type loginPayload struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Register lida com o registro de novos usuários.
func (h *Handler) Register(w http.ResponseWriter, r *http.Request) {
	var payload registerPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
		return
	}

	user, err := h.service.Register(r.Context(), payload.Name, payload.Email, payload.Password)
	if err != nil {
		slog.Warn("Falha no registro", "email", payload.Email, "error", err.Error())
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusCreated, user)
}

// Login lida com a autenticação e injeção de Cookies HttpOnly.
func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var payload loginPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
		return
	}

	user, accessToken, refreshToken, err := h.service.Login(r.Context(), payload.Email, payload.Password)
	if err != nil {
		slog.Warn("Falha de autenticação", "email", payload.Email, "error", err.Error())
		if strings.Contains(strings.ToLower(err.Error()), "muitas tentativas") {
			httputils.RespondWithError(w, http.StatusTooManyRequests, err.Error())
			return
		}
		httputils.RespondWithError(w, http.StatusUnauthorized, err.Error())
		return
	}

	h.setTokenCookies(w, accessToken, refreshToken)
	httputils.RespondWithJSON(w, http.StatusOK, user)
}

// Logout limpa os cookies e invalida o refresh token no Redis.
func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("refresh_token")
	if err == nil && cookie != nil {
		_ = h.service.RevokeRefreshToken(r.Context(), cookie.Value)
	}

	h.clearTokenCookies(w)
	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Logout efetuado com sucesso"})
}

// Refresh renova o access_token e rotaciona o refresh_token (RTR).
func (h *Handler) Refresh(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("refresh_token")
	if err != nil || cookie == nil {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Sessão não encontrada. Faça login novamente.")
		return
	}

	userID, newRefreshToken, err := h.service.RotateRefreshToken(r.Context(), cookie.Value)
	if err != nil {
		h.clearTokenCookies(w)
		httputils.RespondWithError(w, http.StatusUnauthorized, err.Error())
		return
	}

	user, err := h.service.GetUserByID(r.Context(), userID)
	if err != nil {
		h.clearTokenCookies(w)
		httputils.RespondWithError(w, http.StatusUnauthorized, "Usuário não encontrado.")
		return
	}

	newAccessToken, err := h.service.GenerateAccessToken(user)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao gerar credenciais de acesso.")
		return
	}

	// Injeta ambos os cookies atualizados (Access Token renovado + Novo Refresh Token rotacionado)
	h.setTokenCookies(w, newAccessToken, newRefreshToken)
	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Sessão renovada com sucesso"})
}

// UserIDFromContext extrai o ID do usuário autenticado do contexto HTTP.
func UserIDFromContext(ctx context.Context) (string, bool) {
	userID, ok := ctx.Value(UserIDKey).(string)
	return userID, ok && userID != ""
}

// RequireUserID extrai o ID do usuário autenticado ou responde HTTP 401 JSON padrão.
func RequireUserID(w http.ResponseWriter, r *http.Request) (string, bool) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return "", false
	}
	return userID, true
}

// Me retorna as informações do usuário autenticado no contexto HTTP.
func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	userID, ok := RequireUserID(w, r)
	if !ok {
		return
	}

	user, err := h.service.GetUserByID(r.Context(), userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusNotFound, "Usuário não encontrado")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, user)
}

// setTokenCookies injeta os cookies access_token e refresh_token.
func (h *Handler) setTokenCookies(w http.ResponseWriter, accessToken, refreshToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     "access_token",
		Value:    accessToken,
		Path:     "/",
		Expires:  time.Now().Add(h.accessTokenTTL),
		MaxAge:   int(h.accessTokenTTL.Seconds()),
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	http.SetCookie(w, &http.Cookie{
		Name:     "refresh_token",
		Value:    refreshToken,
		Path:     "/",
		Expires:  time.Now().Add(h.refreshTokenTTL),
		MaxAge:   int(h.refreshTokenTTL.Seconds()),
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

// clearTokenCookies define Max-Age=-1 para expirar e remover os cookies no browser.
func (h *Handler) clearTokenCookies(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     "access_token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	http.SetCookie(w, &http.Cookie{
		Name:     "refresh_token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

type updateProfilePayload struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

type updatePasswordPayload struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

type deleteUserPayload struct {
	CurrentPassword string `json:"current_password"`
}

// UpdateProfile atualiza as informações do usuário.
func (h *Handler) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	userID, ok := RequireUserID(w, r)
	if !ok {
		return
	}

	var payload updateProfilePayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
		return
	}

	user, err := h.service.UpdateProfile(r.Context(), userID, payload.Name, payload.Email)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, user)
}

// UpdatePassword altera a senha do usuário logado.
func (h *Handler) UpdatePassword(w http.ResponseWriter, r *http.Request) {
	userID, ok := RequireUserID(w, r)
	if !ok {
		return
	}

	var payload updatePasswordPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
		return
	}

	err := h.service.UpdatePassword(r.Context(), userID, payload.CurrentPassword, payload.NewPassword)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	// Emite uma nova sessão para o dispositivo atual após revogar todas as sessões anteriores
	user, err := h.service.GetUserByID(r.Context(), userID)
	if err == nil && user != nil {
		accessToken, errAcc := h.service.GenerateAccessToken(user)
		refreshToken, errRef := h.service.GenerateRefreshToken(r.Context(), userID)
		if errAcc == nil && errRef == nil {
			h.setTokenCookies(w, accessToken, refreshToken)
		}
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Senha atualizada com sucesso"})
}

// DeleteUser exclui a conta do usuário e limpa os cookies.
func (h *Handler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	userID, ok := RequireUserID(w, r)
	if !ok {
		return
	}

	var payload deleteUserPayload
	if r.Body != nil {
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
			return
		}
	}

	cookie, err := r.Cookie("refresh_token")
	if err == nil && cookie != nil {
		_ = h.service.RevokeRefreshToken(r.Context(), cookie.Value)
	}

	err = h.service.DeleteUser(r.Context(), userID, payload.CurrentPassword)
	if err != nil {
		if strings.Contains(err.Error(), "senha") || strings.Contains(err.Error(), "usuário não encontrado") {
			httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
			return
		}
		slog.Error("falha ao excluir conta de usuário", "user_id", userID, "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao excluir conta de usuário")
		return
	}

	h.clearTokenCookies(w)
	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Conta excluída com sucesso"})
}

// ListUsersAdmin retorna a lista de todos os usuários para administração.
func (h *Handler) ListUsersAdmin(w http.ResponseWriter, r *http.Request) {
	users, err := h.service.ListUsers(r.Context())
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Falha ao listar usuários")
		return
	}
	httputils.RespondWithJSON(w, http.StatusOK, users)
}

type updateUserRolePayload struct {
	Role string `json:"role"`
}

// UpdateUserRoleAdmin atualiza o papel (role) de um usuário alvo.
func (h *Handler) UpdateUserRoleAdmin(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")
	if strings.TrimSpace(targetID) == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID do usuário é obrigatório")
		return
	}

	var payload updateUserRolePayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Corpo da requisição inválido")
		return
	}

	var callerID string
	if val := r.Context().Value(UserIDKey); val != nil {
		if id, ok := val.(string); ok {
			callerID = id
		}
	}

	if err := h.service.UpdateUserRole(r.Context(), callerID, targetID, payload.Role); err != nil {
		if strings.Contains(err.Error(), "não encontrado") {
			httputils.RespondWithError(w, http.StatusNotFound, err.Error())
			return
		}
		if strings.Contains(err.Error(), "papel inválido") || strings.Contains(err.Error(), "não é possível revogar") {
			httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
			return
		}
		httputils.RespondWithError(w, http.StatusInternalServerError, "Falha ao atualizar papel do usuário")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Papel do usuário atualizado com sucesso"})
}
