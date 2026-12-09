#!/bin/bash
# Bootstraps Yeo Inventory on a fresh Amazon Linux 2023 arm64 instance (t4g.*).
# Nothing secret is in this file: settings come from SSM Parameter Store (/yeo/*) through the instance role.
set -euo pipefail
exec > >(tee -a /var/log/yeo-bootstrap.log) 2>&1

REGION="ap-southeast-2"
NODE_VERSION="v26.15.0"
NODE_SHA256="9e5b85bcf94d014fa1790a3215f9d72974ad5832fa9f9b9459fa01d415fd30af"   # node-v26.15.0-linux-arm64.tar.xz (from nodejs.org SHASUMS256.txt)
REPO="https://github.com/xiaohuilew1/YeoInventory.git"
REF="main"   # branch, tag or commit SHA to deploy on first boot (later deploys: npm run deploy)

dnf install -y git tar xz libatomic   # libatomic: the official Node.js binary will not start without it

# a little swap: 1 GiB can run short of memory during npm ci
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
fi

# Node.js from nodejs.org, checksum verified
cd /tmp
curl -fsSLO "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-arm64.tar.xz"
echo "${NODE_SHA256}  node-${NODE_VERSION}-linux-arm64.tar.xz" | sha256sum -c -
mkdir -p /usr/local/lib/nodejs
tar -xJf "node-${NODE_VERSION}-linux-arm64.tar.xz" -C /usr/local/lib/nodejs
for bin in node npm npx; do
  ln -sf "/usr/local/lib/nodejs/node-${NODE_VERSION}-linux-arm64/bin/${bin}" "/usr/local/bin/${bin}"
done

# app code, owned by an unprivileged user
id yeo >/dev/null 2>&1 || useradd --system --create-home --shell /sbin/nologin yeo
rm -rf /opt/yeo
git clone "${REPO}" /opt/yeo
git -C /opt/yeo checkout "${REF}"
chown -R yeo:yeo /opt/yeo
run_as_yeo() { sudo -u yeo env HOME=/home/yeo PATH=/usr/local/bin:/usr/bin:/bin "$@"; }
cd /opt/yeo
run_as_yeo npm ci --no-fund --no-audit
run_as_yeo npm run build

# settings: /yeo/NAME in Parameter Store becomes NAME=value in a root-only env file that systemd reads
{
  echo "NODE_ENV=production"
  echo "PORT=4000"
  echo "TZ=Asia/Kuala_Lumpur"
  echo "DB_PORT=3306"
  echo "DB_SSL=true"
  aws ssm get-parameters-by-path --path /yeo --with-decryption --region "${REGION}" \
    --query 'Parameters[].[Name,Value]' --output text \
    | awk -F'\t' '{ n = $1; sub("^/yeo/", "", n); print n "=" $2 }'
} > /etc/yeo-inventory.env
chmod 600 /etc/yeo-inventory.env

cat > /etc/systemd/system/yeo-inventory.service <<'UNIT'
[Unit]
Description=Yeo Inventory
After=network-online.target
Wants=network-online.target

[Service]
User=yeo
WorkingDirectory=/opt/yeo
EnvironmentFile=/etc/yeo-inventory.env
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/opt/yeo/node_modules/.bin/tsx server/index.ts
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

# CloudFront never sends X-Forwarded-Proto (verified with a packet capture; a custom origin header of that name is accepted but not sent),
# but it does send CloudFront-Forwarded-Proto. Copy it over so Express (trust proxy = 1) sees https and issues the Secure session cookie.
mkdir -p /opt/yeo-shim /etc/systemd/system/yeo-inventory.service.d
cat > /opt/yeo-shim/cf-proto.mjs <<'JS'
import http from 'node:http';
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, req, ...rest) {
  if (event === 'request' && req.headers['cloudfront-forwarded-proto']) req.headers['x-forwarded-proto'] = req.headers['cloudfront-forwarded-proto'];
  return emit.call(this, event, req, ...rest);
};
JS
chmod 644 /opt/yeo-shim/cf-proto.mjs
printf '[Service]\nEnvironment=NODE_OPTIONS=--import=/opt/yeo-shim/cf-proto.mjs\n' > /etc/systemd/system/yeo-inventory.service.d/cloudfront-proto.conf

systemctl daemon-reload
systemctl enable --now yeo-inventory
echo "yeo-inventory started: $(date -u +%FT%TZ)"
