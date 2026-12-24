import type { ButtonHTMLAttributes, Ref } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Spinner";
import styles from "./Button.module.css";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** primary: one per screen. secondary: default and all AI actions. quiet: no fill. danger: destructive. */
  variant?: "primary" | "secondary" | "quiet" | "danger";
  size?: "m" | "s";
  icon?: IconName;
  /** Selected/toggled state; rendered as aria-pressed. */
  selected?: boolean;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "secondary", size = "m", icon, selected, loading, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-pressed={selected === undefined ? undefined : selected}
      aria-busy={loading || undefined}
      className={[styles.btn, styles[variant], size === "s" && styles.small, className].filter(Boolean).join(" ")}
    >
      {loading ? <Spinner size={14} /> : icon ? <Icon name={icon} size={size === "s" ? 15 : 16} /> : null}
      {children}
    </button>
  );
}
