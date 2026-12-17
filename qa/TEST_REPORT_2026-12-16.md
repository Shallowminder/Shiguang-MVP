# 拾光 MVP 回归测试报告 · 2026-12-16

**结论**　人工修正在退出、刷新、再次登录及重新处理后仍可读取。原文仍写着“开心”，记忆显示“观影体验很不好”，二者在搜索和对话中可分别核对。拒绝这条修正后，关键词和混合检索均不再返回该修正，对话也不再引用它。

| 执行范围 | 通过 | 失败 | 跳过 | 通过率 |
|---|---:|---:|---:|---:|
| 既有 pytest 独立用例 |16|0|0|100%|
| 新增 Playwright 联合流程 |1|0|0|100%|
| 其中页面及持久化检查点 |7|0|0|100%|
| 其中补充 API 检查点 |3|0|0|100%|

按独立执行单元计 17/17。联合流程两次完成，第二次补充等待登录界面后再刷新。检查点共享数据，遇错即停，未与独立用例重复计数。pytest 用时 31.58 秒。见 [后端日志](verify.log)、[最后一次浏览器日志](browser.log) 和 [新增脚本](regression.py)。

## 环境与隔离

Windows、Node 24.24.0、Playwright Python 1.58.0、Chromium 145.0.7632.6。阅读 README、FIX_NOTES、TEST_REPORT 后检查了 frontend/app 的请求、详情、检索与对话组件，backend/app 的 API、处理逻辑和 ORM，以及 verify.py、browser_flow.py 和 pytest。原浏览器脚本会在默认实例留下账号，本次另写隔离流程。

每次在 PostgreSQL 创建随机 slowly_test_ 库，迁移后使用合成账号和记录，结束时只清理当次新库。verify.py 退出码为 0，迁移升级、模型差异检查和降级均完成。浏览器加载 3000 上的 Next 页面，Playwright 将 /api/ 请求转到回环随机端口上的独立 FastAPI。浏览器未使用默认 8000 服务，未验证默认 Next 转发规则。未改业务代码、已有配置或历史报告。

浏览器使用 Mock，关闭向量。pytest 使用 Mock、受控 HTTP 响应以及离线缓存的真实 BGE-M3 和 pgvector。未调用付费 DeepSeek，线上鉴权、服务可用性和生成质量未验收。未测数据库重启、手机真机及高并发。

## 新增联合流程与复现步骤

按下表顺序操作。日期选 2026-11-16，原文为“今天和朋友看电影，我很开心。随后读书，学习算法。”。

|编号与操作|预期|实际结果（均通过）|
|---|---|---|
|E1 注册并保存原文|日期与原文一致，提取项待确认，依据均来自原文|提取开心、读书、今天、学习、算法，共 5 项，全部满足|
|E2 确认读书，拒绝算法|分别展示两种审核状态|显示已确认、已拒绝|
|E3 把开心改成“观影体验很不好”|保存修正并保留引文|展示新内容、“你已修正”和原文依据“开心”|
|E4 退出、刷新、登录，从我的记录打开|修正持久化，原文不变|详情仍有修正，文章仍为原文|
|E5 重新处理，读详情并联查数据库|三条已审核项保留 ID 和状态，反馈指向原记忆|处理完成，三项 ID 不变，依次为确认、确认、拒绝。SQL 返回原文、新内容、开心、corrected|
|E6 关键词搜索“很不好”|用修正词命中，原文与修正并列|同一结果展示原文与修正|
|E7 提问“朋友、电影”，点击修正引用|原文与修正分开引用，可回到详情|两种引用可见，修正引用含“开心”，打开后原文和修正均一致|
|A1 新建“我今天很开心。”，用其记录 ID 拒绝首条记录的记忆 ID|阻止错误关联|404，首条记忆仍为确认|
|A2 提交三个空格作为修正|拒绝空白值，保留旧值|422，原修正未丢失|
|A3 拒绝已修正项，重搜“很不好”并重问 E7|撤销已确认记忆的检索与引用资格|状态 rejected，两种搜索均为空，对话无该修正引用|

E5 用独立数据库连接按记录 ID、用户 ID 关联 records 与 extracted_facts，再用 feedback.target 对应记忆 ID 并校验用户和记录。三表联查仅得到一行。重新处理保留已审核项。若主动编辑原文，系统会清理旧关联并重新提取，见下表 test_edit_and_cleanup。

## 既有后端用例

|用例|预期|实际结果（均通过）|
|---|---|---|
|test_flow|原文逐字保存，鉴权和版本冲突有效|空白换行保留，退出后 401，旧版本 409，删除后 404|
|test_first_mention|引用最早证据并说明局限|返回 2026-11-16 和不确定性提示，反馈 200|
|test_unknown|无依据不回答|巴黎问题提示无法确定，无引用|
|test_untrusted_citation|丢弃伪造引用|错误编号和虚构引文均未产生引用或解读|
|test_change_requires_two_days|单日不足以总结变化|提示无法确定|
|test_sdk_grounded_answer_and_retry|短暂故障可重试|受控请求两次，返回原文引用和解读|
|test_dialogue_uses_user_corrected_memory|对话标识修正来源|返回同记录 fact 引用和修正标记|
|test_user_review|修改后重处理保留审核，可拒绝|修改保留，原文一致，可转 rejected|
|test_sdk_transport|鉴权失败保留原文，恢复后过滤伪造依据|模拟 401 后手动重试成功，仅留真实依据|
|test_correction_is_persisted_and_searchable|按新词、旧词和修正意图查找|新词带修正，旧词只匹配原文，修正意图可命中|
|test_isolation|隔离另一账号|跨账号读写、反馈和检索隔离断言通过|
|test_validation_and_auth|校验请求与密码存储|缺请求头 403，密码为 Argon2id 哈希|
|test_edit_and_cleanup|编辑使旧关联失效，删除级联清理|旧任务未恢复旧词，删除后记忆、向量、反馈均为空|
|test_vector_failure|向量异常可降级|状态 partial，关键词可用，语义返回 503|
|test_keywords_dates_and_topics|日期过滤、关联主题与最早排序正确|只保留截止日前记录，同主题关联和排序正确|
|test_bge_pgvector|语义召回录取通知书|1024 维，关键词零命中，语义首位正确，删除后向量消失|

## 失败分析与重跑

未出现非预期失败，无产品故障复现步骤。前端未捕获页面异常。后端 404、422、409 等为预期拒绝。数据库未发现关联错位或迁移差异。模型层 401、503 和编码异常属于主动注入，用于验证恢复路径。真实云端调用未计入通过率。

从根目录在 PowerShell 执行，需本机 PostgreSQL 可建库、项目依赖与 BGE-M3 缓存就绪，Next 前端已在 3000 运行。Playwright 安装到临时目录，已有相应 Chromium 时可跳过浏览器安装。

~~~powershell
$env:HF_HUB_OFFLINE="1"
$env:EMBEDDING_MODEL="BAAI/bge-m3"
.\.venv\Scripts\python.exe backend\verify.py
$env:PYTHONPATH="$env:TEMP\sg_pw1208"
$env:PYTHONUTF8="1"
.\.venv\Scripts\python.exe -m pip install --target $env:PYTHONPATH playwright==1.58.0
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe qa\regression.py
~~~
