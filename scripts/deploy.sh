#!/usr/bin/env bash
# Deploy the backend on the server.
#
# Usage (from the moxbnb-back folder):
#   bash scripts/deploy.sh                # deploy the current branch
#   bash scripts/deploy.sh <branch-name>  # switch to <branch-name> and deploy it
#
# Steps: fetch the code, install dependencies, type-check, build, restart the
# PM2 process that runs this folder, then check /health.
# Nothing is restarted if the type-check fails, so the running API stays up.
set -euo pipefail

cd "$(dirname "$0")/.."
APP_DIR="$(pwd)"
BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"

echo "==> Code: branch $BRANCH"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git pull --ff-only origin "$BRANCH"
echo "    commit: $(git log --oneline -1)"

echo "==> Dependencies"
npm ci --include=dev --no-audit --no-fund

echo "==> Type-check (the API is not touched if this fails)"
npx tsc --noEmit -p .

echo "==> Build"
npm run build

echo "==> Restart"
if command -v pm2 >/dev/null 2>&1; then
  PM2_ID="$(pm2 jlist 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try {
        const list = JSON.parse(s);
        const p = list.find(x => x.pm2_env && x.pm2_env.pm_cwd === process.argv[1]);
        if (p) process.stdout.write(String(p.pm_id));
      } catch {}
    });' "$APP_DIR")"
  if [ -n "$PM2_ID" ]; then
    pm2 restart "$PM2_ID" --update-env
    pm2 save >/dev/null 2>&1 || true
  else
    echo "    No PM2 process runs this folder yet: starting one named moxbnb-back"
    pm2 start npm --name moxbnb-back -- start
    pm2 save >/dev/null 2>&1 || true
  fi
else
  echo "    PM2 is not installed: restart the API the way you usually start it (npm start)."
fi

echo "==> Health check"
PORT="$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | tr -d '\r" ' || true)"
PORT="${PORT:-3000}"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1; then
    echo "    OK: API answers on port $PORT"
    exit 0
  fi
  sleep 2
done
echo "    WARNING: no answer on http://localhost:$PORT/health"
echo "    Check the logs with: pm2 logs --lines 50"
exit 1
