# 墨屿 Markdown 文档库

墨屿是基于 [sharat87/markdown-site](https://github.com/sharat87/markdown-site) 修改的 Markdown 文档库。上游项目采用 MIT License，原始许可保留在 [`LICENSE.txt`](LICENSE.txt)。

文档以 Markdown 内容和相对路径保存在 SQLite 数据库中。目录由文档路径自动生成：例如 `docs/guide/start.md` 会显示在 `docs/guide` 文件夹下。数据库首次启动时从 `pages.txt` 指定的 Markdown 文件导入一次；之后数据库是唯一数据源。

## 本地启动

需要 Python 3.9 或更新版本。

```bash
python -m venv .venv
```

激活虚拟环境并安装依赖：

```powershell
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Linux/macOS 使用：

```bash
source .venv/bin/activate
pip install -r requirements.txt
```

每位部署者都应为自己的实例生成并保管独立的管理员令牌，不要使用他人实例的令牌，也不要把令牌提交到 GitHub。Windows PowerShell：

```powershell
$env:MDWEB_ADMIN_TOKEN = python -c "import secrets; print(secrets.token_urlsafe(32))"
Write-Output $env:MDWEB_ADMIN_TOKEN
python app.py
```

Linux/macOS：

```bash
export MDWEB_ADMIN_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
python app.py
```

浏览器打开 <http://localhost:8000>。点击「管理员验证」并输入服务器配置的管理令牌后，当前标签页会开放文档和文件夹管理；令牌仅保存在当前标签页会话中，并在刷新时重新向服务器验证。未设置 `MDWEB_ADMIN_TOKEN` 时，文档可读，但写入 API 会关闭。

手机浏览器可使用“添加到主屏幕”安装墨屿；从主屏幕启动后会以全屏应用窗口打开，并适配刘海与圆角屏幕的安全区域。普通浏览器标签页仍保留浏览器自身的地址栏和工具栏。

上面的环境变量只对当前终端及其启动的进程有效。重新打开终端后，需要重新设置；部署到服务器时，应在 systemd、容器编排或托管平台的服务环境配置中设置并妥善保管，不要写入仓库文件。其他用户拉取项目后，应自行生成令牌并配置在自己的实例中。

## 部署到服务器

把代码部署到 Linux 主机，安装 `requirements.txt` 中的依赖，并为该实例配置独立且稳定的 `MDWEB_ADMIN_TOKEN`。可用 `python -c 'import secrets; print(secrets.token_urlsafe(32))'` 生成随机令牌，并保存到服务器的服务环境或密钥管理配置中；不要把真实令牌提交到 GitHub。用 Gunicorn 启动 Flask 应用：

```bash
gunicorn --bind 127.0.0.1:8000 'app:create_app()'
```

再由 Nginx、Caddy 或其他 HTTPS 反向代理对外提供服务。把 `instance/` 挂载到持久化磁盘；数据库默认位于 `instance/markdown.db`。也可通过 `DATABASE` 环境变量指定其他 SQLite 文件路径。**不要把 `instance/` 放在临时容器层**，否则重建容器会丢失文档。建议在维护窗口停止应用后备份数据库文件。

首次启动会导入 `pages.txt` 中的示例 Markdown 文档。导入标记保存在数据库中，后续重启不会覆盖数据库内容。部署前也可以将 `pages.txt` 和对应的 `.md` 文件删掉或替换成自己的初始内容。

## 文档管理

- **文档设置**：验证管理员后，可新建文档、编辑当前文档、导入 Markdown 文件或整个文件夹，也可用本地 `.md` 文件替换当前文档。
- **批量导入**：文件夹导入会保留相对目录结构；单个文档最大 1 MiB，每次请求最大 32 MiB。导入遇到同路径文件时默认不覆盖；勾选「覆盖导入时遇到的同路径文档」后可替换。
- **编辑或移动**：修改内容，也可更改路径以移动到另一个文件夹。
- **删除**：从当前文档操作；首页 `index.md` 受到保护。
- **文件夹**：完成管理员验证后，可从目录旁的「＋」或文件夹「···」菜单创建、重命名和删除文件夹。删除文件夹会递归删除其下的所有文档；空文件夹也会保留在数据库中。
- **浏览**：左侧支持按名称或路径搜索；右侧显示文档标题目录。

Markdown 原始 HTML 会经过净化；文档里的 JavaScript 示例不会执行。Markdown 渲染器、高亮、数学和流程图库由 CDN 加载，页面首次使用仍需要网络连接。

## 检查

```bash
python -m unittest discover -s tests -p "test_*.py"
```
