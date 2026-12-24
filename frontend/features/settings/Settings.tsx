"use client";
import { useState } from "react";
import { useSession } from "../../shell/session";
import { Button } from "../../ui";
import { TagManager } from "./TagManager";
import styles from "./Settings.module.css";

export const PRIVACY_TEXT = "保存、编辑和重试由拾光服务端处理，不发送给 DeepSeek。主动提问时，问题与检索片段可能发送给 DeepSeek。";

export function Settings() {
  const { me, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <section className="leaf">
      <div className={`spread ${styles.head}`}>
        <h1 className={styles.title}>设置</h1>
        <p className={styles.lede}>账号、隐私和标签。</p>
      </div>
      <div className={`spread ${styles.section}`}>
        <h2 className={styles.mark}>账号</h2>
        <div className={styles.row}>
          <p className={styles.text}>
            当前登录：<b>{me.name}</b>
          </p>
          <Button
            variant="secondary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await signOut().catch(() => setBusy(false));
            }}
          >
            退出登录
          </Button>
        </div>
      </div>
      <div className={`spread ${styles.section}`}>
        <h2 className={styles.mark}>隐私</h2>
        <p className={styles.text} data-privacy>
          {PRIVACY_TEXT}
        </p>
      </div>
      <div className={`spread ${styles.section}`}>
        <h2 className={styles.mark}>标签</h2>
        <TagManager />
      </div>
    </section>
  );
}
