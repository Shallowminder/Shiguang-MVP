# SG-04 自动检查使用说明

## 触发与权限
`.github/workflows/ci.yml`：push、pull_request、workflow_dispatch 手动触发；顶层 `permissions: contents: read`；并发按 ref 取消旧运行；frontend 15 分钟、backend 20 分钟超时。只运行检查，不部署、不合并、不设置 Done。

## 检查项
- 前端（Node 22，npm 缓存）：`npm ci` → `npm run check` → `npm run build`（工作目录 `frontend`）。
- 后端（Python 3.12，pip 缓存；`pgvector/pgvector:pg16` 服务 + 健康探针）：`python backend/verify.py --quick` → `python qa/migrate_journal.py`；均只创建随机临时库并清理，使用合成数据与 `AI_PROVIDER=mock`、`EMBEDDING_MODEL=off`。
- 跳过项：`backend/tests/test_search.py::test_bge_pgvector`，原因 `requires local BGE-M3`（`--quick` 不加载模型权重，不调用付费模型）。

## 本地复现（隔离 PostgreSQL 16 + pgvector）
```sh
set -e
cd frontend && npm ci && npm run check && npm run build && cd ..
python -m pip install -r backend/requirements.txt
export DATABASE_URL=postgresql+psycopg://slowly:slowly@127.0.0.1:5432/slowly
export EMBEDDING_MODEL=off AI_PROVIDER=mock COOKIE_SECURE=false DEEPSEEK_API_KEY=
python backend/verify.py --quick
python qa/migrate_journal.py
```
任意命令非零即检查失败（脚本内部 `check=True`，断言失败直接抛错）。

## 失败注入与回退
临时在前端或后端测试中注入普通失败断言后重跑对应命令，应返回非零并阻止通过，随后恢复原文件。回退：`git revert <SG-04 SHA>` 或删除 `.github/workflows/ci.yml` 与 `qa/CI.md`。
