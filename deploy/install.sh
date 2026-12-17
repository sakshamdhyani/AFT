#!/usr/bin/env bash
# AFT one-line installer (docs/build/09 §2). Native services only, no Docker.
#
#   curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh | sudo bash
#
# Supports Ubuntu 22.04 / 24.04 and Debian 12 on amd64 or arm64. Safe to run again: secrets, the
# database and settings are kept, and a newer release is unpacked next to the old one.
#
# Flags (each also accepts --flag=value):
#   --version X.Y.Z     release to install (default: latest GitHub release)
#   --tarball FILE      install from a local aft-X.Y.Z.tar.gz instead of downloading
#   --repo OWNER/NAME   GitHub repository with the releases (default: sakshamdhyani/AFT)
#   --data-dir DIR      landing pages, geo databases and buffers (default: /var/lib/aft)
#   --public-ip IPS     this server's public IPv4[,IPv6] (default: detected)
#   --acme-email EMAIL  contact address for Let's Encrypt
#   --staging           use Let's Encrypt staging certificates (for testing)
#   --no-firewall       leave UFW alone
#   --yes               do not ask questions
set -euo pipefail

REPO="sakshamdhyani/AFT"
VERSION="latest"
TARBALL=""
DATA_DIR="/var/lib/aft"
PUBLIC_IP=""
ACME_EMAIL=""
STAGING=0
FIREWALL=1
YES=0
PG_MAJOR_DEFAULT=17

AFT_HOME=/opt/aft
ETC=/etc/aft
ENV_FILE=$ETC/aft.env
BACKUP_DIR=/var/backups/aft
API_PORT=4000
ROUTER_PORT=4100
TMP=""
trap 'if [ -n "$TMP" ]; then rm -rf "$TMP"; fi' EXIT

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

if [ -t 1 ]; then
  B=$'\033[1m' G=$'\033[32m' Y=$'\033[33m' R=$'\033[31m' N=$'\033[0m'
else
  B="" G="" Y="" R="" N=""
fi
step() { echo "${B}==> $*${N}"; }
ok() { echo "    ${G}$*${N}"; }
warn() { echo "    ${Y}warning:${N} $*" >&2; }
die() {
  echo "${R}error:${N} $*" >&2
  exit 1
}

# Questions read from the terminal, so `curl ... | sudo bash` can still ask them.
ask() { # ask "question" default -> prints the answer
  local q="$1" def="${2:-}" a=""
  if [ "$YES" = 1 ] || ! { : </dev/tty; } 2>/dev/null; then
    echo "$def"
    return
  fi
  read -r -p "    $q${def:+ [$def]}: " a </dev/tty || true
  echo "${a:-$def}"
}
confirm() { # confirm "question" (default yes)
  local a
  a="$(ask "$1 (Y/n)" y)"
  case "$a" in [Nn]*) return 1 ;; *) return 0 ;; esac
}

need_val() { # need_val "$@": take the value from --flag=value or from the next argument
  if [ -z "$val" ]; then
    [ $# -ge 2 ] || die "$arg needs a value"
    val="$2"
    SHIFT=2
  fi
}
while [ $# -gt 0 ]; do
  arg="$1"
  val=""
  case "$arg" in
    --*=*)
      val="${arg#*=}"
      arg="${arg%%=*}"
      ;;
  esac
  SHIFT=1
  case "$arg" in
    --version) need_val "$@" && VERSION="${val#v}" ;;
    --tarball) need_val "$@" && TARBALL="$val" ;;
    --repo) need_val "$@" && REPO="$val" ;;
    --data-dir) need_val "$@" && DATA_DIR="$val" ;;
    --public-ip) need_val "$@" && PUBLIC_IP="$val" ;;
    --acme-email) need_val "$@" && ACME_EMAIL="$val" ;;
    --staging) STAGING=1 ;;
    --no-firewall) FIREWALL=0 ;;
    --yes | -y) YES=1 ;;
    -h | --help)
      sed -n '2,20p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) die "unknown option: $arg (see --help)" ;;
  esac
  shift "$SHIFT"
done
case "$DATA_DIR" in /*) ;; *) die "--data-dir must be an absolute path" ;; esac
DATA_DIR="${DATA_DIR%/}"

env_get() { # env_get KEY -> value from the existing env file
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -1
}
env_set() { # env_set KEY VALUE (replace or append)
  local k="$1" v="$2"
  if grep -q "^$k=" "$ENV_FILE"; then
    local tmpf
    tmpf="$(mktemp "$ETC/.env.XXXXXX")"
    awk -v k="$k" -v v="$v" 'BEGIN{FS=OFS="="} $1==k{print k "=" v; next} {print}' "$ENV_FILE" >"$tmpf"
    cat "$tmpf" >"$ENV_FILE"
    rm -f "$tmpf"
  else
    echo "$k=$v" >>"$ENV_FILE"
  fi
}
mem_mb() { awk '/^MemTotal:/{print int($2/1024)}' /proc/meminfo; }
port_users() { # port_users PORT -> names of the processes listening on it, space separated ("" when free)
  ss -Hltnp "sport = :$1" 2>/dev/null | grep -o 'users:(("[^"]*"' | sed -e 's/^users:(("//' -e 's/"$//' |
    sort -u | tr '\n' ' ' || true
}
is_private_v4() {
  case "$1" in
    10.* | 127.* | 169.254.* | 192.168.* | 100.6[4-9].* | 100.[7-9][0-9].* | 100.1[01][0-9].* | 100.12[0-7].*) return 0 ;;
    172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) return 0 ;;
  esac
  return 1
}

# ---------------------------------------------------------------------------------------------
preflight() {
  step "Checking the server"
  [ "$(id -u)" = 0 ] || die "run as root: curl -fsSL .../install.sh | sudo bash"
  [ -r /etc/os-release ] || die "cannot read /etc/os-release"
  # Read it in a subshell: /etc/os-release sets its own VERSION, which would replace AFT's.
  local os_id os_ver os_name
  # shellcheck disable=SC1091
  os_id="$(. /etc/os-release && echo "${ID:-}")"
  # shellcheck disable=SC1091
  os_ver="$(. /etc/os-release && echo "${VERSION_ID:-}")"
  # shellcheck disable=SC1091
  os_name="$(. /etc/os-release && echo "${PRETTY_NAME:-unknown}")"
  # shellcheck disable=SC1091
  CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME:-}")"
  OS_ID="$os_id"
  case "$OS_ID:$os_ver" in
    ubuntu:22.04 | ubuntu:24.04 | debian:12) ok "$os_name" ;;
    ubuntu:* | debian:*)
      warn "$os_name is not tested (supported: Ubuntu 22.04/24.04, Debian 12)"
      confirm "Continue anyway?" || exit 1
      ;;
    *) die "unsupported system: $os_name (supported: Ubuntu 22.04/24.04, Debian 12)" ;;
  esac
  [ -n "$CODENAME" ] || die "cannot tell the release codename"

  ARCH="$(dpkg --print-architecture)"
  case "$ARCH" in amd64 | arm64) ok "arch $ARCH" ;; *) die "unsupported architecture: $ARCH (amd64 or arm64)" ;; esac

  MEM_MB="$(mem_mb)"
  # A "2 GB" VPS reports a little less than 2048 MB.
  [ "$MEM_MB" -ge 1800 ] || die "at least 2 GB of RAM is needed (found ${MEM_MB} MB)"
  ok "RAM ${MEM_MB} MB"

  local probe="$DATA_DIR" free_gb
  while [ ! -d "$probe" ]; do probe="$(dirname "$probe")"; done
  free_gb="$(df -Pk "$probe" | awk 'NR==2{print int($4/1024/1024)}')"
  if [ -f "$ENV_FILE" ]; then
    ok "disk ${free_gb} GB free (existing install)"
  else
    [ "$free_gb" -ge 20 ] || die "at least 20 GB of free disk is needed for $DATA_DIR (found ${free_gb} GB)"
    ok "disk ${free_gb} GB free"
  fi

  # Ports 80/443 must be free for Caddy (or already Caddy's, on a re-run).
  local port users svc
  for port in 80 443; do
    users="$(port_users "$port")"
    [ -z "$users" ] && continue
    if [ "$users" = "caddy " ]; then
      # Caddy is fine when it is the caddy service: the installer rewrites its config and reloads it.
      # Another Caddy (started by hand, another unit, a container) would keep the port.
      if systemctl is-active --quiet caddy 2>/dev/null; then continue; fi
      die "port $port is held by a Caddy that is not the caddy service. Stop it first (see 'sudo ss -ltnp \"sport = :$port\"'), then run the installer again"
    fi
    warn "port $port is in use by: $users"
    for svc in nginx apache2 httpd lighttpd; do
      if systemctl is-active --quiet "$svc" 2>/dev/null; then
        if confirm "Stop and disable $svc so AFT can use ports 80 and 443?"; then
          systemctl disable --now "$svc"
          ok "$svc stopped"
        else
          die "port $port is busy"
        fi
      fi
    done
    users="$(port_users "$port")"
    case "$users" in "" | "caddy ") ;; *) die "port $port is still in use by: $users" ;; esac
  done
  ok "ports 80 and 443 available"
}

# ---------------------------------------------------------------------------------------------
add_key() { # add_key URL keyring-path [dearmor]
  [ -s "$2" ] && return 0
  install -d -m 0755 "$(dirname "$2")"
  if curl -fsSL "$1" | gpg --dearmor -o "$2.tmp" 2>/dev/null; then
    mv "$2.tmp" "$2"
  else
    rm -f "$2.tmp"
    die "could not fetch the signing key $1"
  fi
  chmod 0644 "$2"
}

# Earlier setups (another app, an older NodeSource script) may have left their own entries for these
# repositories, often with another signing key; apt then refuses to read both. Move them aside.
move_old_sources() {
  local aside=/var/backups/aft/apt-sources-before-aft f moved=0
  for f in /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do
    [ -f "$f" ] || continue
    case "$(basename "$f")" in nodesource.list | pgdg.list | redis.list | caddy-stable.list) continue ;; esac
    if grep -qE 'deb\.nodesource\.com|apt\.postgresql\.org|packages\.redis\.io|dl\.cloudsmith\.io/public/caddy' "$f"; then
      install -d -m 0700 "$aside"
      mv "$f" "$aside/"
      moved=1
      ok "moved the older apt entry $f to $aside"
    fi
  done
  if grep -qsE '^[^#]*(deb\.nodesource\.com|apt\.postgresql\.org|packages\.redis\.io|dl\.cloudsmith\.io/public/caddy)' /etc/apt/sources.list; then
    warn "/etc/apt/sources.list has its own entry for one of AFT's repositories; if apt complains, remove that line"
  fi
  return 0
}

install_packages() {
  step "Installing Node.js 22, PostgreSQL, Redis and Caddy (native packages)"
  move_old_sources
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg openssl zstd iproute2 ufw >/dev/null

  # Node.js 22 (NodeSource)
  add_key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
    >/etc/apt/sources.list.d/nodesource.list
  # PostgreSQL (PGDG)
  add_key https://www.postgresql.org/media/keys/ACCC4CF8.asc /usr/share/keyrings/pgdg.gpg
  echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt $CODENAME-pgdg main" \
    >/etc/apt/sources.list.d/pgdg.list
  # Redis from packages.redis.io; that site answers 403 to some networks, so fall back to the
  # distribution's package (and keep a Redis that is already installed).
  if curl -fsSL -m 20 -o /dev/null "https://packages.redis.io/deb/dists/$CODENAME/InRelease" 2>/dev/null &&
    { [ -s /usr/share/keyrings/redis-archive-keyring.gpg ] ||
      curl -fsSL -m 20 https://packages.redis.io/gpg | gpg --dearmor -o /usr/share/keyrings/redis-archive-keyring.gpg 2>/dev/null; }; then
    chmod 0644 /usr/share/keyrings/redis-archive-keyring.gpg
    echo "deb [signed-by=/usr/share/keyrings/redis-archive-keyring.gpg] https://packages.redis.io/deb $CODENAME main" \
      >/etc/apt/sources.list.d/redis.list
  else
    rm -f /etc/apt/sources.list.d/redis.list /usr/share/keyrings/redis-archive-keyring.gpg
    warn "packages.redis.io cannot be reached; using the distribution's Redis"
  fi
  # Caddy (official Cloudsmith repo)
  add_key https://dl.cloudsmith.io/public/caddy/stable/gpg.key /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  echo "deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" \
    >/etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq

  # Keep an already installed PostgreSQL 16+; otherwise install the default major.
  PG_MAJOR=""
  local v
  for v in $(find /usr/lib/postgresql -mindepth 1 -maxdepth 1 -printf '%f\n' 2>/dev/null | sort -rn); do
    if [ "$v" -ge 16 ] 2>/dev/null && [ -x "/usr/lib/postgresql/$v/bin/postgres" ]; then
      PG_MAJOR="$v"
      break
    fi
  done
  PG_MAJOR="${PG_MAJOR:-$PG_MAJOR_DEFAULT}"

  apt-get install -y -qq nodejs "postgresql-$PG_MAJOR" "postgresql-client-$PG_MAJOR" redis-server caddy >/dev/null
  local node_major
  node_major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$node_major" -ge 22 ] || die "Node.js 22+ is needed (found $(node -v))"
  ok "node $(node -v), postgresql $PG_MAJOR, $(redis-server --version | awk '{print $3}'), caddy $(caddy version | awk '{print $1}')"
  systemctl enable --now postgresql redis-server >/dev/null 2>&1
}

# ---------------------------------------------------------------------------------------------
prepare_dirs() {
  step "Creating the aft user and folders"
  if ! id aft >/dev/null 2>&1; then
    useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin aft
  fi
  # Maintenance → Logs → System reads the services' journal.
  usermod -aG systemd-journal aft 2>/dev/null || true
  install -d -m 0755 "$AFT_HOME" "$AFT_HOME/releases"
  install -d -m 0750 -o root -g aft "$ETC"
  install -d -m 0750 -o aft -g aft "$DATA_DIR"
  install -d -m 0700 "$BACKUP_DIR"
  ok "user aft, $AFT_HOME, $DATA_DIR, $ETC"
}

latest_version() {
  local tag
  tag="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1 || true)"
  [ -n "$tag" ] || die "no published release found at https://github.com/$REPO/releases (or GitHub is unreachable)"
  echo "$tag"
}

fetch_release() {
  step "Downloading AFT"
  TMP="$(mktemp -d)"
  local file sum
  if [ -n "$TARBALL" ]; then
    [ -f "$TARBALL" ] || die "no such file: $TARBALL"
    file="$TARBALL"
    VERSION="$(basename "$file" | sed -n 's/^aft-\(.*\)\.tar\.gz$/\1/p')"
    [ -n "$VERSION" ] || die "tarball must be named aft-<version>.tar.gz"
    if [ -f "$file.sha256" ]; then
      sum="$(awk '{print $1}' "$file.sha256")"
      echo "$sum  $file" | sha256sum -c --quiet - || die "checksum mismatch for $file"
    fi
  else
    [ "$VERSION" = latest ] && VERSION="$(latest_version)"
    local base="https://github.com/$REPO/releases/download/v$VERSION"
    file="$TMP/aft-$VERSION.tar.gz"
    curl -fsSL --retry 3 -o "$file" "$base/aft-$VERSION.tar.gz" || die "could not download $base/aft-$VERSION.tar.gz"
    curl -fsSL --retry 3 -o "$file.sha256" "$base/aft-$VERSION.tar.gz.sha256" || die "could not download the checksum"
    sum="$(awk '{print $1}' "$file.sha256")"
    echo "$sum  $file" | sha256sum -c --quiet - || die "checksum mismatch: the download is damaged"
  fi
  ok "aft $VERSION, checksum ok"

  local dest="$AFT_HOME/releases/$VERSION"
  if [ -f "$dest/VERSION" ]; then
    ok "already unpacked at $dest"
  else
    tar -xzf "$file" -C "$TMP"
    [ -f "$TMP/aft-$VERSION/apps/api/dist/main.js" ] || die "the tarball does not look like an AFT release"
    chown -R root:root "$TMP/aft-$VERSION"
    rm -rf "$dest"
    mv "$TMP/aft-$VERSION" "$dest"
    ok "unpacked to $dest"
  fi
  PREVIOUS="$(readlink "$AFT_HOME/current" 2>/dev/null || true)"
  ln -sfn "$dest" "$AFT_HOME/current.new"
  mv -T "$AFT_HOME/current.new" "$AFT_HOME/current"
  RELEASE="$dest"
}

# ---------------------------------------------------------------------------------------------
detect_ip() {
  local v4="" v6=""
  v4="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  if [ -z "$v4" ] || is_private_v4 "$v4"; then
    v4="$(curl -4 -fsS -m 5 https://api.ipify.org 2>/dev/null || curl -4 -fsS -m 5 https://ifconfig.me 2>/dev/null || true)"
  fi
  v6="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  case "$v6" in 2* | 3*) ;; *) v6="" ;; esac
  if [ -n "$v4" ] && [ -n "$v6" ]; then echo "$v4,$v6"; else echo "${v4:-$v6}"; fi
}

configure() {
  step "Writing the configuration"
  local fresh=0
  if [ ! -f "$ENV_FILE" ]; then
    fresh=1
    install -m 0640 -o root -g aft /dev/null "$ENV_FILE"
    {
      echo "# AFT settings. Read by aft-api, aft-router, aft-worker and the aft command."
      echo "# APP_SECRET and ENCRYPTION_KEY must never change: they sign links and encrypt stored keys."
    } >>"$ENV_FILE"
  fi

  local db_pw app_secret enc_key
  db_pw="$(env_get DATABASE_URL | sed -n 's|^postgres://aft:\([^@]*\)@.*|\1|p')"
  db_pw="${db_pw:-$(openssl rand -hex 24)}"
  app_secret="$(env_get APP_SECRET)"
  enc_key="$(env_get ENCRYPTION_KEY)"

  if [ -z "$PUBLIC_IP" ]; then
    PUBLIC_IP="$(env_get PUBLIC_IP)"
    if [ -z "$PUBLIC_IP" ]; then
      PUBLIC_IP="$(detect_ip)"
      PUBLIC_IP="$(ask "Public IP of this server (IPv4[,IPv6])" "$PUBLIC_IP")"
    fi
  fi
  [ -n "$PUBLIC_IP" ] || die "could not detect the public IP; pass --public-ip"
  local ip4="${PUBLIC_IP%%,*}"

  env_set NODE_ENV production
  env_set DATABASE_URL "postgres://aft:$db_pw@127.0.0.1:5432/aft"
  env_set REDIS_URL "redis://127.0.0.1:6379/0"
  env_set APP_SECRET "${app_secret:-$(openssl rand -hex 32)}"
  env_set ENCRYPTION_KEY "${enc_key:-$(openssl rand -hex 32)}"
  env_set PUBLIC_IP "$PUBLIC_IP"
  env_set DATA_DIR "$DATA_DIR"
  env_set AFT_RELEASE_REPO "$REPO"
  env_set API_HOST 127.0.0.1
  env_set API_PORT "$API_PORT"
  env_set ROUTER_HOST 127.0.0.1
  env_set ROUTER_PORT "$ROUTER_PORT"
  env_set TLS_PROBE_ADDR 127.0.0.1:443
  [ -n "$(env_get TRACKER_URL)" ] || env_set TRACKER_URL "http://$ip4"
  [ -n "$(env_get LOG_LEVEL)" ] || env_set LOG_LEVEL info
  chown root:aft "$ENV_FILE"
  chmod 0640 "$ENV_FILE"
  if [ "$fresh" = 1 ]; then ok "new secrets generated in $ENV_FILE"; else ok "kept the secrets in $ENV_FILE"; fi
  ok "public IP $PUBLIC_IP"

  # Database role and database (the password follows the env file).
  local esc_pw="${db_pw//\'/\'\'}"
  if [ "$(runuser -u postgres -- psql -tAc "select 1 from pg_roles where rolname='aft'")" = 1 ]; then
    runuser -u postgres -- psql -q -c "alter role aft with login password '$esc_pw'"
  else
    runuser -u postgres -- psql -q -c "create role aft with login password '$esc_pw'"
  fi
  if [ "$(runuser -u postgres -- psql -tAc "select 1 from pg_database where datname='aft'")" != 1 ]; then
    runuser -u postgres -- createdb -O aft aft
  fi
  ok "database aft ready"
}

# ---------------------------------------------------------------------------------------------
tune() {
  step "Tuning the system for traffic"
  local mem="$MEM_MB"
  if [ "$mem" -lt 4096 ] && [ "$(awk 'NR>1' /proc/swaps | wc -l)" -eq 0 ]; then
    local size=$((mem < 2048 ? 2048 : mem))
    if fallocate -l "${size}M" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count="$size" status=none; then
      chmod 600 /swapfile
      mkswap /swapfile >/dev/null
      swapon /swapfile
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
      ok "swap file ${size} MB"
    else
      warn "could not create a swap file"
    fi
  fi

  cat >/etc/sysctl.d/90-aft.conf <<'EOF'
# AFT: Redis background saves, and many short-lived visitor connections.
vm.overcommit_memory = 1
vm.swappiness = 10
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.ip_local_port_range = 10240 65535
net.ipv4.tcp_fin_timeout = 15
fs.file-max = 1048576
EOF
  sysctl -q --system >/dev/null 2>&1 || warn "some kernel settings were not applied (container?)"
  ok "kernel settings"

  # PostgreSQL sized from RAM.
  local conf_dir="/etc/postgresql/$PG_MAJOR/main/conf.d"
  if [ -d "/etc/postgresql/$PG_MAJOR/main" ]; then
    install -d -m 0755 -o postgres -g postgres "$conf_dir"
    local sb=$((mem / 4)) ec=$((mem * 7 / 10)) wm=$((mem / 256)) mwm=$((mem / 16))
    [ "$wm" -lt 4 ] && wm=4
    [ "$wm" -gt 64 ] && wm=64
    [ "$mwm" -gt 1024 ] && mwm=1024
    cat >"$conf_dir/90-aft.conf" <<EOF
# AFT: computed from ${mem} MB RAM by install.sh. Re-run the installer after resizing the server.
listen_addresses = 'localhost'
max_connections = 200
shared_buffers = ${sb}MB
effective_cache_size = ${ec}MB
work_mem = ${wm}MB
maintenance_work_mem = ${mwm}MB
max_wal_size = 4GB
min_wal_size = 512MB
checkpoint_completion_target = 0.9
wal_compression = on
random_page_cost = 1.1
effective_io_concurrency = 200
EOF
    chown postgres:postgres "$conf_dir/90-aft.conf"
    systemctl restart postgresql
    ok "postgresql: shared_buffers ${sb}MB, effective_cache_size ${ec}MB"
  else
    warn "no /etc/postgresql/$PG_MAJOR/main; PostgreSQL left at its defaults"
  fi

  # Redis: durable (AOF), never evict keys AFT relies on.
  if [ -f /etc/redis/redis.conf ]; then
    local redis_major bind_line="bind 127.0.0.1 -::1"
    redis_major="$(redis-server --version | sed -n 's/.* v=\([0-9]*\).*/\1/p')"
    [ "${redis_major:-7}" -ge 7 ] 2>/dev/null || bind_line="bind 127.0.0.1"
    cat >/etc/redis/aft.conf <<EOF
# AFT: written by install.sh
$bind_line
appendonly yes
appendfsync everysec
maxmemory-policy noeviction
EOF
    chown redis:redis /etc/redis/aft.conf 2>/dev/null || true
    grep -q '^include /etc/redis/aft.conf' /etc/redis/redis.conf || echo 'include /etc/redis/aft.conf' >>/etc/redis/redis.conf
    systemctl restart redis-server
    ok "redis: appendonly, noeviction"
  fi
}

# ---------------------------------------------------------------------------------------------
install_services() {
  step "Installing the AFT services"
  local f
  for f in aft-api.service aft-router.service aft-worker.service aft.target aft-backup.service aft-backup.timer \
    aft-update.path aft-update.service; do
    [ -f "$RELEASE/deploy/systemd/$f" ] || continue
    sed -e "s|^ReadWritePaths=/var/lib/aft|ReadWritePaths=$DATA_DIR|" \
      -e "s|^PathExists=/var/lib/aft/|PathExists=$DATA_DIR/|" "$RELEASE/deploy/systemd/$f" >"/etc/systemd/system/$f"
  done
  # Maintenance -> Update AFT drops a request here; aft-update.path runs `aft update` as root.
  install -d -m 0750 -o aft -g aft "$DATA_DIR/update"
  install -m 0755 "$RELEASE/deploy/aft" /usr/local/bin/aft
  systemctl daemon-reload
  systemctl enable aft-api aft-router aft-worker aft.target >/dev/null 2>&1
  systemctl enable --now aft-backup.timer >/dev/null 2>&1
  [ -f /etc/systemd/system/aft-update.path ] && systemctl enable --now aft-update.path >/dev/null 2>&1
  ok "aft-api, aft-router, aft-worker, nightly backup timer, update watcher, /usr/local/bin/aft"

  # Caddy: on-demand certificates for domains the router approves.
  local caddyfile=/etc/caddy/Caddyfile email_line="" ca_line=""
  [ -n "$ACME_EMAIL" ] && email_line="email $ACME_EMAIL"
  [ "$STAGING" = 1 ] && ca_line="acme_ca https://acme-staging-v02.api.letsencrypt.org/directory"
  if [ -f "$caddyfile" ] && ! grep -q 'AFT reverse proxy' "$caddyfile"; then
    cp "$caddyfile" "$caddyfile.before-aft"
    ok "kept the old Caddyfile as $caddyfile.before-aft"
  fi
  # Keep the email/staging choice of an earlier run unless new flags were given.
  if [ -f "$caddyfile" ] && grep -q 'AFT reverse proxy' "$caddyfile"; then
    [ -z "$email_line" ] && email_line="$(sed -n 's/^[[:space:]]*\(email .*\)$/\1/p' "$caddyfile" | head -1)"
    [ -z "$ca_line" ] && ca_line="$(sed -n 's/^[[:space:]]*\(acme_ca .*\)$/\1/p' "$caddyfile" | head -1)"
  fi
  sed -e "s|__ROUTER_PORT__|$ROUTER_PORT|g" -e "s|__API_PORT__|$API_PORT|g" \
    -e "s|^\([[:space:]]*\)email __ACME_EMAIL__\$|\1$email_line|" \
    -e "s|^\([[:space:]]*\)__ACME_CA__\$|\1$ca_line|" \
    "$RELEASE/deploy/Caddyfile.template" >"$caddyfile.new"
  caddy fmt --overwrite "$caddyfile.new" >/dev/null 2>&1 || true
  caddy validate --config "$caddyfile.new" --adapter caddyfile >/dev/null 2>&1 || die "the generated Caddyfile is invalid: caddy validate --config $caddyfile.new"
  mv "$caddyfile.new" "$caddyfile"
  ok "Caddyfile written${ca_line:+ (staging certificates)}"
}

start_all() {
  step "Migrating the database and starting AFT"
  aft migrate | sed 's/^/    /'
  if [ -n "${PREVIOUS:-}" ]; then
    systemctl restart aft.target
  else
    systemctl start aft.target
  fi
  systemctl enable caddy >/dev/null 2>&1
  systemctl reload-or-restart caddy

  local healthy=0 _
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$API_PORT/healthz" >/dev/null 2>&1 &&
      curl -fsS "http://127.0.0.1:$ROUTER_PORT/healthz" >/dev/null 2>&1; then
      healthy=1
      break
    fi
    sleep 2
  done
  [ "$healthy" = 1 ] || die "AFT did not start. See: journalctl -u aft-api -u aft-router -u aft-worker -n 100"
  ok "api and router healthy"
}

firewall() {
  [ "$FIREWALL" = 1 ] || return 0
  step "Configuring the firewall (UFW)"
  local ssh_ports
  ssh_ports="$(sshd -T 2>/dev/null | awk '$1=="port"{print $2}' | sort -u || true)"
  ssh_ports="${ssh_ports:-22}"
  local p
  for p in $ssh_ports; do ufw allow "$p/tcp" >/dev/null; done
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw allow 443/udp >/dev/null # HTTP/3
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw --force enable >/dev/null
  ok "allowed SSH ($(echo "$ssh_ports" | tr '\n' ' ' | sed 's/ $//')), 80, 443; everything else denied"
}

finish() {
  local link
  link="$(aft setup-token | tail -1)"
  echo
  echo "${G}${B}AFT $VERSION is running.${N}"
  case "$link" in
    http*)
      echo "Open ${B}$link${N} to create your admin account."
      echo "(The link works once. Run 'sudo aft setup-token' for a new one.)"
      ;;
    *) echo "Sign in at http://${PUBLIC_IP%%,*}/admin" ;;
  esac
  echo
  echo "Next: point a domain's A record to ${PUBLIC_IP%%,*} and add it under Domains; its certificate is issued automatically."
  echo "Useful: aft status | aft logs | aft backup | aft restore FILE"
}

main() {
  local started
  started="$(date +%s)"
  preflight
  install_packages
  prepare_dirs
  fetch_release
  configure
  tune
  install_services
  start_all
  firewall
  finish
  echo "(finished in $(($(date +%s) - started)) s)"
}

main </dev/null # the script itself may be on stdin (curl | bash); questions read /dev/tty
