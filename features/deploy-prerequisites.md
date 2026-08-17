# 微信卡片预览 · 三项硬前置操作清单（天翼云 + 高德）

> 适用场景：label_maps 从「本机 Windows 测试」迁移到「天翼云生产」时，必须完成的三个前置。
> 顺序：① ICP 备案（让域名合法）→ ② 域名解析到 ECS → ③ HTTPS（加密访问）→ ④ 高德 key 绑该域名。
> 三者缺任何一项，微信都会直接拦截链接卡片（表现为分享出去只有灰链接、无图无摘要）。

---

## 0. 启动前自检（必须全部满足）

| 检查项 | 要求 |
|------|------|
| 天翼云 ECS | 国内节点（如华东/华北），**包年包月且剩余有效期 ≥ 3 个月**（备案硬性要求） |
| 公网 IP | ECS 已分配弹性公网 IP |
| 域名 | 已注册 + **已完成实名认证** + 有效期 > 3 个月 |
| 主体一致性 | 域名实名持有者 = 备案主办者（个人身份证 / 企业营业执照名称须一致） |
| 高德账号 | 已在 lbs.amap.com 注册开发者，且已创建生产用应用 |

> 个人备案：网站名称别用「官网」「中国」「集团」等敏感词，填「个人作品展示」之类，否则易被驳回。
> 企业备案：单位名称必须与营业执照、域名实名三者完全一致；经营范围涉金融/游戏等需前置审批许可证。

---

## 一、ICP 备案（天翼云）

**入口**：登录 [www.ctyun.cn](https://www.ctyun.cn) → 顶部/控制台「备案」→ 进入「ICP 备案管理系统」。

**步骤**：
1. 点击「开始备案」→ 选择「立即备案 / 首次备案」。
2. 填写**主体信息**：
   - 个人：姓名、身份证号、手机号。
   - 企业：单位名称、营业执照号、法人信息（须与域名实名一致）。
3. 填写**网站/APP 信息**：网站名称、网站类型、服务器 IP。
   - IP 填写：选「使用自有接入服务号」→ 自动关联当前账号下 ECS 的公网 IP。
   - 若 IP 不在本账号下，需先到 IP 所属账号「备案 → 接入服务号管理」查询后填入（或用英文分号分隔多个）。
4. 上传材料（微信小程序扫码采集，免邮寄幕布）：
   - 身份证正反面 / 营业执照高清照（**不要翻拍**，否则识别失败）。
   - 网站负责人人脸活体（白底、点头摇头）。
5. 提交 → **天翼云初审（1–2 工作日）** → **管局审核（5–20 工作日，各省不同）**。
6. 审核通过 → 收到短信/邮件 → 获得备案号（如 `粤ICP备XXXX号`），**必须展示在网站底部**。

**耗时**：总计约 **1–3 周**。建议作为 M0 最早启动，与开发并行。
**注意**：备案通过前，域名不要对外开 Web 服务（可先解析，但不要上线内容）。

---

## 二、HTTPS（SSL 证书）

推荐 **Let's Encrypt（免费、自动续期）**，在天翼云 ECS（Ubuntu 24.04）上操作：

```bash
# 1. 安装 certbot（已含 nginx 插件）
sudo apt update && sudo apt install -y certbot python3-certbot-nginx

# 2. 一键申请并自动改写 nginx 配置（替换成你的域名）
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com

# 3. 验证自动续期（certbot 已写入 systemd timer，无需手动）
sudo certbot renew --dry-run
```

Nginx 关键配置（certbot 会自动写入，确认包含）：

```nginx
server {
    listen 443 ssl http2;
    server_name yourdomain.com www.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    # 强推 HSTS，微信/浏览器更信任
    add_header Strict-Transport-Security "max-age=31536000" always;

    # 你的 FastAPI / 静态资源 location ...
}

# HTTP 80 全部 301 跳转到 HTTPS
server {
    listen 80;
    server_name yourdomain.com www.yourdomain.com;
    return 301 https://$host$request_uri;
}
```

**备选**：天翼云控制台「SSL 证书」服务也可申请免费 DV 证书，下载后手动配 Nginx（路径换成你下载的 cert）。
**本机 Windows 测试阶段不需要真 HTTPS**，用 `http://localhost` 即可（微信卡片本机验不了）。

---

## 三、高德 key 绑域名

**入口**：登录 [lbs.amap.com](https://lbs.amap.com) → 控制台 → 应用管理 → 我的应用。

**步骤**：
1. 找到**生产环境应用**（建议与开发 key 分开，如「label_maps 生产」）。
2. 点该应用下 **Web 端(JSAPI)** 类型 Key 右侧的「**设置**」。
3. 在「调用安全设置 → 域名白名单」填入，多个用英文分号 `;` 分隔：
   - 生产：`yourdomain.com;www.yourdomain.com`
   - 如需子域通配：`*.yourdomain.com`
   - **本机测试务必加**：`localhost;127.0.0.1`
4. 保存，**1–5 分钟生效**。
5. 同时妥善保管 **securityJsCode**（2021-12 后新 key 必须配套安全密钥）：
   - 前端初始化前注入：`window._AMapSecurityConfig = { securityJsCode: '你的密钥' }`

**常见报错**：
- `INVALID_USER_DOMAIN` → 域名白名单未匹配（检查是否误带 `https://`、端口/协议是否一致）。
- `USERKEY_PLAT_NOMATCH` / `10008` → securityJsCode 缺失或填错。
- 白名单**不要写 `https://yourdomain.com` 或带路径**，只写裸域名。

> ⚠ 关联提醒：服务端用 Puppeteer 对分享页截图生成 og:image 时，headless 浏览器加载的仍是你自己的 `yourdomain.com` 地图页，referer/origin 即该域名，只要它已在高德白名单内就不会报域名错——所以「高德绑域名」和「微信卡片」是同一域名闭环。

---

## 四、三者闭环校验（上线前）

1. **域名解析**：天翼云域名控制台 → 解析 → 添加 A 记录（`@` 和 `www` 都指向 ECS 公网 IP），TTL 10 分钟。
   - 本地 `ping yourdomain.com` 能返回 ECS IP 即生效。
2. **HTTPS 生效**：浏览器访问 `https://yourdomain.com` 显示小锁，且无混合内容告警。
3. **高德可用**：生产域名下打开地图页，控制台无 `INVALID_USER_DOMAIN` 报错。
4. **备案展示**：网站底部含备案号。
5. **微信卡片验证**（真机）：把 `/s/{token}` 链接发到微信文件传输助手 → 长按链接选「发送给别人/分享」→ 观察是否出现标题+图+摘要卡片。
   - 本机无法验：微信爬虫需公网 HTTPS，用 `curl -A "MicroMessenger" https://yourdomain.com/s/token` 抓 SSR HTML 看 `<meta og:*>` 是否正确注入作为替代验证。

---

## 五、本机 Windows 阶段对照（暂不做上述任何一项）

| 项 | 本机做法 |
|----|---------|
| 备案 | 不做 |
| HTTPS | 用 `http://localhost:PORT`，或本机自签证书仅供本地调试 |
| 高德 key | 白名单填 `localhost;127.0.0.1`，用开发 key |
| 微信卡片 | 用 `curl -A MicroMessenger` 验 SSR meta；真机卡片等上云后验 |

---

## 风险与排错速查

| 现象 | 根因 | 处置 |
|------|------|------|
| 微信分享只有灰链接无图 | 未备案 / 未 HTTPS / og:image 非公网 URL | 逐项核对本清单前三节 |
| 地图在生产域名报 INVALID_USER_DOMAIN | 高德白名单漏填 production 域名 | 补 `yourdomain.com;www.yourdomain.com` |
| 证书 90 天后失效 | Let's Encrypt 过期未续 | `certbot renew` 定时任务确认在跑（默认已建） |
| 备案被驳回 | 名称敏感 / 材料翻拍 / 主体不一致 | 按驳回提示改后重提 |
