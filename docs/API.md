# 拾光后端接口（第二轮）

给前端工程师。前端通过 `/api` 代理访问。所有接口返回 JSON。

## 通用约定

- **请求头**：除 GET/HEAD 外必须带 `X-Journal: 1`，否则返回 403。登录后建议带 `X-Journal-Owner: <me.id>`：如果当前账号已变化，返回 401。
- **登录态**：HttpOnly cookie `slowly_session`，有效 7 天。
- **错误格式**：`{"detail": "中文说明"}`。参数校验失败统一返回 422 `{"detail":"请检查输入长度、日期与格式"}`。
- **常用状态码**：
  - 401 未登录
  - 404 不存在或不属于当前账号（跨账号一律 404，不暴露存在性）
  - 409 版本冲突、重复提交内容不一致、同一请求正在生成
  - 410 已删除，不可恢复
  - 422 输入无效
  - 502 云端 AI 调用失败
- **节点**：日记记为 `r:<32位hex>`，点子记为 `i:<32位hex>`，星图里用户认可的记忆记为 `m:<fact_id>`。
- **时间**：`created_at`、`updated_at`、`occurred_at` 是带时区的 ISO 8601，服务端存为 UTC。日期是 `YYYY-MM-DD`。
- **云端 AI**：只有 `POST /ai/run` 和 `POST /chat`（以及 `task=chat`）会调用云端 AI，而且只在 `AI_PROVIDER=deepseek` 时调用。其他接口一律本地计算。

## 1. 账号

| 接口 | 请求 | 响应 |
| --- | --- | --- |
| `POST /register` | `{name, password}`。name 2–40 位，只能是字母、数字和 `_ . -`；password 8–128 位 | `{name}`；409 表示用户名已注册 |
| `POST /login` | 同上 | `{name}`；401 |
| `POST /logout` | – | `null` |
| `GET /me` | – | `{name, id}`；401 |
| `GET /mode` | – | `{provider: "mock" \| "deepseek"}`。只用来决定是否显示 AI 入口，不展示给用户 |

## 2. 情境字段（日记和点子共用）

以下字段全部可选：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `place_name` | string ≤80 \| null | 首尾空白会去掉，连续空白合并成一个 |
| `place_lat` / `place_lng` | number \| null | 必须同时给或同时不给，否则 422。只存在拾光服务端，不做地名解析 |
| `weather` | `sunny\|cloudy\|overcast\|rain\|snow\|fog\|other` \| null | 对应晴、多云、阴、雨、雪、雾、其他 |
| `temperature` | number −90…70 \| null | 摄氏度 |
| `emotions` | `[{name ≤20, intensity 1–5 \| null}]`，≤12 条 | 名称不区分大小写，重复的保留第一条。只由用户填写，系统提取的情绪不会写进这里 |
| `tags` | `string[]`，≤20 个，每个 ≤40 字 | 开头的 `#`/`＃` 会去掉。不区分大小写去重，第一次出现的写法作为显示名。返回时保持用户给出的顺序 |
| `occurred_at` | 带时区的 datetime \| null | 事件实际发生的时间。不带时区返回 422 |
| `timezone` | IANA 时区名，例如 `Asia/Shanghai` \| null | 无效时区返回 422 |

- **日记的日期**：日记还有 `record_date`，即用户当地的日期，搜索和日历都按它计算。同时给了 `occurred_at` 和 `timezone` 时，二者换算出的当地日期必须等于 `record_date`，否则返回 422 `发生时间与记录日期不一致，请检查时区`。旧记录的 `occurred_at` 和 `timezone` 为 null。
- **修改规则**：修改时，**请求里没写的字段保持原值**，写成 `null` 或 `[]` 会清空。
- **两个时间的区别**：`created_at` 是记录创建时间，`occurred_at` 是事件发生时间，界面上要区分。

## 3. 日记

### `POST /records` 新建

```json
{"content":"雨夜散步。","record_date":"2026-12-15","draft_id":"<32位hex，可选>",
 "place_name":"西湖","weather":"rain","emotions":[{"name":"平静","intensity":3}],
 "tags":["拾光"],"occurred_at":"2026-12-15T21:30:00+08:00","timezone":"Asia/Shanghai"}
```

- **响应**：记录对象，字段如下：
  `id, user_id, content, record_date, created_at, updated_at, version, processing_status, indexed_model`、全部情境字段、`tags: string[]`。
- **用同一个 `draft_id` 重放**：所有字段（正文、日期、情境、标签）都一致时，返回原记录，不会第二次处理。任何字段不同返回 409 `此草稿已提交且记录有变化…`。记录已被删除时返回 410，不会重新创建。
- **旧格式草稿**：只有正文和日期的草稿可以照常重放，缺少的情境字段按空值比较。
- **草稿存储格式**：建议在 localStorage 里存完整请求体。旧的 `{draft_id, content, record_date}` 也能读。

### 其他日记接口

- `GET /records?offset=0`：最近 30 条，元素为记录对象。
- `GET /records/{id}`：返回 `{record, facts, related}`。
  - `facts` 是这条记录的系统线索：`[{id, provider, fact_type, fact_content, source_quote, confidence, confirmation_status, user_corrected}]`。
  - 旧版规则生成、用户从未处理过的“时间”“偏好”待确认项会被隐藏，但不会删除。
  - 系统不再生成 `time` 和 `preference` 两类线索。
  - `provider`、`confidence` 是工程字段，不要展示给用户。
- `PUT /records/{id}`：请求为 `{content, record_date, version, ...可选情境字段}`。
  - `version` 不一致返回 409 `记录已变化，请重新打开后编辑`。
  - 只改情境或日期：已有的记忆和审核结果原样保留，不重新处理，`version` 会更新。
  - 改了正文：`source_quote` 仍在新正文中的线索连同审核记录一起保留，其余删除，然后后台重新运行本地规则和向量。
  - 任何修改都会清掉用到这条记录的 AI 结果。
- `DELETE /records/{id}`：返回 `{ok:true}`。
  - 引用了这条记录的点子摘录会变成 `{record_id:null, quote:"", gone:true}`，点子本身保留。
  - 相关关联和 AI 结果一并删除。
- `POST /records/{id}/retry`：重新运行本地处理。
- `PATCH /records/{id}/facts/{fid}`：请求为 `{status: confirmed|rejected|pending, content?, expected_status?, expected_content?}`，用法和第一轮相同。

### `POST /archive` 时光记录筛选

请求（全部可选，条件之间取“且”）：

```json
{"q":"读书","start":"2026-12-01","end":"2026-12-31","day":null,"calendar":false,
 "tags":["读书"],"emotions":["平静"],"weather":"rain","place":"家","offset":0}
```

- `q` 按字面匹配正文，`%` 和 `_` 不是通配符。
- `tags`：所有标签都要有，不区分大小写。
- `emotions`：所有情绪都要有，按名称精确匹配。
- `place`：地点名不区分大小写，全名匹配。
- `calendar=true`：必须同时给出 `start` 和 `end`，跨度 ≤31 天，返回 `days: {日期: 条数}`。
- **响应**：`{items: 记录[], more: bool, days: {}}`，每页 30 条。

### 其他检索

- `POST /memories`：和第一轮相同，另外过滤掉上面说的隐藏项。
- `POST /search`：请求为 `{q, mode: hybrid|keyword|semantic, start?, end?, timezone?}`。
  - 新增 `timezone`，默认 `Asia/Shanghai`，决定问题里“最近”指哪 30 天。建议传 `Intl.DateTimeFormat().resolvedOptions().timeZone`。

## 4. 标签与建议

- `GET /tags`：返回 `[{id, name, count, last_used}]`，按最近使用排序。
- `PATCH /tags/{id}`：请求为 `{name}`。
  - 可以只改大小写。
  - 改成已有标签的名字时会自动合并（同一条内容不会出现两次），返回合并后的标签。
  - 新名字为空或超过 40 字返回 422。
- `DELETE /tags/{id}`：从所有日记和点子上移除这个标签，返回 `{ok:true}`。
- 单条内容上增删标签：用该条内容的修改接口提交新的 `tags` 列表。
- `GET /suggestions?q=前缀`：用于自动补全和“最近使用”。

```json
{"tags":[{"id":"…","name":"人工智能","count":2,"last_used":"…"}],
 "places":[{"name":"图书馆","count":3,"last_used":"…","lat":30.2,"lng":120.1}],
 "emotions":[{"name":"迷茫","count":1,"last_used":"…"},{"name":"平静","count":0,"last_used":null}],
 "weather":["sunny","cloudy","overcast","rain","snow","fog","other"]}
```

- `q` 在名称中做不区分大小写的包含匹配。
- `emotions` 先列出用户用过的（按最近使用），再列出未用过的默认情绪：平静、满足、喜悦、期待、疲惫、迷茫、孤独、焦虑、遗憾、释然、兴奋、感动。
- **浏览器定位**：拿到坐标后，在 `places` 里找距离足够近的地点给用户选；没有就让用户自己命名。不要调用第三方服务。

## 5. 点子

点子对象的字段：

- `id, user_id, content, source, starred, archived_at, version, created_at, updated_at`
- 全部情境字段、`tags`
- `source` 取值：`manual`（手动记录）、`excerpt`（日记摘录）、`explore`（探索）、`distill`（蒸馏）

详情（单个点子的接口返回）另外带：

- `notes: [{id, content, created_at}]`：持续补充，只增不改
- `sources: [{record_id, record_date, quote, gone}]`：原文摘录。`gone=true` 表示来源记录已删除，摘录文字已清空

| 接口 | 请求 | 响应与错误 |
| --- | --- | --- |
| `POST /ideas` | `{content ≤4000, source?, sources?: [{record_id, quote}], starred?, client_id?: 32位hex, ...情境}` | 点子详情。见下方说明 |
| `GET /ideas/{id}` | – | 点子详情；404 |
| `POST /ideas/search` | `{q?, tags?, emotions?, weather?, place?, starred?: bool\|null, archived?: false(默认)\|true\|null, offset?}` | `{items: 点子[], more}`，每页 30 条，按更新时间倒序 |
| `PATCH /ideas/{id}` | `{version, content?, starred?, archived?, ...情境}` | 点子详情；409 表示版本不一致 |
| `POST /ideas/{id}/notes` | `{content ≤4000}` | 点子详情。追加补充不会覆盖任何内容，所以不需要 version |
| `DELETE /ideas/{id}` | – | `{ok:true}`。删除后同一 id 永不复活 |

`POST /ideas` 的规则：

- `sources[].quote` 必须是该记录原文里连续的一段，否则 422；记录不存在返回 404。
- 同一个 `client_id` 重放时，全部字段一致返回原点子，不一致返回 409，已删除返回 410。
- 搜索的 `archived` 参数：`archived=null` 表示归档和未归档都返回。
- 每次修改或补充都会更新 `version` 和 `updated_at`，并清掉用到这个点子的 AI 结果。

### 示例：从日记摘录生成点子

```json
POST /ideas
{"content":"工具认知改变了做事方式","source":"excerpt",
 "sources":[{"record_id":"8f60…","quote":"Codex 办事还是挺靠谱。"}],"client_id":"1a2b…"}
```

## 6. 关联

日记和点子之间可以任意两两关联，关系名称由用户自己写。同一对节点可以有多条不同名称的关系。

- **关联对象**：`{id, a, b, label, status, created_at, updated_at}`。
  - `status` 取值：`confirmed` 表示用户确认的关系，`ignored` 表示用户忽略的系统建议。
- `POST /links`：请求为 `{a, b, label?: ≤40, status?: "confirmed"|"ignored", client_id?}`。
  - 同一对节点、同一名称的确认关系重复提交时返回已有的那条，所以连点两次也不会重复。
  - 带 `client_id` 的请求可以安全重放；删除后再用同一 `client_id` 提交返回 410。
  - 节点相同 422，节点不存在或属于其他账号 404。
  - 忽略系统建议：`{a, b, status:"ignored"}`，忽略记录的 `label` 总是 null。
- `GET /links?node=r:…`：与这个节点有关的全部关联。
- `PATCH /links/{id}`：请求为 `{label?, status?}`。
- `DELETE /links/{id}`：取消关系，或撤销忽略。
- 节点被删除时，它的关联一并删除。

## 7. 导入浏览器本地数据

### `POST /import/local`

请求体直接用 `exploreStore.ts` 在 localStorage 里存的 `ExploreState`：`{v:1, ideas, links, observations}`。

```json
{"imported":{"ideas":2,"links":1,"observations":1},
 "skipped":{"duplicate":0,"invalid":1,"record_missing":1,"uncorrected":1,"deleted":0},
 "skipped_items":[{"type":"link","id":"<key>","reason":"record_missing"}],
 "sources_dropped":2}
```

- 可以重复执行：按“账号 + 本地 id”生成稳定的服务端 id，已导入的条目计为 `duplicate`。
- 服务端删除过的点子或取消过的关联不会恢复，计为 `deleted`。
- **点子**：
  - `text` 作为正文，`created` 作为创建时间。
  - 有 `origins` 的来源记为 `explore`，有 `sources` 的记为 `excerpt`，都没有的记为 `manual`。
  - `origins` 里的模板问句不导入。
  - 摘录只保留仍逐字存在于本人记录中的部分。`gone`、为空、记录已不存在或文字已对不上的摘录计入 `sources_dropped`。
- **关联**：两端都必须是本人现存的记录，否则计为 `record_missing`。按原状态导入，`label` 为 null。
- **观察**：
  - 只导入用户改写过的（`revisions` 非空），成为 `source=explore` 的点子：第一次改写作为正文，之后的改写按原时间作为补充。
  - 未改写的观察是模板句，计为 `uncorrected`，不导入。
- 单条格式错误计为 `invalid`，不影响其余条目。
- 服务端不会删除浏览器数据。请在用户确认后再清理 localStorage。

## 8. 探索（本地计算，不调用 AI）

**依据**的格式（下文的 `evidence` 字段都是它）：

```json
{"terms":["codex"],"tags":["工具"],"memories":["被朋友理解"],"similarity":0.71,
 "same_day":false,"quotes":{"r:…":"含有这些词的原句","i:…":null}}
```

- `terms`：两段原文里都有的词或短语。“今天”“一个”这类普通词会被过滤；条目达到 8 条以上时，超过 60% 条目里都出现的词也会被过滤。
- `tags`：两边共同的用户标签。
- `memories`：两边内容相同、且经用户确认的记忆。
- `similarity`：本地向量相似度，只在向量模型开启时出现，否则为 null。
- `same_day`：只作补充，单独不构成联系。
- `quotes`：每个节点里最能说明这些词的一句原文（逐字），没有就是 null。

**节点摘要**：`{node, kind: record|idea, id, date, excerpt, tags}`。点子的 `date` 取发生时间，没有就取创建时间，再按点子自己的时区换成当地日期（没填时区按 Asia/Shanghai）。

### `POST /explore/discover` 系统发现

- **请求**：`{node?: "r:…", limit?: 1–20, 默认 8}`。
  - 给 `node`：和全部日记、点子逐一比较。
  - 不给 `node`：在最近 300 条内容里找关联，每条内容最多出现在 3 个建议里。
- **响应**：`{items: [{a: 摘要, b: 摘要, score, evidence}], message}`。
  - 给了 `node` 时，`a` 就是这个节点。
  - 依据不足时返回 `{"items": [], "message": "暂时没有发现足够明确的联系。"}`。
- 用户已确认或已忽略的节点对不会再被建议。

### `POST /explore/materials` 自主探索取材料

- **请求**：`{nodes?: [...≤40], start?, end?, tags?: [...], question?: ≤400}`。
  - 四种条件至少给一种，否则 422。
  - `nodes` 不存在返回 404。
  - 时间段按记录日期或点子日期过滤；`tags` 要求条目全部具有。
- **响应**，对应四层展示：

```json
{"items":[{"node":"r:…","kind":"record","date":"2026-12-20","excerpt":"…","tags":[],"content":"全文"}],
 "more":false,
 "common":{"terms":[{"text":"codex","nodes":["r:…","r:…","i:…"]}],"tags":[],"memories":[]},
 "span":{"first":"2026-12-20","last":"2026-12-24"},
 "questions":[{"text":"我为什么等到熟悉才行动？","node":null},{"text":"是不是因为之前对 Codex 不够熟悉？","node":"i:…"}],
 "message":""}
```

- `items` 是第一层：原始记录。
- `common` 和 `span` 是第二层：共同主题和客观关联，只是事实，不包含生成的句子。
- `questions` 是第三层：只包含用户提交的问题（`node:null`）和原文里逐字出现的问句。
- `isolated`：与其他所选条目没有任何共同词语、标签或认可记忆的节点（在各列表截取前 12 项之前计算）。只选一条时为空列表。
- 少于两条材料，或者没有任何共同点时，`message` 为“暂时没有发现足够明确的联系。”
- 第四层由用户主动触发，见第 10 节。

## 9. 星图 `POST /explore/map`

- **请求**：`{focus?: 节点, limit?: 5–120, 默认 60}`。
  - 不给 `focus`：返回最近的 `limit` 条日记和点子。
  - 给 `focus`：做局部展开，返回这个节点、与它有关联的节点和系统建议的节点。
- **响应**：

```json
{"nodes":[{"node":"r:…","kind":"record","id":"…","date":"…","excerpt":"前 60 字","tags":[]},
          {"node":"m:…","kind":"memory","id":"…","excerpt":"用户认可的认识"}],
 "edges":[{"id":"…","a":"r:…","b":"i:…","kind":"confirmed","label":"启发"},
          {"a":"r:…","b":"r:…","kind":"suggested","evidence":{…}},
          {"a":"m:…","b":"r:…","kind":"source"}],
 "truncated":true}
```

- 边的 `kind`：
  - `confirmed`：用户确认的关系，带名称
  - `suggested`：系统建议，带依据，只在查询时计算，不保存
  - `source`：用户认可的记忆来自哪条日记
- 用户认可的记忆（已确认的线索）最多占 `limit/4` 个节点，而且总节点数不超过 `limit`。
- `truncated=true` 表示还有未显示的节点。用 `focus` 展开局部。

## 10. 云端 AI 统一入口

适用于三种任务：`explore` 深入探索、`distill` 想法蒸馏、`chat` 记忆对话。只能由用户点击触发。

### 请求体

两个接口共用同一个请求体：

```json
{"task":"distill","nodes":["r:…","i:…"],"start":null,"end":null,"tags":[],
 "question":"我为什么等到熟悉才行动？","timezone":"Asia/Shanghai","key":"<预览返回的 key，可选>"}
```

- `explore` 和 `distill` 取材料的方式与 `/explore/materials` 相同。
- `chat` 只用 `question` 和 `timezone`；`question` 为空返回 422。

### `POST /ai/preview` 告知将发送哪些资料

不会调用 AI。响应：

```json
{"task":"distill","enabled":true,"question":"…",
 "materials":[{"node":"r:…","kind":"record","date":"…","text":"将发送的原文"}],
 "chars":312,"truncated":false,"cached":false,"key":"…"}
```

- `explore` / `distill`：最多发送 12 条，每条最多 3000 字，总计最多 16000 字。超出时 `truncated=true`。
- `chat`：发送本地检索出的片段，最多 6 段，另外附上相关的已确认记忆。`materials` 逐条列出全部将发送的内容：片段为 `kind:"record"`，已确认记忆为 `kind:"memory"`（`node` 为 `m:<fact_id>`）。
- `enabled=false` 表示云端 AI 未启用，界面上不要提供发送按钮。
- `cached=true` 表示已有可复用的结果，再次运行不会收费。

### `POST /ai/run`

- 带上 `key` 时，如果资料自预览以来有变化，返回 409 `资料已变化，请重新预览后再发送`。
- **未启用（mock）**：`explore` / `distill` 返回 `{"task":"distill","enabled":false,"message":"云端 AI 未启用。可以先读相关原文，把自己的理解写进点子库。"}`，不模拟任何结果。
- **`explore` / `distill` 的响应**：

```json
{"task":"distill","enabled":true,"reused":false,"theme":"AI 给的主题",
 "quotes":[{"node":"r:…","date":"…","quote":"用户原话（逐字校验过）"}],
 "evidence":{"terms":[…],"tags":[…],"memories":[…]},
 "inferences":[{"text":"AI 推测","cites":[{"node":"…","date":"…","quote":"逐字原文"}]}],
 "questions":[{"text":"AI 提出的问题","cites":[…]}],
 "dropped":0,"message":""}
```

- **四类内容要分开标注**：
  - `quotes`：用户原话
  - `evidence`：客观依据，由服务端根据数据计算，不来自模型
  - `inferences`、`questions`、`theme`：AI 推测
  - 用户自己的理解：由用户编辑后保存为点子（`source=distill`，`sources` 用 quotes 填）
- **引用校验**：每条引用都会逐字核对，核对不上的直接丢弃并计入 `dropped`；一条引用都不剩的推测或问题整条丢弃。如果全部被丢弃，`theme` 为空，`message` 为“AI 没有给出能在原文中核对的结果。”
- **`chat`**：响应与 `POST /chat` 相同。

### 复用与收费保护

- **复用条件**：任务、模型、提示词、发送的数据和每个来源的版本都相同时复用，此时 `reused=true`，不再收费。
- **进行中去重**：同一请求正在生成时，重复请求立即返回 409 `同样的请求正在生成，请稍候`，不会再次调用。前端应禁用按钮。
- **租约**：进行中的占位保留 180 秒。进程崩溃后，超过 180 秒才允许重新发起。
- **失败**：返回 502 `云端 AI 暂时不可用，本次没有结果，请稍后重试`，不缓存失败结果。
- **生成期间来源被修改**：返回 409 `资料在生成期间有变化…`，结果不保存。
- **何时清除**：日记或点子被编辑、删除、补充，或者审核了其中的记忆时，用到它的结果会被清除。

### `POST /chat` 记忆对话

- **请求**：`{q, mode?, start?, end?, timezone?}`。
- **响应**：和第一轮相同，另外在 deepseek 模式下多一个 `reused` 字段。
- **mock 模式**：只返回逐字匹配的原文或已确认的记忆，不生成解读，也不缓存。

## 11. 其他

- `POST /feedback`：和第一轮相同。
- **浏览器测试专用入口**：`.shiguang-qa/tools/fake_ai_app.py` 启动的服务会把 DeepSeek 的网络换成假接口，生成的文字都标有「假接口」。它另外提供 `GET /__fake_ai/calls` 返回调用次数，`POST /__fake_ai/reset` 清零。正式服务没有这两个接口。
