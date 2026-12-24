# 拾光进度（第二轮）

最后更新：2026-12-24 15:32（迪拜时间）

- **当前阶段**：第一轮 · 重做页面
- **正在执行**：前端底座、登录、写下此刻、时光记录
- **检查点**：`checkpoint/round1-2026-12-24`（上一轮成果完整保留，未推送）

## 已完成
- 产品决策：`docs/PRODUCT_DECISIONS.md`
- 视觉定稿「行星晨曦」、Logo「一线光」、宋体正文加黑体界面：`docs/DESIGN_SYSTEM.md`
  - 定稿截图：`.shiguang-qa/shots/prototypes/final-desktop.png`、`final-mobile.png`
  - 三套方案对比：`.shiguang-qa/shots/prototypes/compare-desktop.png`、`compare-mobile.png`
  - Logo 与字体对比：`.shiguang-qa/shots/prototypes/round3/board__logos.png`、`board__type.png`
- 后端：情境、点子库、关联、探索、星图、旧数据导入、AI 统一入口；接口见 `docs/API.md`

## 通过的验收
- 后端全量测试：60 通过，1 跳过（语义检索，需要模型权重）
- 普通操作的 AI 调用次数为 0（假接口计数）

## 本轮发现并修复
- 只改日期也会清空用户确认过的记忆
- 删除的日记会被浏览器里的旧草稿重新创建

## 已知缺陷
- 阅读页的行星太淡；星图缺缩放按钮和大量节点的布局；记忆对话页没有完整设计（都在页面重做时处理）

## 尚未验证
- 新页面配合新后端的完整流程；语义检索；Windows 实机字体效果和启动脚本；无 GPU 设备

## 下一步
- 点子库、探索与星图、记忆对话 → 独立审查与修复 → 完整验收与体验地址
