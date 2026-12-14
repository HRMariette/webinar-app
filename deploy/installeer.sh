#!/usr/bin/env bash
# Eenmalige installatie op een verse Ubuntu-server (bijv. Hetzner).
# Gebruik:  bash deploy/installeer.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null; then
  echo "Docker installeren…"
  curl -fsSL https://get.docker.com | sh
fi

if [ ! -f .env ]; then
  read -rp "Webadres van je webinar (bijv. webinar.jouwsite.nl): " DOMAIN
  read -rp "Naam die bovenaan staat (bijv. Mijn Webinar): " BRAND
  read -rsp "Kies je host-wachtwoord: " PW; echo
  cat > .env <<ENV
DOMAIN=$DOMAIN
HOST_PASSWORD=$PW
BRAND_NAME=$BRAND
BRAND_COLOR=#7c3aed
BRAND_LOGO=
LIVEKIT_API_KEY=API$(openssl rand -hex 6)
LIVEKIT_API_SECRET=$(openssl rand -hex 32)
ENV
  chmod 600 .env
fi

# Firewall: web, en de poorten voor video
if command -v ufw >/dev/null; then
  ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp
  ufw allow 7881/tcp; ufw allow 50000:60000/udp
fi

docker compose up -d --build
echo
echo "Klaar! Ga naar https://$(grep ^DOMAIN= .env | cut -d= -f2)/host om in te loggen."
