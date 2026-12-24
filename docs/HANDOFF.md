---
name: checkpoint-shiguang-round2
description: 拾光第二轮产品重构，2026-12-24 晚的检查点（写作与记录页已完成，三块并行收尾中）
metadata:
  type: project
---

## 恢复指令
读本文件和 `.shiguang-qa/BRIEF.md`，检查三个工作副本的 git log 与 status，从"下一步"继续。

## 目标与完成标准
按 BRIEF.md 完成第二轮重构，过五道验收、三轮迭代，最终用中文回答第十四节的 7 个问题。没测的写"未验证"。

## 位置
- 任务：无看板 issue（不是 Mesh 项目）；仓库 /Users/hugh/cc-playground/Shiguang-MVP；分支 development/shiguang-exploration；HEAD b4afe30；上一轮标签 checkpoint/round1-2026-12-24
- 工作副本在 .shiguang-qa/work/：ideas（slice/ideas）、explore（slice/explore）、fixes（slice/codex-fixes）
- PR：无，禁止推送

## Owner 决定
- 2026-12-24 “仅在拾光项目和 cc-playground/.shiguang-qa 内测试，不用 box，不动已有服务、tmux 或其他项目，不发布，不用付费 API”
- 2026-12-24 “直接推进，遇到删除文件、花钱、对外发送或改账号这类重要操作时才停下来问我”
- 2026-12-24 隐私文案逐字：“保存、编辑和重试由拾光服务端处理，不发送给 DeepSeek。主动提问时，问题与检索片段可能发送给 DeepSeek。”
- 2026-12-24 “这版还可以”（写作与记录页）；“发给 Codex 审查吧”：只授权了 b4afe30 这一次发送，后续版本再发要重新问

## 已验证
- 后端全量：`.shiguang-qa/env/pytest_parallel.sh Shiguang-MVP/backend` → 61 通过，1 跳过
- 前端类型检查与生产构建通过；flow_base.py 51/51 是子代理自测，我没重跑
- Codex 报告 .shiguang-qa/codex-review/report-round1.md：C1–C8 我都对照代码核实属实，C4 用 tools/probe_dst.ts 复现

## 未验证
- 语义检索（缺 BGE-M3 权重）；Windows 实机；无 GPU；真实定位；三个副本里的新代码

## 进行中的后台任务
- 子代理：点子库与星图（含 C5、C6）；探索、蒸馏、对话；Codex 修复（C1–C4、C7、C8、D1–D7）。会话断了就停，用 SendMessage 从断点继续
- 基线 8310/3310、预览 3350（只绑 127.0.0.1，pid 在 .shiguang-qa/logs）；容器 shiguang-qa-db（数据在内存，停止即丢）

## 必读文件（最少）
- .shiguang-qa/BRIEF.md、codex-review/report-round1.md
- Shiguang-MVP/docs/：FRONTEND.md、API.md、DESIGN_SYSTEM.md

## 不要重复
- 不重做视觉选型；不重报 /archive 的 day 参数（已证实正常）
- 不删除旧前端文件，等用户看过清单再说
- 用户在另一台 Mac 上，打不开这里的 127.0.0.1；给地址时要附隧道命令（见 cc-playground/CLAUDE.md）

## 下一步
1. 三个副本完成后逐个审读并合并：先 fixes，再 ideas，再 explore；合并后跑后端全量、三套 flow、构建
2. 独立对抗审查（不给结论），修复，第三轮端到端与六种视口复验
3. 写 docs/ACCEPTANCE.md、QA_REPORT.md、LESSONS.md；做一条命令的体验版（独立持久卷）
