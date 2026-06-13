#!/bin/bash
# AI 酒馆 - 腾讯云服务器一键初始化脚本
# 用法: curl -sL https://raw.githubusercontent.com/lumingze-major/ai-jiuguan/master/server/scripts/setup-server.sh | bash
# 或者: bash setup-server.sh (在服务器上本地执行)

set -e

DOMAIN="${1:-marlogic.fun}"

echo "============================================"
echo "  AI 酒馆 - 服务器初始化"
echo "  域名: $DOMAIN"
echo "============================================"

# 1. 安装 Node.js 20
if ! command -v node &> /dev/null; then
  echo "[1/6] 安装 Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
  sudo apt-get install -y nodejs
else
  echo "[1/6] Node.js 已安装: $(node -v)"
fi

# 2. 安装 PM2
echo "[2/6] 安装 PM2..."
sudo npm install -g pm2

# 3. 创建应用目录
echo "[3/6] 创建应用目录..."
sudo mkdir -p /opt/ai-jiuguan/data /opt/ai-jiuguan/logs
sudo chmod 777 /opt/ai-jiuguan/data /opt/ai-jiuguan/logs

# 4. 安装并配置 Nginx
echo "[4/6] 安装 Nginx..."
if ! command -v nginx &> /dev/null; then
  sudo apt-get update
  sudo apt-get install -y nginx
fi

# 下载 Nginx 配置（如果脚本是本地执行的，直接复制；否则从 GitHub 下载）
NGINX_CONF="/etc/nginx/sites-available/ai-jiuguan"
if [ -f "$(dirname "$0")/nginx.ai-jiuguan.conf" ]; then
  echo "  使用本地 Nginx 配置..."
  sudo cp "$(dirname "$0")/nginx.ai-jiuguan.conf" "$NGINX_CONF"
else
  echo "  从 GitHub 下载 Nginx 配置..."
  sudo curl -sL -o "$NGINX_CONF" \
    "https://raw.githubusercontent.com/lumingze-major/ai-jiuguan/master/server/scripts/nginx.ai-jiuguan.conf"
fi

# 替换 server_name 为实际域名
sudo sed -i "s/server_name .*/server_name $DOMAIN www.$DOMAIN;/" "$NGINX_CONF"

# 启用站点
sudo ln -sf "$NGINX_CONF" /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 5. 安装 SSL 证书 (Let's Encrypt)
echo "[5/6] 申请 SSL 证书..."
if ! command -v certbot &> /dev/null; then
  sudo apt-get install -y certbot python3-certbot-nginx
fi

sudo certbot --nginx -d "$DOMAIN" -d "www.$DOMAIN" --non-interactive --agree-tos \
  --email "admin@$DOMAIN" --redirect 2>/dev/null || {
  echo "  ⚠️  证书申请跳过，你可以稍后手动执行："
  echo "     sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN"
}

# 6. 配置 PM2 开机自启
echo "[6/6] 配置 PM2 开机自启..."
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u $(whoami) --hp /home/$(whoami) 2>/dev/null

# 放通防火墙
echo "  放通 HTTP/HTTPS 端口..."
sudo ufw allow 80/tcp 2>/dev/null || true
sudo ufw allow 443/tcp 2>/dev/null || true
sudo ufw --force enable 2>/dev/null || true

echo ""
echo "============================================"
echo "  ✅ 服务器初始化完成！"
echo ""
echo "  应用访问地址:"
echo "    https://$DOMAIN"
echo "    https://www.$DOMAIN"
echo ""
echo "  接下来请在 GitHub 仓库设置 Secrets："
echo "    DEPLOY_HOST  = 服务器公网 IP"
echo "    DEPLOY_USER  = $(whoami)"
echo "    DEPLOY_KEY   = 你的 SSH 私钥"
echo "    DEPLOY_PORT  = 22"
echo "    OPENAI_API_KEY, OPENAI_BASE_URL"
echo "    OPENAI_MODEL, ADMIN_API_KEY"
echo ""
echo "  部署后即可通过 https://$DOMAIN 访问！"
echo "============================================"
