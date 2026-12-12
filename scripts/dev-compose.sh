# Felles Compose-kommando for lokal bench. Kalleren setter WORK.
if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  DC=(docker compose)
  RT=docker
elif command -v podman-compose >/dev/null; then
  DC=(podman-compose)
  RT=podman
elif podman compose version >/dev/null 2>&1; then
  DC=(podman compose)
  RT=podman
else
  echo "Installer Docker Compose eller Podman med Compose." >&2
  exit 1
fi

dc() { (cd "$WORK" && "${DC[@]}" -f compose.yml "$@"); }
