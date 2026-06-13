#!/bin/bash
# AI 酒馆 - 腾讯云服务器一键初始化脚本
# 在腾讯云 Web 终端中执行: bash <(curl -sL https://raw.githubusercontent.com/lumingze-major/ai-jiuguan/master/server/scripts/setup-server.sh)
# 或者手动粘贴执行

set -e

echo "============================================"
echo "  AI 酒馆 - 服务器初始化"
echo "============================================"

# 1. 安装 Node.js 20 (如已安装则跳过)
if ! command -v node &> /dev/null; then
  echo "[1/4] 安装 Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
  sudo apt-get install -y nodejs
else
  echo "[1/4] Node.js 已安装: $(node -v)"
fi

# 2. 安装 PM2
echo "[2/4] 安装 PM2..."
sudo npm install -g pm2

# 3. 创建应用目录
echo "[3/4] 创建应用目录..."
sudo mkdir -p /opt/ai-jiuguan/data
sudo chmod 777 /opt/ai-jiuguan/data

# 4. 配置 PM2 开机自启
echo "[4/4] 配置 PM2 开机自启..."
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u $(whoami) --hp /home/$(whoami)

# 5. 放通防火墙端口 (腾讯云默认需同时开安全组)
echo "[可选] 开放 3001 端口..."
sudo ufw allow 3001/tcp 2>/dev/null || echo "  ufw 未启用，请确保腾讯云安全组已放行 3001 端口"

echo ""
echo "============================================"
echo "  ✅ 服务器初始化完成！"
echo ""
echo "  接下来请在 GitHub 仓库设置以下 Secrets："
echo "    DEPLOY_HOST  = 服务器公网 IP"
echo "    DEPLOY_USER  = $(whoami)"
echo "    DEPLOY_KEY   = 你的 SSH 私钥"
echo "    DEPLOY_PORT  = 22（默认）"
echo "    OPENAI_API_KEY = 你的 AI API 密钥"
echo "    OPENAI_BASE_URL = https://api.deepseek.com"
echo "    OPENAI_MODEL = deepseek-chat"
echo "    ADMIN_API_KEY = admin密钥"
echo ""
echo "  部署后访问: http://服务器IP:3001"
echo "============================================"
