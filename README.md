# 拾光 · 个人自我探索与成长系统

你不需要被定义，你只需要慢慢认识自己。

新版支持 Markdown、八类标签、图片与录音。升级前请看[编辑器与附件使用说明、迁移和验收](qa/JOURNAL_UPGRADE.md)。附件模型需要单独配置，默认只保存文件。

这是一个单机优先的中文 Web 应用。首页只需要一段原文和日期。保存后会打开详情，可以核对原文依据、确认、修改或拒绝提取结果。我的记录按日期倒序显示。我的记忆支持关键词、语义与混合检索。记忆对话从当前账号的原文中选取证据，每条引用都可以打开。

## Windows 快速启动

### 已有项目的朋友如何更新

如果已用 Git 克隆本仓库，先保存本地修改，再在项目根目录执行下面两行。第一条命令会切换到主分支，第二条只接受可以直接合并的更新。若有冲突或本地独有的提交，请先核对差异，不要强制覆盖。

~~~powershell
git switch main
git pull --ff-only origin main
~~~

更新后双击 `Install-Desktop.cmd` 即可在当前 Windows 账号的桌面创建快捷方式。请保留项目文件夹，移动后需要重新创建快捷方式。

- **拾光** 打开本机版本，优先使用 Edge 独立窗口。可直接双击 `Open-Shiguang.cmd`。
- **拾光－更新并启动** 先同步 GitHub 的 main，再启动。需要 Git 克隆和仓库访问权限。网络失败时使用本地代码，已跟踪文件有未提交修改时停止。请先保存草稿并等待记录处理完毕，后端或依赖变更可能重启服务。
- ZIP 解压版只创建本机入口。桌面图标不会安装 Docker、Node.js 或 Python。首次安装请先完成下方准备工作。

登录后可在侧边栏点击「写下记录」，或直接打开最近的日记。手机端点左上角菜单。左下角账号菜单的「设置」可隐藏最近记录。

### 首次安装

准备 Windows 10/11 x64、带 py 启动器的 Python 3.12、Node.js 24 LTS、npm、Docker Desktop 和支持 --wait 的 Docker Compose v2。打开 Docker Desktop 并使用 Linux 容器。安装依赖和下载模型需要联网。BGE-M3 权重约 2.27 GB，建议至少留出 10 GB 磁盘和 8 GB 可用内存。应用使用 CPU，无需显卡。

将压缩包完整解压，在包含本文件的目录打开 PowerShell。首次执行

~~~powershell
.\Start.ps1 -Setup
~~~

若本机执行策略不允许脚本，可直接使用下方手动步骤。脚本会在缺少 .env 时生成随机数据库密码，以 Mock 模式启动，安装依赖、启动数据库、迁移并运行前后端。以后使用 `.\Start.ps1`，有依赖变动时再加 -Setup。已有 .env 不会被覆盖。看到 Next 就绪后打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)，注册任意本地账号。Ctrl+C 停止应用，`docker compose stop` 停止数据库，数据保存在命名卷中。

初次使用 BGE-M3 会下载模型，处理可能需要数分钟。原文先提交到 PostgreSQL。建议只启动一个后端进程，每个进程都会加载一份模型。可在手动安装完成后先预热，再启动后端。

### 第一次试用

1. 记录日期选一个月前，写下「最近我开始对人工智能产生很大兴趣。以前我觉得自己应该沿着会计专业继续发展，但最近越来越想接触计算机、算法和技术。」
2. 保存并查看记忆线索。核对引文，修改一条信息，关闭后从我的记录重新打开。原文应保持不变。
3. 在我的记忆里选关键词，搜「人工智能」。再记录「收到心仪大学的录取通知书，激动得一夜没睡。」处理结束后，选语义检索，搜「升学方面有什么好消息？」。
4. 在记忆对话中问「我最早是什么时候开始对 AI 感兴趣的？」。点击带日期的原文可查看记录。记录日期由用户填写，写入时间由服务器保存。最早检索结果只能说明已有记录的时间范围。
5. 试问「我什么时候搬去巴黎的？」。如果记录中没有依据，应提示无法确定。

## 运行模式和数据去向

| 配置 | 实际行为 |
| --- | --- |
| AI_PROVIDER=mock | 默认。后端按少量中文规则匹配原文，只展示匹配片段，不生成语言模型解读。无需密钥。 |
| AI_PROVIDER=deepseek | 保存、编辑、重新处理会把该条完整原文和记录日期送到 DeepSeek。对话发送本次问题及至多 6 段候选原文、序号和日期，每段最多 400 字。无需发送用户名、密码或全库。可能产生费用。 |
| EMBEDDING_MODEL=BAAI/bge-m3 | 与上面两个模式独立。用 Sentence Transformers 在本地 CPU 计算 1024 维向量。首次加载从 Hugging Face 下载公开模型。搜索词、原文向量不发送给 DeepSeek。 |
| EMBEDDING_MODEL=off | 明确关闭向量，仅供轻量试用。关键词可用，语义搜索会提示不可用。恢复 BGE 后在记录详情重新处理。 |

只有后端读取根目录的 .env。模型提供商的切换对该实例中所有账号生效，开启云端模式前请确保使用人知情同意。普通搜索只用本地服务。云端模式会发送选中的历史片段，即使这些记录最初在 Mock 模式下创建。切换模式不会自动补发全部原文。详情会显示每项提取的来源。

## 手工安装和启动

以下命令均以项目根目录为起点。首次安装时创建配置，已有 .env 时跳过复制。将 POSTGRES_PASSWORD 改成自己的随机长密码，再初始化数据库。

~~~powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
docker compose up -d --wait
docker compose ps
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-ml.txt
.\.venv\Scripts\python.exe -m pip check
~~~

### 配置 DeepSeek

需要真实提取和解读时，在根目录 .env 设置下列变量。密钥通过 [DeepSeek 开放平台](https://platform.deepseek.com/) 创建，只在自己的电脑填入。保持 POSTGRES_PASSWORD 和已有数据卷一致。不要放入 frontend、NEXT_PUBLIC 变量、聊天、截图或提交记录。修改后重启后端。

~~~dotenv
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-flash
EMBEDDING_MODEL=BAAI/bge-m3
COOKIE_SECURE=false
~~~

2026-12-16 核对 [官方模型名和兼容接口](https://api-docs.deepseek.com/zh-cn/)、[JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode/) 和 [思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)。后端仅接受官方基址。使用 OpenAI Python SDK 的 chat completions，关闭思考模式，指定 JSON 对象并验证结构。单次请求超时参数 20 秒，可重试的连接、限流或服务器异常由 SDK 最多重试两次，空内容或格式错误额外重试一次。失败不会切换成 Mock。

### 迁移和后端

~~~powershell
cd backend
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m alembic check
# 可选，首次运行前预热 BGE-M3
..\.venv\Scripts\python.exe -c "from app.vectors import encode; print(len(encode(['测试'])[0]))"
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
~~~

预热输出 1024 表示本地模型加载成功。PyCharm 可直接打开项目，解释器选根目录 .venv 下的 Python，工作目录为 backend，模块名填 uvicorn，参数填 `app.main:app --host 127.0.0.1 --port 8000 --no-access-log`。数据库默认连接本机 5432 的 slowly 库和 slowly 用户。如使用其他 PostgreSQL，可设置仅在后端使用的 DATABASE_URL，格式为 `postgresql+psycopg://USER:PASSWORD@HOST:PORT/DB`，密码中的特殊字符要 URL 编码。

### 前端

另开终端，在项目根目录执行

~~~powershell
cd frontend
npm ci
npm run dev
~~~

使用统一入口 http://127.0.0.1:3000，Next 将 /api 转给本机 8000。构建验证用 `npm run build` 和 `npm run check`。生产构建可通过 `npm start` 在本机运行。不要让 dev 和 start 同时占用同一端口。

## 验证

在根目录执行。脚本要求当前数据库用户有创建数据库和启用 vector 扩展的权限，默认 Compose 用户可用。脚本只创建带随机后缀的独立测试库，测试完成后清理该库。常规测试固定使用 Mock 和 SDK 的本地 HTTP 测试响应，不会调用付费接口。

~~~powershell
.\.venv\Scripts\python.exe backend\verify.py
# 快速回归，跳过需要模型权重的语义用例
.\.venv\Scripts\python.exe backend\verify.py --quick
# 可选，配置真实密钥后，额外将内置虚构样本发送给 DeepSeek，会产生 API 用量
.\.venv\Scripts\python.exe backend\verify.py --live
~~~

浏览器验收需先启动前后端，使用独立开发实例和 Mock 模式。脚本注册一个随机测试账号，结束前删除样本记录，保留无记录的测试账号。

~~~powershell
.\.venv\Scripts\python.exe -m pip install playwright
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe backend\tests\browser_flow.py
~~~

## 代码与边界

- `backend/app/db.py` 定义配置、用户、会话、原始记录、提取、分段向量与反馈。`backend/migrations` 管理 Alembic 迁移和 HNSW 余弦索引。每条业务查询使用当前会话的用户标识，子表使用记录与用户的复合外键。
- `backend/app/main.py` 实现身份认证与 API。Argon2id 哈希密码，随机会话令牌只在 HttpOnly、SameSite=Strict 的 Cookie 中传递，数据库保存摘要，7 天过期。写请求需 X-Journal 请求头。使用 HTTPS 时再将 COOKIE_SECURE 设为 true。
- `backend/app/processing.py` 在原文提交后执行后台任务。按版本检查结果，防止旧任务覆盖已修改的内容。重新处理保留已审核信息，编辑原文会清除旧关联并重建。删除原文会级联清理关联提取、向量和反馈。没有持久任务队列，进程中断后可点重新处理。
- `backend/app/ai.py` 集中封装提供商，`prompts.py` 保存提示词。新提供商实现 generate 接口。原文引用必须逐字连续匹配，所有自动提取初始为待确认。置信度属于模型自报值，未经校准。
- `vectors.py` 按 400 字分段、重叠 64 字。`search.py` 做中文问句拆分、少量同义词扩展、原文和用户已确认记忆的关键词匹配、pgvector 余弦检索。用户修正过的理解会作为独立检索依据展示，并同时保留原文片段；询问“修改/修正过什么”时可直接检索已修正记忆。候选少时补做当前账户范围内的精确计算。向量相似度阈值 0.54，命中关键词加权，日期筛选使用记录日期。「最近」默认北京时间近 30 个日历日，含今天。主题关联取同名未拒绝主题。检索最多展示 15 条，不能保证找到所有相关经历。
- `dialogue.py` 将检索片段和用户已确认的记忆理解一并交给模型。用户修正的理解与原文冲突时，回答必须区分原始记录和后续修正，不能覆盖或篡改原文。原文引用与记忆引用分别校验，并在返回前复查所属账号、记录版本、日期及记忆当前状态。缺少两天以上的证据时，不据此总结长期变化。AI 解读单独显示，文字匹配无法证明推断正确。对话每次独立提问，不保存问题和回答全文。点赞反馈只保存回答编号、操作和关联记录。
- `frontend/app` 提供四个页面和详情弹窗。单条原文最多 12000 字。只适合可信本机使用，未配置公网部署所需的网关、账号找回、频率限制或独立的静态数据加密。数据库管理员及设备管理员可以读取数据，请保护本机和备份。请勿开启模型 SDK 调试日志或 SQL 参数日志。

## 常见问题

| 现象 | 排查与恢复 |
| --- | --- |
| docker compose 无法连接 | 启动 Docker Desktop，检查 Linux 容器、5432 端口和 .env。用 docker compose logs db 查看启动情况。 |
| 数据库密码错误 | 数据卷首次初始化后，直接改 .env 不会更新数据库密码。恢复原配置或通过数据库管理工具修改用户密码。不要用 down -v 排查，删除卷会丢失数据。 |
| 缺少 vector 或表 | 使用带 pgvector 的镜像，检查扩展权限，在 backend 重新运行 alembic upgrade head。 |
| API 不可用、401 或余额不足 | 核对根目录配置、模型名、密钥、账户余额与网络，重启后端后打开原记录重新处理，无需重复粘贴。 |
| 处理时间长或向量生成失败 | 先运行预热命令查看模型下载和内存情况。可把 EMBEDDING_MODEL 设为包含完整 BGE-M3 模型的本地绝对目录，Windows 建议用正斜线。模型路径变化后需重新处理旧记录。 |
| 页面显示服务不可用或登录后跳回 | 先访问 http://127.0.0.1:8000/mode。确认后端、前端未占错端口，本地 HTTP 用 COOKIE_SECURE=false，避免交替使用 localhost 与 127.0.0.1。 |
| Windows 提示 npm.ps1 被禁用 | 用 npm.cmd 代替 npm，或在命令提示符执行手动安装命令。 |
