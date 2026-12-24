"use client";
import Link from "next/link";
import { useState } from "react";
import { Icon, Popover, PopoverAnchor, usePopover, useToast } from "../ui";
import styles from "./Shell.module.css";

export function AccountMenu({ name, onSignOut }: { name: string; onSignOut: () => Promise<void> }) {
  const p = usePopover();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <PopoverAnchor>
      <button ref={p.anchor} type="button" className={styles.account} aria-expanded={p.open} aria-haspopup="dialog" onClick={p.toggle}>
        <Icon name="user" size={17} />
        <span className={styles.accountName}>{name}</span>
      </button>
      <Popover open={p.open} onClose={p.close} anchor={p.anchor} label="账号" align="end" width={220}>
        <p className={styles.menuWho}>
          已登录为 <b>{name}</b>
        </p>
        <div className={styles.menu}>
          <Link href="/settings" onClick={p.close}>
            设置与隐私
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSignOut();
              } catch (e) {
                toast({ text: (e as Error).message, tone: "error" });
                setBusy(false);
              }
            }}
          >
            退出登录
          </button>
        </div>
      </Popover>
    </PopoverAnchor>
  );
}
