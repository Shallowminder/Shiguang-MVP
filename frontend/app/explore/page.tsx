import { Suspense } from "react";
import { ExplorePage } from "../../features/explore/ExplorePage";

export default function Page() {
  return (
    <Suspense>
      <ExplorePage />
    </Suspense>
  );
}
