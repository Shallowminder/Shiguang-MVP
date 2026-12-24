"use client";
import { useEffect, useState } from "react";
import { api } from "../../app/api";
import { invalidateRecords } from "../records/cache";
import { Button, ConfirmDialog, EmptyState, Loading, TextField, useToast } from "../../ui";
import styles from "./Settings.module.css";

type Tag = { id: string; name: string; count: number };

/** Rename (renaming onto an existing tag merges them) and remove tags everywhere. */
export function TagManager() {
  const toast = useToast();
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<Tag | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<Tag[]>("/tags")
      .then((t) => {
        setTags(t);
        setError("");
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function rename() {
    if (!editing || busy) return;
    setBusy(true);
    try {
      await api(`/tags/${editing.id}`, { name: editing.name }, "PATCH");
      invalidateRecords();
      setEditing(null);
      await load();
      toast({ text: "标签已更新" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/tags/${removing.id}`, undefined, "DELETE");
      invalidateRecords();
      setRemoving(null);
      await load();
      toast({ text: "标签已移除" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <p className={styles.text} role="alert">
        {error} <Button size="s" variant="quiet" onClick={load}>重试</Button>
      </p>
    );
  if (!tags) return <Loading />;
  if (!tags.length) return <EmptyState icon="tag" title="还没有标签">写下此刻时在“关于……”里添加。</EmptyState>;
  return (
    <ul className={styles.tags}>
      {tags.map((t) => (
        <li key={t.id}>
          {editing?.id === t.id ? (
            <form
              className={styles.rename}
              onSubmit={(e) => {
                e.preventDefault();
                rename();
              }}
            >
              <TextField label={`重命名 ${t.name}`} hideLabel value={editing.name} maxLength={40} autoFocus onChange={(e) => setEditing({ id: t.id, name: e.target.value })} />
              <Button size="s" type="submit" variant="primary" loading={busy} disabled={!editing.name.trim()}>
                保存
              </Button>
              <Button size="s" variant="quiet" onClick={() => setEditing(null)}>
                取消
              </Button>
            </form>
          ) : (
            <>
              <span className={styles.tagName}>
                #{t.name} <span className="num hint">{t.count} 处</span>
              </span>
              <span className={styles.tagActions}>
                <Button size="s" variant="quiet" onClick={() => setEditing({ id: t.id, name: t.name })}>
                  重命名
                </Button>
                <Button size="s" variant="quiet" onClick={() => setRemoving(t)}>
                  移除
                </Button>
              </span>
            </>
          )}
        </li>
      ))}
      <ConfirmDialog
        open={!!removing}
        title={`移除标签 #${removing?.name ?? ""}？`}
        body="会从所有记录和点子上去掉这个标签，记录本身不受影响。"
        confirmLabel="移除"
        danger
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </ul>
  );
}
