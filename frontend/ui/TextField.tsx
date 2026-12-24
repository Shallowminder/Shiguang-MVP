"use client";
import { useId, type InputHTMLAttributes, type Ref } from "react";
import { Icon, type IconName } from "./Icon";
import styles from "./TextField.module.css";

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label?: string;
  /** Visually hide the label but keep it for assistive tech. */
  hideLabel?: boolean;
  icon?: IconName;
  error?: string;
  /** box: filled field. line: underline only (search, writing). */
  look?: "box" | "line";
  ref?: Ref<HTMLInputElement>;
};

export function TextField({ label, hideLabel, icon, error, look = "box", className, id, ...rest }: TextFieldProps) {
  const auto = useId();
  const fieldId = id || auto;
  return (
    <div className={[styles.wrap, className].filter(Boolean).join(" ")}>
      {label && (
        <label htmlFor={fieldId} className={hideLabel ? "sr-only" : styles.label}>
          {label}
        </label>
      )}
      <div className={[styles.field, styles[look], error && styles.error, rest.disabled && styles.disabled].filter(Boolean).join(" ")}>
        {icon && <Icon name={icon} size={16} />}
        <input id={fieldId} aria-invalid={error ? true : undefined} aria-describedby={error ? fieldId + "-err" : undefined} {...rest} />
      </div>
      {error && (
        <p id={fieldId + "-err"} className={styles.message} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
