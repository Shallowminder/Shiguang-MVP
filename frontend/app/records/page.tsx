import { Suspense } from "react";
import { RecordsPage } from "../../features/records/RecordsPage";

export default function Page() {
  return (
    <Suspense>
      <RecordsPage />
    </Suspense>
  );
}
