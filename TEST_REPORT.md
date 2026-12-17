# 拾光 MVP 验收报告

2026-12-16 · 本地开发环境 · 全部测试使用合成数据

**完整回归通过 14 项，失败 0 项，跳过 0 项。** 另行运行的 DeepSeek 线上探针因未配置密钥而跳过，未计入这 14 项。

## 如何读这份报告

原文、账号、反馈、向量和迁移均使用真实 PostgreSQL。语义测试加载了 BAAI/bge-m3 权重并在 CPU 上推理。大语言模型的两条验证路径分别为本地规则和真实 OpenAI SDK 配合本地受控 HTTP 响应。当前环境缺少 DEEPSEEK_API_KEY，真实 DeepSeek 提取和生成效果尚未验收。

## 对照十项要求

| 编号 | 结论 | 实际检查 |
| --- | --- | --- |
| 1 中文保存 | 通过 | 注册、写入，退出后登录读取，逐字比较首尾空格和换行，并检查旧版本编辑冲突。 |
| 2 DeepSeek 提取 | 待线上验证 | 检查 SDK 目标地址、JSON 请求、响应解析、原文子串过滤及重试。真实服务探针在无密钥时退出。 |
| 3 关联原文 | 通过 | 受控响应同时给出真实与伪造片段，仅有原文依据的项目被存储。详情显示原文、类别、来源与审核状态。 |
| 4 生成保存向量 | 通过 | CPU 上加载 BGE-M3，从 pgvector 读回 1024 维向量，删除记录后查不到原向量。 |
| 5 关键词检索 | 通过 | 验证中文关键词、日期范围、已确认修正、相同主题与早期记录排序。 |
| 6 语义检索 | 通过 | 查询“升学方面有什么好消息？”时关键词零命中。纯向量检索在三条记录中将“收到心仪大学的录取通知书，激动得一夜没睡。”排在第一位。 |
| 7 带引用回答 | 本地链路通过，线上生成待验 | 查询最早对 AI 感兴趣的时间，返回 2026-11-16 和可打开的真实片段。伪造编号、伪造引文被拒绝。无证据或单日样本不支持长期变化时提示无法确定。 |
| 8 账号隔离 | 通过 | 第二个账号无法查看、搜索、引用、编辑、重试、删除、审核或为第一个账号的记录提交反馈。 |
| 9 纠正提取 | 通过 | 修改、确认、拒绝，重新处理后保留已审核项目。原文不受影响。编辑原文后清除旧数据，旧任务不能覆盖新版本。 |
| 10 异常恢复 | 通过 | SDK 受控 401 时保留原文，手动重新处理成功。受控 503 后自动重试成功。向量生成故障时可使用关键词。 |

## 可复现的检查

- Linux x86_64，Python 3.12.16，FastAPI 0.141.1，SQLAlchemy 2.0.59，Pydantic 2.13.4，Alembic 1.20.1，psycopg 3.3.10，OpenAI SDK 3.71.0。
- PostgreSQL 16.2 与 pgvector 0.6.2。使用 pgserver 包提供的本地二进制文件，以 TCP 回环地址启动一次性数据库。Alembic 从空库升级、模型差异检查、回退与再次升级均成功。
- PyTorch 2.8.0+cpu，Sentence Transformers 5.7.0，Transformers 4.57.6。模型文件来自 Hugging Face 的 BAAI/bge-m3，测试时使用本地路径。模型和依赖未打入代码包。
- Node.js 24.24.0，Next.js 16.5.2，React 19.3.1，TypeScript 5.9.3，Tailwind CSS 3.4.19。npm run check 与 npm run build 均成功，四个业务路由生成完成。pip check 无依赖冲突。
- Playwright 驱动 Chromium 158，1366×900 桌面视口和 390×844 移动视口。使用生产构建、本地 FastAPI 与独立 PostgreSQL 完成注册、保存、修正、搜索、引用、反馈、退出、重登录、编辑和删除。先启用 BGE-M3 跑通，关闭向量后复跑，并在标注提取来源的最终界面上再做了关闭向量的回归。未测试手机真机。
- 快速验证脚本 verify.py --quick 通过 13 项，按配置跳过 1 项纯向量用例。测试环境的 AnyIO 插件发出一条 pytest 未来版本兼容性警告。
- 完整测试结果见下表。快速与完整测试有重合，不累加。

## 尚未实测

- 没有 DeepSeek 密钥。可在配置后运行 README 中的 verify.py --live，只使用临时库与内置样本。该命令会调用付费服务。
- 当前没有 Windows、PyCharm 或 Docker 引擎。已检查 Compose 文件 YAML 结构。Windows 启动脚本、Docker Compose 实际拉取镜像和启动需在目标环境验证。
- 这些用例验证关键行为，尚未测量大规模日记的检索准确率、延迟或并发吞吐量。原文核对只能检查引文真实性，无法保证模型对语义和因果的解释正确。

## 测试用例明细

带 BGE-M3 的全量 pytest 用时 210.02 秒，包含模型冷启动和多次推理。

| 文件 | 测试 | 结果 |
| --- | --- | --- |
| test_basic.py | test_flow | PASSED |
| test_dialogue.py | test_first_mention | PASSED |
| test_dialogue.py | test_unknown | PASSED |
| test_dialogue.py | test_untrusted_citation | PASSED |
| test_dialogue.py | test_change_requires_two_days | PASSED |
| test_dialogue.py | test_sdk_grounded_answer_and_retry | PASSED |
| test_extraction.py | test_user_review | PASSED |
| test_extraction.py | test_sdk_transport | PASSED |
| test_privacy.py | test_isolation | PASSED |
| test_privacy.py | test_validation_and_auth | PASSED |
| test_privacy.py | test_edit_and_cleanup | PASSED |
| test_privacy.py | test_vector_failure | PASSED |
| test_search.py | test_keywords_dates_and_topics | PASSED |
| test_search.py | test_bge_pgvector | PASSED |
