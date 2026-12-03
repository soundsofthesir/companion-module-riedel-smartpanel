#!/bin/sh
# Build and install the panel manager on the Companion host as a user service.
#
#   sh scripts/deploy.sh                 # default host
#   DEPLOY_HOST=user@host sh scripts/deploy.sh
#
# On the host: Node in ~/.local/node-v22, the app in ~/panel-manager, config in
# ~/.panel-manager/data.json (never overwritten), logs in journalctl --user.
set -eu

HOST="${DEPLOY_HOST:-mbarlow@10.46.85.11}"
NODE_VERSION="v22.23.5"
PORT="${PANEL_MANAGER_PORT:-8090}"

cd "$(dirname "$0")/.."
npm run build
npm test

ssh "$HOST" "mkdir -p ~/panel-manager ~/.config/systemd/user"
rsync -a --delete dist/ "$HOST:panel-manager/dist/"

ssh "$HOST" NODE_VERSION="$NODE_VERSION" PORT="$PORT" 'sh -s' <<'REMOTE'
set -eu
NODE_DIR="$HOME/.local/node-v22"
if [ "$("$NODE_DIR/bin/node" -v 2>/dev/null || true)" != "$NODE_VERSION" ]; then
	echo "Installing Node $NODE_VERSION"
	rm -rf "$NODE_DIR" && mkdir -p "$NODE_DIR"
	curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" | tar -xJ -C "$NODE_DIR" --strip-components=1
fi

cat > "$HOME/.config/systemd/user/panel-manager.service" <<UNIT
[Unit]
Description=Riedel Smart Panel manager
After=network-online.target

[Service]
ExecStart=$NODE_DIR/bin/node --no-warnings=ExperimentalWarning $HOME/panel-manager/dist/server.js
Environment=PORT=$PORT
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable panel-manager.service >/dev/null
systemctl --user restart panel-manager.service
sleep 2
systemctl --user is-active panel-manager.service
if [ "$(loginctl show-user "$USER" -p Linger --value)" != "yes" ]; then
	echo "NOTE: linger is off, so the service stops when you log out and does not start on boot."
	echo "      Fix once with: sudo loginctl enable-linger $USER"
fi
REMOTE
echo "Deployed: http://${HOST#*@}:$PORT"
