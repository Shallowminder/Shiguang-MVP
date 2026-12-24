# 前端约定

Next 16 App Router + React 19，TypeScript strict，不用 UI 库。样式只用 CSS Modules 和 `styles/tokens.css` 里的全局变量。设计规范见 `DESIGN_SYSTEM.md`，接口见 `API.md`。

## 1. 目录

```
frontend/
  app/                 路由，只放很薄的 page.tsx（各页一个目录）
    layout.tsx         根布局：字体、全局样式、<Shell>
    page.tsx           /           写下此刻
    records/           /records、/records/[id]
    ideas/ explore/ explore/map/ chat/   占位页，各自独立目录
    memory/            旧地址，重定向到 /records（next.config 里也有一条）
    login/ settings/
    api.ts             唯一的接口模块：api()、ApiError、bindAccount
    icon.svg           应用图标和 favicon
  shell/               常驻外壳：会话、星空、品牌栏、账号菜单、底部导航
  ui/                  通用控件，从 ui/index.ts 统一导出
  features/
    write/             写作：草稿存储、提交、Composer
    context/           情境句和五个面板（日记、点子共用）
    records/           时光记录列表、日历、详情、编辑、摘句、相关记录、系统线索
    auth/ settings/ placeholder/
  lib/                 types.ts（接口类型）、time.ts（时区与日期）
  styles/              tokens.css（颜色、字体、间距、动效变量）、base.css（全局元素和工具类）
```

`app/` 下还留着第一轮的旧组件（Archive、Browse、Chat、Composer、Detail、Explore、Journal、Memory、Sidebar、StarMap 等，以及 globals.css），已经没有任何地方引用，可以删除。

## 2. 外壳与状态

- `shell/Shell.tsx` 放在根布局里，切页不会重新挂载：星空画布、写作草稿、提示条都保持。
- 外壳先请求 `/me`。未登录跳 `/login?next=原地址`，登录后跳回。所以页面组件拿到的一定是已登录状态，用 `useSession()` 读取 `me` 和 `mode`。
- 写作状态在 `features/write/WriteStore.tsx` 的 `WriteProvider` 里，以账号 id 为 key。换账号就整个重建，不会串号。
- 阅读页（除了 `/`、`/login`、`/explore/map`）会把星空调暗，并在上下加渐隐遮罩。判断函数是 `shell/routes.ts` 的 `isReadingPage`，新页面按需加进去。

## 3. 取数据和错误

- 所有请求都经过 `app/api.ts` 的 `api(path, data?, method?, signal?)`，走同源 `/api/*`，由 Next 转发到后端。
  - 自动带 `X-Journal: 1` 和账号绑定头。
  - 出错抛 `ApiError(message, status)`：`message` 是后端的 `detail`，可以直接展示；`status` 为 0 表示网络断开。
  - 除登录、注册以外，401 会直接回到登录页。
- 页面里的写法：

  ```tsx
  try {
    await api(`/records/${id}`, body, "PUT");
    toast({ text: "已保存" });
  } catch (e) {
    toast({ text: (e as Error).message, tone: "error", action: { label: "重试", onClick: save } });
  }
  ```

- 列表请求要能取消：`useRecordList` 每次换筛选都会中止上一次请求，并先清空旧结果，不会把旧筛选的结果显示在新筛选下。
- 写入后调用 `invalidateRecords()`，清掉列表缓存。
- 保存日记必须走 `WriteStore.submit`，不要自己 POST：
  - 第一次提交时，把请求体冻结进草稿；重试时原样重发同一个 `draft_id`。这样断网、响应丢失或连点都只会存一条。
  - 409/410 不提示重试。
- 草稿 key 是 `shiguang.draft.<账号id>.<draft_id>`，内容是 `{v:2, draft_id, content, record_date, ctx, frozen?}`。
  - 旧的 `{draft_id, content, record_date}` 也能读，按“只有日期，没有具体时间”保存。
- 时间：
  - `occurred_at` 一律带时区偏移，`timezone` 是 IANA 名称，`record_date` 必须等于 `occurred_at` 在该时区的日期。
  - 用 `lib/time.ts` 的 `zonedIso`、`dateIn`，不要用 `toISOString().slice(0,10)`。
- 普通界面不出现工程词：Mock、置信度、向量、模型名、处理状态、“本机”。

## 4. 导航和地址里的状态

- 能分享、能刷新的状态都放进地址，用 `router.replace(url, { scroll: false })` 更新，不新增历史记录。
- 时光记录的参数在 `features/records/query.ts`：
  - `q`、`tag`（可重复）、`emo`（可重复）、`weather`、`place`、`start`、`end`。
  - `day`：日历点选的某一天，按 start=end=day 发给后端。
  - `view=calendar`、`month=YYYY-MM`。
  - 增减参数只改 `Filters`、`readFilters`、`writeFilters`、`archiveBody` 这四处。
- 用了 `useSearchParams` 的页面，在 `app/.../page.tsx` 里包一层 `<Suspense>`。
- 详情页的“← 时光记录”回到带筛选的原列表（`listHref()`），并恢复滚动位置。
- 跨页面传对象只传 id，例如 `/explore?ids=r%3A<记录id>`，目标页自己请求。

## 5. 通用控件用法

每个控件都有默认、悬停、按下、选中、禁用和键盘焦点状态，可以只用键盘操作。焦点环统一用 `:focus-visible`。

```tsx
import { Button, TextField, TagInput, Select, DatePicker, TimeField, Checkbox, Segmented,
  Popover, PopoverAnchor, usePopover, ConfirmDialog, useToast, EmptyState, Loading, Icon, FilterBar } from "../../ui";

<Button variant="primary" loading={saving} onClick={save}>收 下</Button>   // primary | secondary | quiet | danger
<Button variant="danger" icon="trash" onClick={() => setAsk(true)}>删除</Button>
<TextField label="名字" name="name" error={err} />                          // look="line" 是下划线样式
<TagInput label="标签" value={tags} onChange={setTags} recent={recent} suggest={(q) => match(q)} />
<Select label="草稿" value={id} options={[{ value: "a", label: "今天的草稿" }]} onChange={setId} />
<DatePicker value={day} onChange={setDay} max={today} today={today} />
<TimeField label="发生时间" value="19:40" onChange={setTime} />
<Checkbox checked={on} onChange={setOn}>记下具体时间</Checkbox>
<Segmented label="视图" value={view} options={[{ value: "list", label: "列表" }, { value: "calendar", label: "日历" }]} onChange={setView} />

const pop = usePopover();
<PopoverAnchor>
  <button ref={pop.anchor} onClick={pop.toggle} aria-expanded={pop.open}>筛选</button>
  <Popover open={pop.open} onClose={pop.close} anchor={pop.anchor} label="筛选">…</Popover>
</PopoverAnchor>                                                            // 720px 以下变成底部弹层

<ConfirmDialog open={ask} title="删除这条记录？" body="删除后无法恢复。" confirmLabel="删除" danger
  busy={busy} onConfirm={remove} onCancel={() => setAsk(false)} />          // 默认焦点在“取消”

const toast = useToast();
toast({ text: "已移除", action: { label: "撤销", onClick: undo } });       // tone: ok | error | info
<EmptyState title="还没有记录" action={<Button>写下第一段</Button>} />
```

情境句（日记和点子共用）：

```tsx
<ContextSentence value={ctx} onChange={setCtx} mode="compose" date={recordDate} onWhen={setWhen} />
// mode: compose（写作，含“现在”）| edit（详情页编辑）| idea（点子，无时间）
// 只读展示用 <ContextLine value={ctx} />
```

## 6. 样式和动效

- 只用 `tokens.css` 里的变量，不写死颜色和时长。断点只有一个：720px。
- 动画只动 `transform` 和 `opacity`。`prefers-reduced-motion` 下由 `base.css` 统一关掉动画。
- 正文和背景（包括星球光晕最亮处）的对比度要 ≥ 4.5:1，用 `.shiguang-qa/tools/shots_base.py` 检查。
- 字体自托管：`@fontsource-variable/noto-serif-sc`、`noto-sans-sc`，在 `app/layout.tsx` 引入。

## 7. 后端地址

- `next.config.mjs` 读取 `SHIGUANG_API_URL`，默认 `http://127.0.0.1:8000`。
- `next build` 时就写死进 `.next/routes-manifest.json`，`next start` 时再改环境变量不生效。要换后端必须重新构建。`next dev` 在启动时读取。

  ```
  SHIGUANG_API_URL=http://127.0.0.1:8320 npm run build && npm start -- -p 3320
  ```

## 8. 测试

- `.shiguang-qa/tools/flow_base.py`：端到端流程，覆盖以下 51 项检查：
  - 注册、一句话保存、带全部情境保存、刷新和重新登录后仍在、编辑、筛选、删除。
  - 断网重试、响应丢失重试、连点三次只存一条、旧草稿恢复。
  - 系统线索的认可、修正、不对和撤销；继续加载与返回列表时恢复滚动；在洛杉矶时区下保存。
  - 控制台无报错，AI 调用次数为 0。
- `.shiguang-qa/tools/shots_base.py <轮次> <宽> <高>`：截图并检查对比度。
