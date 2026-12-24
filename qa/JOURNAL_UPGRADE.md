# 拾光 · Markdown、标签与附件升级

基线为 main 上的 eed0161。沿用四个已有路由、侧边栏、账号设置、详情弹窗、检索和对话。当前仓库没有单独的“时光图谱”和“洞察与成长”页面。本次没有建立跨记录的 AI 关系网络，保留原有的同名主题查询。

## 启动和快速验收

1. 等待旧服务完成正在处理的记录，备份数据库。关闭原来运行拾光的服务窗口。若使用后台桌面启动器，重启电脑后再打开 Docker Desktop 也可以释放旧端口。仅刷新网页无法让旧后端加载新代码。
2. 在项目根目录打开 PowerShell。此工作区已经安装新依赖，可运行 `.\Start.ps1`。其他电脑拿到新代码后首次运行 `.\Start.ps1 -Setup`。脚本会先启动数据库，再运行 Alembic 迁移，然后启动前后端。不要在旧服务并行运行时做迁移。保留原有 .env。
3. 打开 [拾光](http://127.0.0.1:3000/)，以独立测试账号登录。试写下文，点击“分屏”，展开“补充信息”，在地点添加上海，保存后应看到同一标签同时标注正文和补充信息。

~~~markdown
# 周末的片段

今天在 **窗边** 读书，很开心。 #上海 #阅读

> 还想再来这里。

行内示例 `#代码` 和 [带锚点的链接](https://example.org/#片段) 不会产生标签。
~~~

4. 输入 # 后可以搜索、选择或创建标签。空格分隔的中文、数字、英文、下划线及短横线可用于正文标签。名称带空格或标点时请在补充信息中单独添加。存在同名异类标签时可以指定正文对应类别。Ctrl 或 ⌘ 搭配 B、I、K 分别设置粗体、斜体、链接，搭配 Enter 提交。Tab 可选首条建议。
5. 上传图片与音频，刷新验证草稿，提交后打开详情核对排版、原图、原始录音与转写。录音和定位需要浏览器授权，在手机上请使用安全连接。手机分屏采用上下排列。
6. 逐条核对识别依据。可以修正内容和类别、拒绝、忽略或确认全部待确认项。确认后会写入标签索引，撤销该确认只移除对应的识别来源，保留手动和正文来源。点击详情中的标签可前往相关记录。在“我的记录”展开“筛选与管理标签”可查看次数、时间、改名、合并、删除及组合筛选。删除标签会移除索引，不改写原文中的 # 字样。
7. 记录日期、服务器创建时间、可选的事件起止时间分别保存。事件时间按当地墙上时间记录，不进行时区转换。事件时间筛选按区间重叠匹配，月历沿用记录日期。

## 数据、隐私与模型

- Alembic 版本 5c6e85d4e8e6 在 814559f4d8b9 上追加 tags、record_tags、record_media 三表和账号归属、唯一约束及索引，给 records 增加 Markdown 标识、事件起止、正文绑定与草稿摘要，给 extracted_facts 增加来源类型及附件编号。旧记录按纯文本打开，重新保存后采用 Markdown。仅对历史已确认记忆回填标签，不修改旧原文，不重跑模型。旧的目标、事件、偏好分别索引到主题、活动、自定义，原记忆类别保留。降级会删除本次新增的表和字段，包括附件，实际回退前必须先备份。
- 正文、附件与标签在同一数据库事务中写入。附件原件以 PostgreSQL 二进制保存，通过登录账号校验后读取。每条最多 8 个，原始文件合计不超过 6 MiB。支持静态 JPEG、PNG、WebP，最高 1600 万像素，以及 WAV、MP3、WebM、Ogg、M4A 等音频。播放仍依赖浏览器解码能力。Markdown 不加载远程图片，不执行原始 HTML。
- 新建草稿按账号保存在 localStorage，草稿文件用 IndexedDB。编辑已有记录的草稿使用当前标签页的 sessionStorage，刷新后打开同一版本并再次编辑可恢复。浏览器本机数据没有单独加密，不跨设备同步。共用设备应使用独立浏览器配置，并在离开前清理草稿。保存时先检查新版后端能力，连接失败保留输入。
- 更新原文或记录日期时，沿用重提取规则，旧正文审核会清除。单独更新标签不清空审核。修改转写仅清除该附件的旧候选及对应识别标签，不会改写原始音频。识别仍通过 FastAPI 后台任务执行，数据库保存状态和记录版本。失败或进程中断后可从详情重新处理，没有额外部署队列。
- 文字沿用 AI_PROVIDER 与现有 DeepSeek 或模拟规则。原文识别的依据必须是正文中的连续片段。图像识别输出的依据来自模型生成的描述或可见文字，需对照原图核实。识别不使用 EXIF 坐标和拍摄时间，图像发给模型前重新编码，不发送原始元数据。禁止识别人脸身份，图像的直接人物类别输出会被过滤。语音转写可修正，勾选分析已有转写时只发送文字。可信度由模型给出，心情提示为推测。
- 可选附件服务通过同一 OpenAI SDK 连接。只有部署者已取得授权时才配置下表中的服务端环境变量。密钥不要放入前端、测试日志或版本库。配置后重启后端，添加附件并勾选对应分析。视觉和转写可单独启用。未配置时页面会提示仅保存，不能用文字模型冒充看图或听音。重试会再次处理此前选择分析且失败的附件。云端对话可能引用已确认的附件记忆。

| 变量 | 用途 |
| --- | --- |
| MEDIA_BASE_URL | 兼容服务的 API 根地址，通常包含 /v1。仅支持 HTTPS 或本机回环 HTTP |
| MEDIA_API_KEY | 独立服务端密钥，不会自动借用 DeepSeek 密钥 |
| VISION_MODEL | 支持图像输入和 JSON 对象返回的 chat/completions 模型名 |
| TRANSCRIPTION_MODEL | 支持 audio/transcriptions 的语音转写模型名 |

在线查地点仅在点击后向 [Open-Meteo 地名查询](https://open-meteo.com/en/docs/geocoding-api)发送搜索词。选择定位或地名结果后，天气查询向 [天气预报](https://open-meteo.com/en/docs)或[历史天气](https://open-meteo.com/en/docs/historical-weather-api)发送坐标及事件起始日期，缺少事件时间则使用记录日期。结果仅作参考，需手动点“添加”。网络失败、无可靠结果或不授权时可留空。

## 接口和代码清单

| 范围 | 文件和职责 |
| --- | --- |
| 存储 | backend/app/db.py、backend/migrations/versions/5c6e85d4e8e6_journal_tags_and_media.py，模型和增量迁移 |
| 接口 | backend/app/main.py、tags.py、media.py，标签归一化、分类、来源、归属校验、附件校验与识别 |
| 提取与引用 | backend/app/ai.py、prompts.py、processing.py、search.py、dialogue.py，扩展维度、保护已审核结果、引用校验 |
| 写作 | frontend/app/Editor.tsx、Dimensions.tsx、Attachments.tsx、entries.ts、Composer.tsx，共用编辑器、草稿、上传、录音、地点与天气 |
| 浏览与审核 | frontend/app/Archive.tsx、TagLibrary.tsx、Detail.tsx、Memory.tsx、MemoryShelf.tsx、Sidebar.tsx、Journal.tsx，筛选、管理、引用、审核与提示 |
| 样式与依赖 | frontend/app/layout.tsx、writing.css、frontend/package.json、package-lock.json、backend/requirements.txt |
| 测试与说明 | backend/tests/test_journal.py、qa/regression.py、qa/journal_flow.py、qa/migrate_journal.py、README.md、本文 |

- GET、POST /tags 查询或创建标签。PATCH、DELETE /tags/{id} 修改或删除。POST /tags/{id}/merge/{target} 合并索引。
- GET /media-capabilities 查询可用服务。GET /media/{id} 读取当前账号附件。
- POST /records 与 PUT /records/{id} 兼容原请求，可附加 event_start、event_end、marks、body_choices、attachments。新增文件以 Base64 传入，已有附件只传编号、类型、转写和分析选择。编辑时省略附件字段会保留现有文件，明确提交空数组则移除。
- GET /records/{id} 增加标签、附件和识别来源。POST /archive 可按 tag_ids 组合、record_type 和 event_dates 筛选。POST /memories 与单条审核增加 ignored，单条审核可修正 kind。POST /records/{id}/confirm 对待审核项执行原子批量确认。

## 验证方法

本轮只使用临时库与独立账号。用项目虚拟环境执行 `python qa/migrate_journal.py` 检查有旧数据的迁移和降级。运行 `python backend/verify.py` 验证后端，真实向量用例需要本地 BGE-M3 权重。在安装 Playwright 与 Chromium、端口 3000 有本项目前端时执行 `python qa/regression.py`。浏览器请求拦截到隔离 FastAPI 实例，避免将合成记录发送到个人数据库。设置 QA_JOURNAL_ONLY=1 可只运行本次新增的浏览器用例。


## 本轮实际验收

| 项目 | 结果 | 本机日志 |
| --- | --- | --- |
| TypeScript | npm.cmd --prefix frontend run check 退出码 0 | qa/md-ts.log |
| Next.js 生产构建 | webpack 构建成功，静态页 6/6。在临时目录使用同一套源码、配置与已安装依赖，避免修改正在使用的开发缓存 | qa/md-build.log |
| 后端 pytest | 32/32 通过，38.10 秒。包含真实 PostgreSQL、pgvector 与本地 BGE-M3 | qa/md-full.log |
| 旧库迁移 | 旧原文、三种审核状态、只索引已确认记忆、Alembic 结构比对及回退均通过 | qa/md-migrate.log |
| Chromium 浏览器 | 29 组 PASS 日志，含原回归、API 检查和新增 M1 至 M6。各组有重叠，不按独立用例计算 | qa/md-browser.log |
| 代码检查 | git diff --check 与部分 Python 文件 Ruff F 规则通过。项目没有 ESLint 脚本和配置，本轮没有运行 ESLint | 终端 |

验收对照如下。

- 1 至 5 项。标题、中文和数字、转义、代码、链接锚点、补全和创建均通过。M1 额外检查了光标、快捷键、原始 HTML 不执行、工具栏和分屏。
- 6 至 9 项。通过真实数据库检查地点与正文共用标签、多来源不重复计数、同名异类和歧义选择、创建时间与事件区间、人物关系和多值维度。M4 覆盖记录类型、管理和改名后原文保持不变。
- 10 至 12 项。M2、M3、M5 检查附件随草稿恢复、图片实际解码、音频实际播放、编辑草稿刷新恢复、修正转写、附件反查。使用纯色测试图、静音 WAV 和浏览器 MediaRecorder 的静音输入，没有访问真实麦克风。
- 13 至 15 项。真实写入候选、确认、修正类别、批量原子性、拒绝、忽略、失败与重试均通过。文字模型使用本地规则或受控 SDK 响应，视觉和转写使用受控接口响应。未调用真实 DeepSeek、图像模型或语音模型，不代表真实识别准确率。
- 16 至 17 项。旧记录可读可编辑。Chromium 的 1366×844 与 390×844 视口均经过页面检查，未进行真机 Safari 或真实麦克风测试。M6 用受控响应覆盖查地名、天气失败、查询成功后手动确认。另用地名上海和 2025-06-01 直接请求两个真实公开接口，均返回数据。未调用用户的真实位置。

回归中修正了旧文本检索多返回空字段、转义井号误分类、转写输入框刷新后定位不稳定、回填旧数据时 PostgreSQL 参数类型冲突等问题。测试库已清理。实际个人库尚未迁移。当前使用旧后端时，浏览器会保留草稿并停止提交，以免丢失新字段。启动新版后，未登录访问 /api/media-capabilities 应得到 401，旧服务会返回 404。
