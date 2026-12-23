# 拾光第一阶段开发与验收

本轮基于 main 的 50653ac 增量开发。保留了 Next.js、FastAPI、PostgreSQL、pgvector、侧边栏、海岸背景和原有检索逻辑。没有改动 .env、启动器、表结构和迁移文件。

## 改动与使用入口

| 文件 | 作用 |
| --- | --- |
| frontend/app/Journal.tsx、api.ts | 读取账号 ID，限制过期页面的请求，跨标签页同步登录、退出，处理离线和服务错误 |
| frontend/app/Composer.tsx | 按账号在本机自动存正文和日期，恢复及切换分支草稿，清除前确认，展示字数、昨天或今天、Ctrl 或 ⌘ 加 Enter 提交 |
| frontend/app/Archive.tsx、Browse.tsx | 原文关键词和日期范围、时间轴、月历标记、按日浏览、分页、取消旧查询、错误重试 |
| frontend/app/Detail.tsx | 原文阅读、编辑放弃确认、定位相关记忆、审核冲突检查、显示同主题依据范围 |
| frontend/app/Memory.tsx、MemoryShelf.tsx | 整理待确认、已确认、已修正、已拒绝记忆，按类型、关键词和日期筛选，恢复待确认，保留三种检索方式，回望两个日期 |
| frontend/app/Chat.tsx、globals.css | 独立提问说明、错误保留输入、引用折叠与回看、反馈重试、桌面和移动端样式 |
| backend/app/main.py | 账号校验、提交去重、浏览查询、审核并发校验 |
| backend/app/dialogue.py、processing.py | 最早引用按问题相关性选择，重新处理时保留人工恢复待确认的线索 |
| backend/tests/test_browse.py、test_dialogue.py | 草稿重试、权限、分页、日历、审核冲突、恢复后重试和引用测试 |
| qa/regression.py、backend/tests/browser_flow.py | 在临时库里复用原浏览器回归，补充断网、跨账号、双窗口、存储失败、日历、整理、回望和对话测试 |
| qa/round2/live.py、qa/round2/offline.py | 适配记忆页的检索入口。本轮未在用户库运行这两套脚本 |

## 接口与数据

- 新增只读 POST /archive。按当前用户查询原文，支持 q、start、end、offset、calendar、day，每页 30 条。日历标记来自当前月匹配记录的分组计数。
- 新增只读 POST /memories。按用户及原文归属查询，支持 q、kind、status、start、end、offset、compare，每页 20 条。corrected 表示目前已确认且有修正历史。回望从已确认记忆中取最早、最近两个不同日期的样本，资料不足时不下判断。
- GET /me 增加 id。原接口可选传 X-Journal-Owner 核对登录账号，授权仍由服务端会话决定。
- POST /records 增加可选 draft_id，使用账号与草稿编号确定记录 ID。同一份草稿的内容和日期原样重试只返回原记录，已被修改则返回 409。编辑后视作新草稿。原记录已删除时不保留永久去重凭据。
- PATCH /records/{rid}/facts/{fid} 增加可选 expected_status、expected_content。审核依据已变化时返回 409，不覆盖新内容。
- 兼容旧请求。无数据库迁移。编辑原文仍遵循原有重新提取规则，会清除旧提取和修正，界面在保存前说明。单独修改记忆不改写原文。

## 实测结果

| 验证内容 | 预期 | 结果 |
| --- | --- | --- |
| npm.cmd --prefix frontend run check | TypeScript 无错误 | 通过 |
| npm.cmd run build | 生产构建成功 | 通过，Next.js 16.5.2，生成 6/6 静态页面。在临时源码副本使用相同配置和已安装依赖，避免影响正在使用的开发服务 |
| npm.cmd --prefix frontend run lint | 可执行 ESLint | 缺少 lint 脚本和 ESLint 配置，未执行检查 |
| backend/verify.py | 临时库迁移、真实 PostgreSQL、pgvector 和本地 BGE-M3 检索 | 22/22 通过，39.49 秒。Alembic 未检测到结构差异 |
| qa/regression.py，含原 browser_flow.run | 原流程、新交互和 API 断言均通过 | 退出码 0，共 23 组 PASS 日志，包含交叉覆盖，不按 23 个独立用例计算 |
| E1–E7、侧边栏、A1–A3 | 原文、提取、审核、修正持久化、重新登录、重试、SQL 关联、检索、引用、错误归属和撤回 | 全通过 |
| P1–P3、P8–P9 | 请求中断保留正文及日期，换号不串稿，丢回执原样重试只增加一条，双窗口分开恢复，存储满时提示并保留输入 | 全通过 |
| P4–P7 | 日期及关键词筛选，日历返回保留选择，集中审核与恢复，回望可追溯原文，对话失败可重试 | 全通过 |
| 原 browser_flow 三组 | 注册、保存、修正、对话反馈、移动端重新登录、编辑及删除测试原文 | 全通过 |
| 本机 Next.js 代理冒烟 | 首页及模式请求成功，匿名不能浏览记录或记忆 | / 与 /api/mode 均为 200，匿名 POST /api/archive 与 /api/memories 均为 401 |

浏览器使用 Chromium 145，检查 1366×844 和 390×844 页面及截图。Playwright 通过路由把 /api 请求转给临时 FastAPI 实例，使用 Mock 且禁用向量模型。后端单独验证本地向量模型。DeepSeek SDK 用受控响应测试，本轮没有真实 DeepSeek 调用。临时数据库已清理。用户实例只做无凭据的只读检查。完整登录流程未在用户实例、真实手机或生产部署上复测。

本机日志保存在 qa/phase-api.log、qa/phase-browser.log、qa/phase-build.log，受 .gitignore 排除。可在已安装依赖、Chromium、Playwright、缓存 BGE-M3、数据库运行且 3000 提供本项目前端时，使用项目虚拟环境执行 python backend/verify.py 和 python qa/regression.py。回归脚本会自行创建和删除隔离测试库。

## 发现与复现

1. 同一条原文含“人工智能”和“会计”，把会计修正为“跨领域探索”，问最早何时对 AI 感兴趣。旧逻辑按内部 ID 截断，可能只引用“会计”。现按提问内容在最早记录内选择证据，并验证直接搜索修正文字仍能命中。
2. 修正记忆后拒绝、恢复待确认、重新处理原文。原逻辑会把它当作普通候选清除。现在保留用户主动恢复的记忆编号和修正内容。仍须确认后才能作为已确认记忆使用。
3. 上述两项修复已在隔离测试中通过。更新代码后请重启后端，让正在运行的实例加载新代码。

## 边界与后续

草稿按账号分隔，保存在当前浏览器的 localStorage，未加密，不跨设备同步。退出账号不会主动删除草稿。共享设备请清除草稿或使用独立浏览器配置。存储被拒绝或空间不足时会提示，离开前需要复制正文。删除浏览器数据会丢失草稿。

对话逐次独立检索，未提供跨会话记忆。回望提供可核查的两段经历，未生成画像、评分或长期趋势结论。建议下一轮优先做共享设备草稿隐私选项、真机输入及真实 DeepSeek 引用验收，再扩展多模态与长期分析。
