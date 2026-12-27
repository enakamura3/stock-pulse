# Deploy Automático no Homelab (GHCR + `systemd timer`)

Este guia descreve como configurar o homelab para atualizar o **Stock Pulse** automaticamente usando as imagens pré-compiladas publicadas no **GitHub Container Registry (`ghcr.io`)**, sem abrir portas no roteador e sem guardar credenciais do homelab no GitHub.

## 1. Pré-requisitos
- Docker Engine e **Docker Compose v2** instalados no homelab.
- Repositório clonado no servidor (ex.: `/opt/stock-pulse`).
- Pacotes `stock-pulse-backend` e `stock-pulse-frontend` na aba **Packages** do GitHub:
  - Se estiverem **públicos**, nenhum login é necessário.
  - Se estiverem **privados**, faça login uma única vez no servidor com um PAT (`read:packages`):
    ```bash
    echo "SEU_PAT_READ_PACKAGES" | docker login ghcr.io -u SEU_USUARIO_GITHUB --password-stdin
    ```

## 2. Configurar o `.env` no homelab
Adicione no `/opt/stock-pulse/.env`:

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
GHCR_OWNER=seu-usuario-github

# Opcional: notificação no Telegram após deploy ou falha
# DEPLOY_TELEGRAM_CHAT_ID=123456789
```

> Com `COMPOSE_FILE` definido, qualquer `docker compose up -d` ou `docker compose ps` manual já usa o perfil de produção com as imagens do `ghcr.io` (e `docker compose up -d --build` continua disponível como fallback para build local).

## 3. Instalar e ativar o `systemd timer`
Ajuste o usuário e o diretório caso não sejam `/opt/stock-pulse`:

```bash
sudo cp deploy/systemd/stock-pulse-deploy.service /etc/systemd/system/
sudo cp deploy/systemd/stock-pulse-deploy.timer /etc/systemd/system/
sudo sed -i "s|SEU_USUARIO|$(whoami)|g" /etc/systemd/system/stock-pulse-deploy.service
sudo sed -i "s|/opt/stock-pulse|$(pwd)|g" /etc/systemd/system/stock-pulse-deploy.service

sudo systemctl daemon-reload
sudo systemctl enable --now stock-pulse-deploy.timer
```

Verificar status e próximo disparo:
```bash
systemctl status stock-pulse-deploy.timer
systemctl list-timers stock-pulse-deploy.timer
```

## 4. Como funciona em cada ciclo (a cada 1 minuto)
O script [deploy-homelab.sh](../scripts/deploy-homelab.sh):
1. Usa `flock` para impedir execuções sobrepostas.
2. Faz `git fetch origin master` — se não houver commit novo, sai silenciosamente sem poluir logs.
3. Confirma via `docker manifest inspect` se as imagens `:sha-<commit>` já foram publicadas pelo GitHub Actions; se ainda estiverem em build, aguarda o próximo minuto.
4. Detecta mudanças em `backend/migrations/` e, quando houver, gera backup comprimido em `backups/postgres/` (mantendo os últimos 5 arquivos).
5. Executa `git pull --ff-only`, `docker compose pull backend frontend` e `docker compose up -d` (executando o `migrate up` de forma idempotente).
6. Aguarda o healthcheck interno `http://127.0.0.1:8080/healthz`, remove imagens órfãs (`docker image prune -f`) e envia alerta opcional no Telegram.

## 5. Operações úteis
- **Ver logs de deploy:**
  ```bash
  journalctl -u stock-pulse-deploy.service -n 50 --no-pager
  ```
- **Forçar deploy manual agora:**
  ```bash
  ./scripts/deploy-homelab.sh --force
  ```
- **Rollback rápido para um commit anterior:**
  ```bash
  IMAGE_TAG=sha-<commit> docker compose up -d
  ```
  *(Para impedir que o timer volte para `latest` durante a investigação, pause-o com `sudo systemctl stop stock-pulse-deploy.timer`.)*
- **Restaurar um backup pré-migration:**
  ```bash
  gunzip -c backups/postgres/pre-migrate-<arquivo>.sql.gz | docker compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
  ```
