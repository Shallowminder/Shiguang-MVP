---
name: checkpoint-shiguang-round2
description: 拾光第二轮产品重构（设计、情境、点子库、探索、星图、AI 成本），2026-12-24 的检查点
metadata:
  type: project
---

## 恢复指令
读本文件和 `.shiguang-qa/BRIEF.md`（用户需求原文），然后从"下一步"第 1 条继续，不要停在分析阶段。

## 目标与完成标准
按 BRIEF.md 完成第二轮重构并过五道验收，目标 90/100，三轮迭代，最终中文汇报回答第十四节的 7 个问题。未测试的写"未验证"。

## 位置
- 任务：无看板 issue（拾光不是 Mesh 项目）
- 仓库：/Users/hugh/cc-playground/Shiguang-MVP；分支：development/shiguang-exploration；HEAD：00cb39c；检查点标签：checkpoint/round1-2026-12-24
- 未提交：docs/PRODUCT_DECISIONS.md、PROGRESS.md（本轮新写）；frontend/next-env.d.ts 是本机生成，不提交
- PR：无，禁止推送

## Owner 决定
- 2026-12-24 “仅在拾光项目和 cc-playground/.shiguang-qa 内测试，不用 box，不动已有服务、tmux 或其他项目，不发布，不用付费 API”：覆盖全局规则里默认用 box 和 tmux-job 的部分
- 2026-12-24 “保存、编辑和重试由拾光服务端处理，不发送给 DeepSeek。主动提问时，问题与检索片段可能发送给 DeepSeek。” “远程部署不能写成本机”：隐私文案逐字使用，不写“本机”
- 2026-12-24 “不要每完成一个小任务就询问我是否继续”

## 已验证
- 基线后端：`.shiguang-qa/env/pytest_parallel.sh ../Shiguang-MVP/backend` → 22 passed, 1 skipped（约 10 秒，3 组并行）
- 基线问题复现：`.shiguang-qa/tools/baseline_shots.py` → 保存反例句后弹出“时间 · Mock 规则 · 待确认 今天”；截图 10 张在 shots/baseline
- 检查点提交前扫描密钥无命中

## 未验证
- 语义检索（BGE-M3）：测试都用 EMBEDDING_MODEL=off
- Windows 启动脚本：本机无法运行，只读过；Start.ps1 每次启动都跑 alembic upgrade；Update-Start.ps1 在 package*.json 变化时重装依赖，单独跑 Start.ps1 或 Open-Shiguang.cmd 的 ZIP 用户不会，除非 node_modules/next 不存在
- 第二轮所有新功能

## 进行中的后台任务
- 基线后端 127.0.0.1:8310、前端 127.0.0.1:3310（pid 在 .shiguang-qa/logs/baseline-*.pid），前后对比截图用，做完即停
- 容器 shiguang-qa-db（127.0.0.1:55432，slowly / qa-only-local，数据在 tmpfs，停止即丢），结束时删除

## 必读文件（最少）
- .shiguang-qa/BRIEF.md：需求原文
- Shiguang-MVP/docs/PRODUCT_DECISIONS.md：信息架构与决策 P1–P10
- .shiguang-qa/tools/fixtures.py、browser.py、sheet.py：虚构内容、浏览器启动、拼图工具
- Shiguang-MVP/frontend/AGENTS.md：写前端前先读 node_modules/next/dist/docs/app

## 不要重复
- 不重读基线全部代码做诊断，结论在 PRODUCT_DECISIONS.md；改哪个文件读哪个
- 不用 8000 端口（别的服务在用）；不跑 `playwright install`（已有 chromium，用 tools/browser.py）
- 设计参考站已查过：transitions.dev 要点是命名动画属性、只动 transform/opacity、动效变量、reduced-motion；其余三站抓不到具体内容
- 慢命令拆开并行跑，单条尽量一分钟内

## 下一步
1. 在 .shiguang-qa/prototypes 做三套真实前端原型（极简深空、行星晨曦、静谧星海），布局、字体、构图都要不同；OFL 字体已装在该目录 node_modules（Noto Serif SC、Noto Sans SC、霞鹜文楷）
2. 选定方向后按顾问意见做后端迁移与接口，再逐页重构（顾问意见见 .shiguang-qa/ADVICE.md）
