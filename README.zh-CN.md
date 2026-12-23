# Pagedrop

[English](README.md) | 简体中文

把单个 HTML 文件发布成一个可以分享的链接。自己部署在 Cloudflare 上，免费额度就够用。

- **发布很快**：拖入文件、粘贴代码，或者在终端里 `pages upload ./demo.html`，立刻得到 `https://你的域名/<路径>`
- **不用记密钥**：用通行密钥（Touch ID、Face ID、Windows Hello）登录后台
- **谁能看由你定**：每个页面可以公开、仅限分享链接，或者仅登录可看
- **一个列表看全部**：搜索、排序，鼠标指向哪一行，右侧就实时预览哪个页面
- **中英文界面**：后台按浏览器语言自动显示中文或英文，右上角可以手动切换
- **零运维**：一个 Worker 加 D1 和 KV，数据表首次请求时自动创建，没有迁移步骤

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kingcanfish/pagedrop)

点击按钮后，Cloudflare 会把仓库复制到你的账号，自动创建 KV 和 D1，并让你填写一个密钥：

| 名称 | 用途 |
| --- | --- |
| `ADMIN_TOKEN` | 首次登录和找回访问权限用。填一个足够长的随机字符串，例如 `openssl rand -hex 32` 的输出 |

部署完成后：

1. 打开站点，点「登录」，输入 `ADMIN_TOKEN`
2. 在弹出的「账户」里点「添加通行密钥」
3. 以后点「登录」只需要按一下指纹

## 手动部署

```bash
git clone https://github.com/kingcanfish/pagedrop.git
cd pagedrop
pnpm install
npx wrangler login
npx wrangler deploy              # 首次部署会自动创建 KV 和 D1
npx wrangler secret put ADMIN_TOKEN
```

想用自己的域名，在 Cloudflare 控制台的 Workers → 你的 Worker → Settings → Domains & Routes 里添加。

> 通行密钥和域名绑定。换域名之后，用 `ADMIN_TOKEN` 登录一次，再在新域名下重新添加通行密钥。

## 登录方式

| 方式 | 用在哪 | 说明 |
| --- | --- | --- |
| 通行密钥 | 网页端 | 日常使用。可以给每台设备各添加一个，随时移除 |
| `ADMIN_TOKEN` | 网页端、API | 首次登录和兜底。存放在 Cloudflare 的 Secret 里，忘了就运行 `wrangler secret put ADMIN_TOKEN` 重设 |
| 命令行令牌 | CLI、脚本、curl | 登录后在「账户」里生成，只显示一次，可以单独撤销。不能用来管理通行密钥或生成新令牌 |

网页端登录后使用 HttpOnly 会话 Cookie，有效期 30 天。

## 谁可以看

发布时选择，以后也可以在「编辑」里修改：

| 选项 | API / CLI 取值 | 首页列表 | 谁能打开 |
| --- | --- | --- | --- |
| 公开 | `public`（默认） | 显示 | 任何人 |
| 仅限分享链接 | `link` | 登录后才显示 | 拿到完整分享链接的人，链接里带随机密钥：`/my-demo?key=…` |
| 仅登录可看 | `private` | 登录后才显示 | 登录后的你自己 |

想让分享链接失效，把页面改成其他选项即可；再改回来会生成新的链接。没有权限的人看到的「找不到页面」和路径不存在时完全一样。

用 `pages upload -f` 或 API 替换页面时，不指定可见性就保持原来的设置。

## 命令行

```bash
npm link                         # 在项目目录运行，安装 pages 命令（需要 Node 22.18+）

pages config --url https://你的域名 --token <命令行令牌>

pages upload ./demo.html                       # 路径自动生成，标题取自 <title>
pages upload ./demo.html --id my-demo -f -o    # 指定路径，替换已有页面，发布后打开
pages upload ./demo.html --visibility link     # 可选 public、link、private，发布后输出分享链接
echo "<h1>Hello</h1>" | pages upload - --title "Quick"

pages list
pages pull my-demo -o backup.html
pages delete my-demo
```

不装 CLI 也可以直接调用 API：

```bash
curl -X POST https://你的域名/api/pages \
  -H "Authorization: Bearer <命令行令牌>" \
  -F "file=@./index.html" \
  -F "id=my-demo"
```

## 本地开发

```bash
pnpm install
cp .dev.vars.example .dev.vars   # 填一个本地用的 ADMIN_TOKEN
pnpm dev                         # http://localhost:8788
pnpm typecheck
pnpm test                        # 用本地临时存储测试 Worker 和 CLI
```

`localhost` 上也可以添加和使用通行密钥。

整个项目都用 TypeScript。每次本地启动和部署前，Wrangler 会自动把 `client/` 打包成 `public/assets/app.js`，所以要改的是源码，不是打包结果。CLI 由 Node 直接运行 TypeScript，需要 Node 22.18 或更高版本。

## 安全模型

- 页面默认**公开**，可以逐个修改（见[谁可以看](#谁可以看)）；发布、编辑、删除需要登录
- 分享链接谁拿到都能用，请像密码一样对待
- 修改可见性立即生效，并且和新内容同时切换。删掉私有页面里的某些内容并改为公开，可以一次保存完成
- 发布的页面和后台在同一个域名下。页面里的脚本读不到会话 Cookie，但在你登录期间可以用你的身份调用后台接口，包括读取非公开的页面。**只发布你信任的 HTML**
- 如果要托管来源不完全可信的页面，把 `wrangler.jsonc` 里的 `SANDBOX_PAGES` 改成 `"true"`：页面会在隔离的源里运行，无法调用后台接口。代价是这些页面用不了 `localStorage` 和 Cookie
- `ADMIN_TOKEN`、会话和命令行令牌都只以哈希或 Secret 的形式保存，令牌明文只在生成时显示一次

## 项目结构

```
src/index.ts          路由入口
src/routes/           页面接口、登录接口、页面访问
src/lib/              鉴权、页面存储与访问控制、数据表定义、公共工具
src/lib/api.ts        后端、后台界面和 CLI 共用的接口类型
client/app.ts         后台界面
client/i18n.ts        后台界面的中文翻译
public/               HTML、样式和打包后的后台界面
bin/pages.ts          零依赖 CLI
test/                 Worker 和 CLI 的测试
wrangler.jsonc        Worker、KV、D1 绑定
```

单个页面最大 20 MiB（KV 单值上限 25 MiB）。

## License

MIT
