# 拾光三栏工作空间验收记录

本轮改动基于已有 Markdown、附件、标签和草稿代码。没有改动后端接口、数据库结构、模型配置或项目依赖。所有写入测试都使用临时 PostgreSQL 数据库和合成账号。验收后已清理临时库。

## 页面与文件

以下前端文件均位于 `frontend/app/`。

| 文件 | 作用 |
| --- | --- |
| `layout.tsx`、`globals.css`、`writing.css`、`workspace.css` | 移除动态星尘与大幅背景，使用墨色底、宋体标题、暖金控件和细分隔线。保留已有资源，左栏复用 Hills 山景。 |
| `Sidebar.tsx`、`Journal.tsx` | 左侧导航、独立新建入口、最近记录、设置与账号菜单。选中记录和数据变更通知由工作空间管理。 |
| `Composer.tsx`、`Editor.tsx`、`markdown.ts` | 日期和状态栏、字数与保存栏、格式工具、编辑及预览模式、标题定位与摘要。新建会把已有本机草稿留在切换列表。 |
| `Inspector.tsx`、`RecordContext.tsx`、`Dimensions.tsx`、`TagLibrary.tsx` | 可折叠的属性、大纲和标签。未打开正文时可选择最近记录。标签页区分正文、手动属性与已确认识别结果，标签库在新标签页打开。 |
| `Archive.tsx`、`Detail.tsx` | 列表显示标题、摘要、日期、状态和标签。打开详情可跳转大纲、修改属性、核对依据、编辑和删除。原有日历和筛选仍可用。 |
| `Memory.tsx`、`MemoryShelf.tsx` | 以行展示记忆内容、类别、日期、依据和审核操作。保留检索、回望、确认、修正、忽略、拒绝与恢复。 |
| `Chat.tsx` | 提问按时间排列，消息区独立滚动，输入留在底部，保留引用和反馈。每次独立检索，未引入持久会话。 |
| `qa/regression.py`、`qa/journal_flow.py`、`qa/workspace_flow.py` | 新增工作空间专项入口，适配属性行及标签改名断言。脚本位于项目根目录的 qa 下。 |

## 实测

| 验收项 | 实际结果 | 本地日志 |
| --- | --- | --- |
| TypeScript | 通过 | `npm.cmd --prefix frontend run check` |
| Next.js 生产构建 | 通过，6/6 个静态页面生成完成 | `qa/workspace-build.log` |
| 后端 pytest | 32/32 通过，包含真实本地 BGE-M3 和 pgvector | `qa/workspace-api.log` |
| 既有 Playwright 回归 | 29/29 组通过，覆盖账号、原文、记忆审核与引用、刷新、网络失败重试、并发草稿、Markdown、图片和录音 | `qa/workspace-final.log` |
| 工作空间 Playwright 专项 | 7/7 组通过，Chromium 145 | `qa/workspace-ui.log` |

### 工作空间专项

| 编号 | 预期与实际 |
| --- | --- |
| U1 | 1152、1280、1440、1920 像素宽度下三栏互不遮挡。独立折叠左右栏、切换三个标签页后，同一编辑器的选区、正文、属性仍在。通过。 |
| U2 | 修改正文即时更新大纲，忽略围栏代码中的伪标题，区分同名标题，识别下划线式标题。编辑、分屏、预览分别检查光标和滚动位置。通过。 |
| U3 | 1024、768、390、360 像素下右栏转抽屉，无横向溢出，Esc 关闭后正文不变。通过。 |
| U4 | 从侧栏和记录列表新建后，能切回已有草稿，刷新能恢复正文和地点。通过。 |
| U5 | 已保存记录能跳转末尾标题。修改天气后原文不变，回到列表能看到正确标签、摘要和代码占位，再通过大纲打开同一条记录。通过。 |
| U6 | 在 1366 与 390 像素宽度下提问，回复后输入框保持在可见底部。通过。 |
| U7 | 删除合成记录后右栏不残留其属性。登录后未见页面异常或控制台错误。通过。 |

## 如何复验

在项目根目录启动本地应用，确认 PostgreSQL 可用，前端监听 3000。浏览器脚本需要可用的 Python Playwright 和对应 Chromium。本次在用户缓存目录独立安装 Playwright 1.58.0，未加入项目依赖。

```powershell
npm.cmd --prefix frontend run check
npm.cmd --prefix frontend run build
.venv\Scripts\python.exe backend\verify.py
$env:PYTHONPATH = "$env:USERPROFILE\.cache\shiguang-ui-pw158"
.venv\Scripts\python.exe qa\regression.py
$env:QA_WORKSPACE_ONLY = "1"
.venv\Scripts\python.exe qa\regression.py
Remove-Item Env:QA_WORKSPACE_ONLY
```

## 边界与后续观察

- 浏览器走实际前端，Playwright 将 API 请求转到独立 FastAPI 实例。生成式问答与提取用 Mock，未调用真实 DeepSeek。天气用例模拟了成功和失败。实际本机首页、模式代理和直连模式接口另做了连通性检查。
- 匿名打开页时，两次 `/api/me` 返回 401 属于既有会话检查。专项只允许登录前该路径的预期 401，登录后的错误仍报错。
- 项目没有 ESLint 脚本或本地 ESLint 安装。手机验收使用 Chromium 视口模拟，未在真机软键盘和 Safari 上测试。
- 现有列表接口不含关联标签，列表只为进入视口的记录读取详情。长列表仍有额外请求，慢网络下标签可能晚于正文显示。
- 编辑模式显示 Markdown 源文。标题排版见预览和分屏。设置仍从账号菜单打开。未增加时光图谱和洞察与成长入口。
