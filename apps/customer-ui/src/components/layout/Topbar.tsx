import { useBrandStatus } from "../../lib/brandStatus";
import { Badge } from "../ui/Badge";

function formatLastGenerated(value: string | null) {
  if (!value) return "마지막 생성: 생성 기록 없음";
  return `마지막 생성: ${new Date(value).toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

export function Topbar() {
  const { status, loading, error } = useBrandStatus();
  const remainingCount = status?.onboarding.remainingCount ?? 0;
  const statusLabel = error && !status
    ? "API 확인 필요"
    : loading && !status
      ? "불러오는 중"
      : remainingCount > 0
        ? `${remainingCount}개 항목 필요`
        : "준비 완료";
  const statusVariant = error && !status ? "bad" : remainingCount > 0 ? "warn" : "ok";

  return (
    <header className="topbar">
      <div>
        <strong>{status?.brandName ?? "Brand Pilot"}</strong>
        <span>{error && !status ? "마지막 생성: API 연결 필요" : formatLastGenerated(status?.lastGeneratedAt ?? null)}</span>
      </div>
      <Badge variant={statusVariant}>{statusLabel}</Badge>
    </header>
  );
}
