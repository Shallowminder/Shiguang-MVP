# SG-01 隔离浏览器回归夹具

仅用于 SG-01 的隔离验证：**合成数据 + 本地 Mock API + 本机 Chrome**，不连接真实日记数据库，不调用付费模型，不写入产品运行数据。

## 依赖
- 前端生产构建：`cd frontend && npm ci && npm run check && npm run build`
- 本机 Chrome（可用 `CHROME_PATH` 覆盖）
- `playwright-core`（仅测试机本地安装，不加入项目依赖；用 `SG01_PLAYWRIGHT` 指向其绝对路径，默认 `/tmp/sg01-tools/node_modules/playwright-core`）
- 环境变量 `SG01_OUT` 指定日志与结果输出目录（默认 `/tmp/sg01-tools`）

## 运行
```sh
# 终端 1：合成 Mock API
node qa/sg01/mock-api.js

# 终端 2：前端生产构建
cd frontend && npm run start -- -p 3000

# 终端 3：全量浏览器回归
node qa/sg01/verify.js
```

`verify.js` 输出 `results.json`（逐场景断言）与 `browser-logs.json`（console / pageerror / requestfailed / HTTP >=400 响应，含 URL），Mock API 输出 `log.txt`（逐条请求流水）。

## 夹具说明
- `mock-api.js` 提供 `/__control` 控制端点（reset / complete），可模拟持久 pending、10s 挂起、按序号挂起 GET（`hang-after` / `hangAtGet`，含客户端中止时间）、503、慢请求、附件失败、自动完成、`/retry` 挂起（`retryMode: 'hang'`）与 `/retry` 恢复；所有计数均在内存中。
- `verify.js` 含原 17 项专项场景、第四轮新增 2 项（`/retry` 超时释放 UI、最后一次 GET 超时不超过 60s 剩余预算）与第五轮新增 1 项（超时警告在 pending 时保留、ready 后消失），断言只增不减。
- `check-results.js` 在保存 `results.json` 与 `browser-logs.json` 后校验：任一场景 `pass !== true`、测试缺失或重复即返回非零退出码；`verify-exit-codes.js` 以受控失败验证这三类退出码。
- 合成媒体 `/media/synthmedia00000000000000000000001` 返回 0.16s 静音 WAV，消除 `<audio>` 404 噪声；Next.js 重写会把 `/api/:path*` 映射到 Mock 的 `/:path*`。
- `repro.js` 用于在未修复的基线 `0d47a0f` 上复现原 1.6s 无限轮询问题。
