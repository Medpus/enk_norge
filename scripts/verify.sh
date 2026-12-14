#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

case "${1:-}" in
  --python)
    python -m unittest -v \
      enk_norge.tests.test_norway_rules enk_norge.tests.test_ehf enk_norge.tests.test_saft \
      enk_norge.tests.test_posting_contract enk_norge.tests.test_year_end \
      enk_norge.tests.test_vat enk_norge.tests.test_deferrals enk_norge.tests.test_settlement
    exit
    ;;
  "") ;;
  *) echo "Bruk: bash scripts/verify.sh [--python]" >&2; exit 2 ;;
esac

command -v gitleaks >/dev/null || { echo "Installer Gitleaks først." >&2; exit 1; }
command -v npm >/dev/null || { echo "Installer Node.js og npm først." >&2; exit 1; }
gitleaks git --staged --redact=100 --no-banner

unset DOCKER_HOST CONTAINER_HOST CONTAINER_CONNECTION
export DOCKER_CONTEXT=default
unset COMPOSE_FILE COMPOSE_ENV_FILES COMPOSE_PROFILES COMPOSE_REMOVE_ORPHANS
source "$ROOT/scripts/dev-compose.sh"
WORK="$(mktemp -d /tmp/enk-verify-XXXXXXXX)"
export COMPOSE_PROJECT_NAME="${WORK##*/}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME,,}"
export ENK_DEV_DIR="$WORK" ENK_DEV_SITE=test.localhost
export ENK_DEV_HTTP_PORT="" ENK_DEV_SOCKETIO_PORT=""
export PLAYWRIGHT_SKIP_BROWSER_GC=1

cleanup() {
  local result=$?
  trap - EXIT
  if [ -f "$WORK/compose.yml" ] && ! dc down --volumes; then
    echo "Kunne ikke rydde Compose-prosjektet $COMPOSE_PROJECT_NAME i $WORK." >&2
    exit 1
  fi
  if ! rm -rf -- "$WORK"; then
    if [ "$RT" != docker ] || ! sudo rm -rf -- "$WORK"; then exit 1; fi
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

bash scripts/dev-setup.sh --verify "$WORK"
dev() { bash "$ROOT/scripts/dev.sh" "$@"; }
dev bench --site test.localhost migrate
dev bench --site test.localhost set-config -p allow_tests True
ENK_TEST_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')"
export ENK_TEST_PASSWORD
dev bench --site test.localhost execute enk_norge.tests.browser_fixture.seed --args "[\"$ENK_TEST_PASSWORD\"]"
socket_port="$(dc port frappe 9000 | tail -1 | awk -F: '{print $NF}')"
dev bench set-config -g -p developer_mode True
dev bench --site test.localhost set-config -p socketio_port "$socket_port"
dev bench --site test.localhost set-config host_name http://127.0.0.1:8000
dev start

http_port="$(dc port frappe 8000 | tail -1 | awk -F: '{print $NF}')"
export ENK_TEST_URL="http://test.localhost:$http_port"
ENK_TEST_ARTIFACTS="$(mktemp -d "${RUNNER_TEMP:-/tmp}/enk-browser-XXXXXXXX")"
export ENK_TEST_ARTIFACTS
echo "Nettleserresultater: $ENK_TEST_ARTIFACTS"
mkdir "$WORK/browser"
cp tests/browser/{package.json,package-lock.json,playwright.config.mjs} tests/browser/*.spec.mjs "$WORK/browser"
npm --prefix "$WORK/browser" ci
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  npm --prefix "$WORK/browser" exec -- playwright install --with-deps chromium
else
  npm --prefix "$WORK/browser" exec -- playwright install chromium
fi
browser_status=0
npm --prefix "$WORK/browser" test || browser_status=$?
dev bench --site test.localhost execute enk_norge.tests.runner.run
exit "$browser_status"
