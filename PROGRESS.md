# 拾光进度

## 12 月 24 日 · 监督复验结果（未发布）
- eed0161 基线，独立开发分支。已修正 Journal.tsx 的 DeepSeek 隐私提示。
- 在独立 PostgreSQL + pgvector 数据库中运行 verify.py --quick，22 项通过、1 项跳过。未加载 BGE-M3，未调用付费模型。
- 生产构建、类型检查通过。Chrome 虚构账号完成注册、写作、修正、搜索、对话、反馈、手机端、重新登录、编辑和删除。
- 自我探索实测通过：相似文字提示、保存点子、刷新恢复、换账号隔离、五篇测试记录的星图与认可关联，390px 未检出页面横向溢出。
- 限制：点子保存在当前浏览器，关联使用词语匹配。尚未验收真实云端质量、跨设备同步与长期运行。界面审美待用户确认。
- 证据位于工作区 .shiguang-qa/ 的 api.log、release.log、releaseflow.log、final.log、top.py、home.png、map.png、mobile.png。

## 以下为开发阶段记录，以以上复验结果为准


## 已写入

- **本地处理**：保存、编辑、重试固定使用本地规则提取和本地向量，与 AI_PROVIDER 无关，来源记为 `mock`（界面显示“Mock 规则”）。手动对话仍按 AI_PROVIDER 调用。
- **离线回归**：`backend/tests/test_extraction.py` 在 deepseek 配置下用假密钥和本地假网络，检查保存、编辑、重试的请求数为 0，手动对话为 1。另有提取失败后保留原文并可重试的用例。原先“保存时调用 DeepSeek”的用例已被替换。
- **视觉**：`frontend/app/globals.css` 改用 `dawn.png`，加入自制 SVG 星弧标志、细黑体、无框书写和细线列表，并调整登录与手机端样式。
- **说明**：README 的数据去向、live_check 的提示文字已同步。

## 发布前必须处理

- `frontend/app/Journal.tsx` 在 deepseek 模式下仍提示“保存或重试时，原文和日期将发送至 DeepSeek”，与现状不符。本轮不改 tsx，需由负责 tsx 的进程修改。建议文案：“保存、编辑和重试仅在本机处理。提问时会将问题和检索到的片段发送至 DeepSeek。”

## 未验收

- [ ] 后端测试：`backend/verify.py --quick`，以及含 BGE-M3 的完整回归
- [ ] 前端 `npm run check` 与 `npm run build`
- [ ] 书写、记录、记忆、对话四页及登录的桌面与 390px 手机截图
- [ ] 侧边栏折叠、手机抽屉、键盘焦点、长文与长列表的可读性
- [ ] 真实 DeepSeek 对话（会产生费用，本轮未调用）

## 行为变化

- 旧记录重试时，尚未审核的 DeepSeek 提取会被本地规则结果替换，用户处理过的条目保留原来源。
- 本地规则只识别少量关键词，提取范围比 DeepSeek 窄。
- `frontend/public/shore.png` 已无样式引用，文件暂时保留。
