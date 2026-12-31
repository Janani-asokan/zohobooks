#!/usr/bin/env bash
# Runs every 5 minutes (systemd timer). Deploys new GitHub commits, and heals the server: when the app isn't
# answering, or a database copy is still pending, it rebuilds and restarts.
set -uo pipefail
ROOT=/opt/corpus360
# One run at a time: a timer run starting the app while a manual run was copying the database broke the schema.
exec 9>/run/corpus360.lock
flock -n 9 || { echo "$(date -Is) another update or restore is running; skipped"; exit 0; }
cd "$ROOT/src" || exit 1
# Both of these used to fail quietly and leave REMOTE equal to LOCAL, so the script decided there was nothing to
# deploy and printed success -- while the site sat on a commit from days before. Say so instead, loudly, and stop:
# a deploy that cannot see the remote has not succeeded, and nothing downstream should pretend otherwise.
if ! FETCH_ERR=$(git fetch origin 2>&1); then
  echo "$(date -Is) ERROR: cannot fetch from GitHub, so this server cannot see new commits. Nothing was deployed."
  echo "$FETCH_ERR" | sed 's/^/    /'
  echo "    Check the remote: git -C $ROOT/src remote -v  (an https:// remote cannot authenticate without a token;"
  echo "    use git@github.com:OWNER/REPO.git with the deploy key)"
  exit 1
fi
LOCAL=$(git rev-parse HEAD)
if ! REMOTE=$(git rev-parse '@{u}' 2>/dev/null); then
  echo "$(date -Is) ERROR: this checkout tracks no remote branch, so there is nothing to deploy from."
  echo "    On: $(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo 'a detached HEAD')"
  echo "    Fix: git -C $ROOT/src branch --set-upstream-to=origin/<branch>"
  exit 1
fi
healthy() { curl -fsS -m 5 http://127.0.0.1/api/health >/dev/null 2>&1; }
# What was last seen actually running, which is not the same as what the checkout says.
#
# The reset to the new commit happens long before the image is built, so a run that reset and then failed to
# pull or build left the checkout on the new commit with the old image still serving. The next run compared
# the checkout against the remote, found them equal, saw a healthy app and exited without a word -- and the
# site stayed on the old code, quietly, for as long as nobody looked. Only the check at the end of this
# script, which compares the image the app is really running, is allowed to write this file. A deploy that
# did not finish therefore gets tried again in five minutes instead of being mistaken for one that did.
DEPLOYED=$(cat "$ROOT/deployed" 2>/dev/null || true)
if [ "$LOCAL" = "$REMOTE" ] && [ "$DEPLOYED" = "$REMOTE" ] && [ "${1:-}" != "--force" ] && healthy && [ ! -s "$ROOT/restore-from" ]; then exit 0; fi
echo "$(date -Is) updating $LOCAL -> $REMOTE"
# Rebuilding takes 20+ minutes of the server's single CPU and slows the live site meanwhile: skip it when the new
# commits only touch what the server doesn't run (the phone app, docs, CI). Settings and scripts still apply.
CHANGED=$(git diff --name-only "$LOCAL" "$REMOTE" 2>/dev/null)
NEEDS_BUILD=1
if [ -n "$CHANGED" ] && [ "${1:-}" != "--force" ] && healthy && [ ! -s "$ROOT/restore-from" ] && \
   ! echo "$CHANGED" | grep -qvE '^(mobile/|e2e/|docs/|\.github/|[^/]+\.md$|deploy/digitalocean/[^/]+\.md$|\.env\.app$)'; then
  NEEDS_BUILD=0
fi
# The image is built on GitHub (.github/workflows/server-image.yml) and only downloaded here: building on this
# 1-CPU, 1 GB server took 20+ minutes and slowed the live site. While GitHub is still building this commit, keep the
# current version running and try again on the next run (5 minutes). If GitHub's build failed, or the image can't
# be downloaded (the package isn't public), build here as before so updates never get stuck.
IMAGE=ghcr.io/janani-asokan/zohobooks-server
PULLED=0

# Free kilobytes on /, which is the only disk here.
free_kb() { df -P / | awk 'NR==2 {print $4}'; }
# How much room a deploy needs before it starts: the image is around 1 GB and docker unpacks it beside the copy
# it already has, so anything under this is asking for a half-finished pull.
NEED_KB=6291456   # 6 GB
# Makes room before pulling, not after.
#
# This is here because of a deploy that looked like a success and was not. Old images had built up to 9 GB, the
# pull failed for want of space, the script fell through to the image already on disk, and `docker compose up`
# restarted the app on week-old code -- logging a perfectly healthy start while the site served the wrong
# version. Twice. Cleaning up only after a deploy cannot help the deploy that is short of space now, and a
# seven-day age filter never touched images from yesterday's three deploys, which is where the 9 GB came from.
#
# Nothing a running container uses is removed by any of this -- not the live app image, and no volume, so the
# database is never in scope. Each step is tried only if the one before it did not free enough.
make_room() {
  [ "$(free_kb)" -ge "$NEED_KB" ] && return 0
  echo "$(date -Is) only $(( $(free_kb) / 1024 )) MB free; clearing docker leftovers before the pull"
  docker image prune -af --filter 'until=168h' >/dev/null 2>&1 || true
  docker builder prune -af --filter 'unused-for=168h' >/dev/null 2>&1 || true
  [ "$(free_kb)" -ge "$NEED_KB" ] && { echo "    freed enough: $(( $(free_kb) / 1024 )) MB"; return 0; }
  # Still short: drop every image no container is using, whatever its age, and the whole build cache.
  docker image prune -af >/dev/null 2>&1 || true
  docker builder prune -af >/dev/null 2>&1 || true
  echo "    after a full clean-up: $(( $(free_kb) / 1024 )) MB free"
  [ "$(free_kb)" -ge "$NEED_KB" ] || echo "    WARNING: still under $(( NEED_KB / 1024 )) MB. Something other than docker is filling the disk: du -xh --max-depth=2 / | sort -h | tail"
}
if [ "$NEEDS_BUILD" = 1 ]; then
  # The newest commit may only touch what GitHub doesn't build an image for (the phone app, docs): then the image of
  # the last commit that changed the server is the same thing.
  BASE=$(git log -1 --format=%H "$REMOTE" -- . ':!mobile' ':!e2e' ':!docs' ':!*.md' ':!.env.app' ':!.github/workflows/corpuslite.yml' 2>/dev/null)
  make_room
  if PULL_ERR=$(docker pull -q "$IMAGE:$REMOTE" 2>&1); then
    PULLED=1; echo "downloaded the ready-made image for $REMOTE"
  elif [ -n "$BASE" ] && [ "$BASE" != "$REMOTE" ] && docker pull -q "$IMAGE:$BASE" >/dev/null 2>&1; then
    PULLED=1; docker tag "$IMAGE:$BASE" "$IMAGE:$REMOTE"; echo "downloaded the ready-made image for $BASE (later commits don't change the server)"
  else
    # Said out loud. A pull that fails for want of disk, or for a login, used to leave no trace at all, and the
    # next line of output was a cheerful restart on the old image.
    [ -n "${PULL_ERR:-}" ] && echo "could not download $IMAGE:$REMOTE -- $(echo "$PULL_ERR" | tail -2 | tr '\n' ' ')"
    RUN=$(curl -fsS -m 15 "https://api.github.com/repos/Janani-asokan/zohobooks/actions/workflows/server-image.yml/runs?head_sha=$REMOTE&per_page=1" 2>/dev/null \
      | python3 -c 'import json,sys; r=(json.load(sys.stdin).get("workflow_runs") or [{}])[0]; print(r.get("status","none"), r.get("conclusion") or "")' 2>/dev/null || echo "unknown")
    AGE=$(( $(date +%s) - $(git log -1 --format=%ct "$REMOTE" 2>/dev/null || date +%s) ))
    case "$RUN" in
      queued*|in_progress*|waiting*|pending*|requested*)
        if [ "$AGE" -lt 3600 ] && healthy; then echo "$(date -Is) GitHub is still building $REMOTE; keeping the current version, will check again"; exit 0; fi ;;
      "completed success")
        echo "GitHub built $REMOTE but the image can't be downloaded: make the zohobooks-server package public on GitHub. Building here instead." ;;
    esac
  fi
fi

git reset -q --hard "$REMOTE"
# The app runs as an unprivileged user in the container: the code must be world-readable.
chmod -R a+rX "$ROOT/src"
install -m 755 deploy/digitalocean/update.sh /usr/local/bin/corpus360-update
install -m 755 deploy/digitalocean/backup.sh /usr/local/bin/corpus360-backup
install -m 755 deploy/digitalocean/restore.sh /usr/local/bin/corpus360-restore
install -m 755 deploy/digitalocean/reimport.sh /usr/local/bin/corpus360-reimport
cd deploy/digitalocean
DC="docker compose --env-file $ROOT/.env"
# What the app is running right now, read before anything re-points the tag underneath it. The check at the
# end compares against this, and the recreate below is decided by it.
WAS=$(docker inspect -f '{{.Image}}' "$(docker compose --env-file "$ROOT/.env" ps -q app 2>/dev/null | head -1)" 2>/dev/null || true)
if [ "$PULLED" = 1 ]; then docker tag "$IMAGE:$REMOTE" corpus360-app:latest
elif [ "$NEEDS_BUILD" = 1 ]; then $DC build app || { echo "build failed"; exit 1; }
else echo "only app/docs changes: no rebuild"; fi
/usr/local/bin/corpus360-restore || echo "database copy not done yet"
# Recreate the app ourselves when the image under it changed, instead of trusting compose to notice.
#
# It did not notice, twice. The pull succeeded, the tag was re-pointed, and compose still reported the app
# container as "Running" and left it on the old image -- so a deploy that downloaded the right thing served
# the previous build anyway. Asking for the recreate costs a couple of seconds and removes the guesswork;
# when the image really is unchanged, NOW equals WAS and this is an ordinary up.
NOW=$(docker image inspect -f '{{.Id}}' corpus360-app:latest 2>/dev/null || true)
if [ -n "$NOW" ] && [ "$NOW" != "${WAS:-}" ]; then
  echo "the app image changed, so the app container is being replaced"
  $DC up -d --force-recreate app
fi
$DC up -d
# Caddy reads its Caddyfile and site.env (domains) only when it starts: restart it when they changed, or on --force.
# Certificates are kept in its volume, so this takes a second.
if [ "${1:-}" = "--force" ] || echo "$CHANGED" | grep -qE '^deploy/digitalocean/(Caddyfile|site\.env)$'; then
  $DC up -d --force-recreate caddy && echo "web server reloaded (domains / Caddyfile)"
fi
# The 24 GB disk filled up once and stopped every deploy: a run leaves behind the old app image and, when it has
# to build here, a layer cache that nothing clears. Drop images no container uses and build cache older than a
# week; the running containers, their images and every volume (the database) are untouched.
# Did the app actually come up on the image this run prepared? Twice the answer was no and nothing said so:
# compose restarted the container on the image it already had, the app logged a healthy start, and the site
# served old code for the rest of the day. A deploy that did not deploy must not read as a success.
WANT=$(docker image inspect -f '{{.Id}}' corpus360-app:latest 2>/dev/null || echo unknown)
GOT=$(docker inspect -f '{{.Image}}' "$($DC ps -q app 2>/dev/null | head -1)" 2>/dev/null || echo unknown)
if [ "$WANT" = "unknown" ] || [ "$GOT" = "unknown" ]; then
  # "I could not check" is not "it is fine". Reading it as fine is how a stuck deploy passed for a whole day.
  echo "$(date -Is) WARNING: could not confirm which image the app is running, so this deploy is unverified."
  echo "    Check by hand: $DC ps -q app, then docker inspect -f '{{.Image}}' <id>"
elif [ "$WANT" != "$GOT" ]; then
  echo "$(date -Is) ERROR: the app is still running the previous image. The site has NOT been updated."
  echo "    wanted $WANT"
  echo "    running $GOT"
  echo "    Try: cd $ROOT/src/deploy/digitalocean && $DC up -d --force-recreate app"
else
  # The image is right; this says the files it serves are too, which is what the site actually shows.
  BUNDLE=$(docker exec "$($DC ps -q app | head -1)" sh -c "grep -o 'assets/index-[A-Za-z0-9_-]*\.js' /app/dist/index.html | head -1" 2>/dev/null || true)
  [ -n "$BUNDLE" ] && echo "serving $BUNDLE"
  # Only here, where the running image has been confirmed, is the commit recorded as deployed.
  echo "$REMOTE" > "$ROOT/deployed"
fi

docker image prune -af --filter 'until=168h' >/dev/null
docker builder prune -af --filter 'unused-for=168h' >/dev/null 2>&1 || true
AVAIL=$(df -P / | awk 'NR==2 {print $4}')
[ "${AVAIL:-0}" -lt 2097152 ] && echo "$(date -Is) WARNING: less than 2 GB free on /; the next deploy may fail"
echo "$(date -Is) running $(git -C "$ROOT/src" rev-parse --short HEAD)"
