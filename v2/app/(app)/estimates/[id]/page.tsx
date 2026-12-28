"use client";

import { useParams, useRouter } from "next/navigation";
import { QuickEstimateDetail } from "@/components/quick-estimates";
import { GhostBtn } from "@/components/ui";

export default function EstimateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = Number(params.id);
  if (!Number.isFinite(id)) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">That estimate doesn&apos;t exist.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => router.push("/estimates")}>
            Back to estimates
          </GhostBtn>
        </div>
      </div>
    );
  }
  return <QuickEstimateDetail id={id} />;
}
