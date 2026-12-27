#!/usr/bin/env bash
set -euo pipefail

FORCE=false
SKIP_BACKUP=false

usage() {
  cat <<'EOF'
Uso: ./scripts/deploy-homelab.sh [opções]

Atualiza o Stock Pulse no homelab usando as imagens pré-compiladas do GHCR (ghcr.io):
  - Evita execuções simultâneas (flock)
  - Sai silenciosamente se não houver novo commit na branch configurada
  - Aguarda as imagens :sha-<commit> estarem publicadas no GHCR antes de atualizar
  - Faz backup automático do Postgres antes de aplicar novas migrations SQL
  - Executa git pull --ff-only, docker compose pull/up -d e valida /healthz

Opções:
  --force        Força pull e recriação mesmo sem novo commit
  --skip-backup  Pula o backup automático pré-migration do Postgres
  -h, --help     Exibe esta ajuda
EOF
}

for arg in "$@"; do
  case "$arg" in
    --force) FORCE=true ;;
    --skip-backup) SKIP_BACKUP=true ;;
    -h|--help) usage; exit 0 ;;
    *)
      echo "[deploy] Opção inválida: $arg" >&2
      usage >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LOCK_FILE="${LOCK_FILE:-/tmp/stock-pulse-deploy.lock}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

# Carrega .env sem sobrescrever variáveis já definidas no ambiente
load_env_file() {
  local env_file="$1"
  [[ -f "$env_file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    local key="${BASH_REMATCH[1]}"
    local val="${BASH_REMATCH[2]}"
    if [[ -n "${!key+x}" ]]; then
      continue
    fi
    if [[ "$val" =~ ^\"(.*)\"$ || "$val" =~ ^\'(.*)\'$ ]]; then
      val="${BASH_REMATCH[1]}"
    fi
    export "$key=$val"
  done < "$env_file"
}

load_env_file "$REPO_DIR/.env"

detect_ghcr_owner() {
  local remote_url
  remote_url="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
  if [[ "$remote_url" =~ github\.com[:/]([^/]+)/[^/]+(\.git)?$ ]]; then
    printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]'
  fi
}

BRANCH="${DEPLOY_BRANCH:-master}"
GHCR_OWNER="${GHCR_OWNER:-$(detect_ghcr_owner)}"
if [[ -z "$GHCR_OWNER" ]]; then
  echo "[deploy] Não foi possível determinar GHCR_OWNER. Defina GHCR_OWNER no .env." >&2
  exit 1
fi
IMAGE_TAG="${IMAGE_TAG:-latest}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_DIR/backups/postgres}"
BACKUP_RETENTION="${BACKUP_RETENTION:-5}"
HEALTHCHECK_TIMEOUT="${HEALTHCHECK_TIMEOUT:-45}"

COMPOSE_CMD=(
  docker compose
  -f "$REPO_DIR/docker-compose.yml"
  -f "$REPO_DIR/docker-compose.prod.yml"
  -f "$REPO_DIR/docker-compose.ghcr.yml"
)

log() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [deploy] $*"
}

notify_telegram() {
  local text="$1"
  if [[ -z "${TELEGRAM_BOT_TOKEN:-}" || -z "${DEPLOY_TELEGRAM_CHAT_ID:-}" ]]; then
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    return 0
  fi
  curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
    --data-urlencode "chat_id=${DEPLOY_TELEGRAM_CHAT_ID}" \
    --data-urlencode "text=${text}" \
    >/dev/null 2>&1 || true
}

DEPLOY_STARTED=false
SHORT_SHA="unknown"

on_error() {
  local exit_code=$?
  local line_no="$1"
  if [[ "$DEPLOY_STARTED" == "true" ]]; then
    log "Falha no deploy (linha ${line_no}, código ${exit_code})."
    notify_telegram "❌ Falha no deploy do Stock Pulse (commit ${SHORT_SHA}, linha ${line_no}, código ${exit_code})."
  fi
  exit "$exit_code"
}
trap 'on_error $LINENO' ERR

cd "$REPO_DIR"

git fetch origin "$BRANCH" --quiet

LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"
SHORT_SHA="$(git rev-parse --short=7 "origin/$BRANCH")"

if [[ "$FORCE" == "false" && "$LOCAL_SHA" == "$REMOTE_SHA" ]]; then
  exit 0
fi

# Garante que as imagens do commit já foram publicadas antes de atualizar o código
if [[ "$FORCE" == "false" || "$IMAGE_TAG" == "latest" ]]; then
  BACKEND_SHA_IMG="ghcr.io/${GHCR_OWNER}/stock-pulse-backend:sha-${SHORT_SHA}"
  FRONTEND_SHA_IMG="ghcr.io/${GHCR_OWNER}/stock-pulse-frontend:sha-${SHORT_SHA}"
  if ! docker manifest inspect "$BACKEND_SHA_IMG" >/dev/null 2>&1 || \
     ! docker manifest inspect "$FRONTEND_SHA_IMG" >/dev/null 2>&1; then
    log "Imagens para ${SHORT_SHA} ainda não estão disponíveis no GHCR. Tentará novamente no próximo ciclo."
    exit 0
  fi
fi

# Evita sobrescrever alterações locais em arquivos versionados
if ! git diff --quiet || ! git diff --cached --quiet; then
  log "Working tree possui alterações locais não commitadas. Deploy abortado."
  exit 1
fi

DEPLOY_STARTED=true
log "Iniciando deploy da branch '${BRANCH}' (${LOCAL_SHA:0:7} -> ${SHORT_SHA}, tag: ${IMAGE_TAG})..."

# Backup automático do Postgres se houver mudanças em backend/migrations/
MIGRATION_CHANGES=""
if [[ "$LOCAL_SHA" != "$REMOTE_SHA" ]]; then
  MIGRATION_CHANGES="$(git diff --name-only "$LOCAL_SHA" "$REMOTE_SHA" -- backend/migrations/ || true)"
fi

if [[ "$SKIP_BACKUP" == "false" && -n "$MIGRATION_CHANGES" ]]; then
  if "${COMPOSE_CMD[@]}" ps --status running --services 2>/dev/null | grep -qx "db"; then
    mkdir -p "$BACKUP_DIR"
    BACKUP_FILE="${BACKUP_DIR}/pre-migrate-${SHORT_SHA}-$(date -u +%Y%m%d%H%M%S).sql.gz"
    log "Novas migrations detectadas. Gerando backup em ${BACKUP_FILE}..."
    if ! "${COMPOSE_CMD[@]}" exec -T db pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | gzip > "$BACKUP_FILE"; then
      rm -f "$BACKUP_FILE"
      log "Falha ao gerar backup pré-migration."
      exit 1
    fi
    # Mantém apenas os últimos N backups
    mapfile -t old_backups < <(ls -1t "${BACKUP_DIR}"/pre-migrate-*.sql.gz 2>/dev/null | tail -n +"$((BACKUP_RETENTION + 1))" || true)
    if [[ "${#old_backups[@]}" -gt 0 ]]; then
      rm -f "${old_backups[@]}"
    fi
    log "Backup concluído e retenção aplicada (últimos ${BACKUP_RETENTION})."
  else
    log "Aviso: container 'db' não está em execução; pulando backup pré-migration."
  fi
fi

git pull --ff-only origin "$BRANCH"

log "Baixando imagens ${IMAGE_TAG} do GHCR..."
IMAGE_TAG="$IMAGE_TAG" GHCR_OWNER="$GHCR_OWNER" "${COMPOSE_CMD[@]}" pull backend frontend

log "Atualizando containers..."
IMAGE_TAG="$IMAGE_TAG" GHCR_OWNER="$GHCR_OWNER" "${COMPOSE_CMD[@]}" up -d

log "Aguardando healthcheck do backend (/healthz)..."
DEADLINE=$(( $(date +%s) + HEALTHCHECK_TIMEOUT ))
HEALTHY=false
while [[ $(date +%s) -lt "$DEADLINE" ]]; do
  if "${COMPOSE_CMD[@]}" exec -T backend wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    HEALTHY=true
    break
  fi
  sleep 3
done

if [[ "$HEALTHY" != "true" ]]; then
  log "Backend não respondeu ao /healthz em ${HEALTHCHECK_TIMEOUT}s."
  exit 1
fi

docker image prune -f >/dev/null 2>&1 || true

COMMIT_MSG="$(git log -1 --pretty=%s)"
log "Deploy concluído com sucesso: ${SHORT_SHA} — ${COMMIT_MSG}"
notify_telegram "✅ Stock Pulse atualizado no homelab (${SHORT_SHA}): ${COMMIT_MSG}"
