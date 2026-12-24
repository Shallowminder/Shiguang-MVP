import { redirect } from "next/navigation";

/** The old "我的记忆" page merged into 时光记录 (PRODUCT_DECISIONS §一.5). */
export default function Page() {
  redirect("/records");
}
