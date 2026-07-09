import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { EmptyState } from "../components/ui/EmptyState";
import { api, DEMO_BRAND_ID } from "../lib/apiClient";
import type { BadgeVariant, ChannelType, ContentOutput, PublishResult, PublishResultChannel, PublishSlot, ReviewStatus } from "../types";

const channelLabels: Record<ChannelType, string> = {
  instagram: "Instagram",
  threads: "Threads",
  webflow: "Webflow"
};

const resultStatusMeta: Record<PublishResultChannel["status"], { label: string; variant: BadgeVariant; clickable: boolean }> = {
  queued: { label: "게시 대기", variant: "neutral", clickable: false },
  scheduled: { label: "예약", variant: "info", clickable: false },
  publishing: { label: "게시 중", variant: "info", clickable: false },
  published: { label: "성공", variant: "ok", clickable: true },
  failed: { label: "실패", variant: "bad", clickable: true },
  deferred: { label: "이월", variant: "warn", clickable: false },
  cancelled: { label: "취소", variant: "neutral", clickable: false }
};

const reviewStatusMeta: Record<ReviewStatus, { label: string; variant: BadgeVariant }> = {
  pending_review: { label: "검토 필요", variant: "warn" },
  approved: { label: "승인됨", variant: "ok" },
  auto_approved: { label: "자동 승인", variant: "ok" },
  auto_approval_blocked: { label: "자동 승인 차단", variant: "bad" },
  regenerating: { label: "재생성 중", variant: "info" },
  rejected: { label: "거절됨", variant: "neutral" }
};

const sourceTypeLabels: Record<PublishResult["sourceType"], string> = {
  topic_table: "주제표",
  source_url: "크롤링",
  mixed: "주제표+크롤링",
  unknown: "미확인"
};

const filters = [
  { id: "all", label: "전체" },
  { id: "needs_review", label: "검토 필요" },
  { id: "queued", label: "대기" },
  { id: "publish_queued", label: "게시 대기" },
  { id: "scheduled", label: "예약" },
  { id: "publishing", label: "게시 중" },
  { id: "completed", label: "완료" },
  { id: "failed", label: "실패" },
  { id: "rejected", label: "거절됨" }
] as const;

type ManagementFilterId = (typeof filters)[number]["id"];
type ManagementStatus = Exclude<ManagementFilterId, "all">;

interface ReviewManagementRow {
  kind: "review";
  id: string;
  contentId: string;
  title: string;
  generatedAt: string;
  status: "needs_review" | "rejected";
  outputs: ContentOutput[];
  sourceSummary: string;
  blockReasons: string[];
}

interface PublishManagementRow {
  kind: "publish";
  id: string;
  contentId: string;
  title: string;
  generatedAt: string;
  status: "publish_queued" | "scheduled" | "publishing" | "completed" | "failed";
  result: PublishResult;
}

interface WaitingManagementRow {
  kind: "waiting";
  id: string;
  contentId: string;
  title: string;
  generatedAt: string;
  status: "queued";
  slot: PublishSlot;
}

type ManagementRow = ReviewManagementRow | PublishManagementRow | WaitingManagementRow;

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function normalizeOutput(output: ContentOutput): ContentOutput {
  return {
    ...output,
    topicId: output.topicId ?? "DB",
    sourceSummary: output.sourceSummary ?? "DB에 저장된 생성 근거",
    previewTitle: output.previewTitle ?? output.title,
    previewBody: output.previewBody ?? ""
  };
}

function uniqueText(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function channelForResult(result: PublishResult, channel: ChannelType) {
  return result.channels.find((item) => item.channel === channel);
}

function statusForPublishResult(result: PublishResult): PublishManagementRow["status"] {
  const statuses = result.channels.map((item) => item.status);

  if (statuses.some((status) => status === "failed" || status === "cancelled")) return "failed";
  if (statuses.some((status) => status === "publishing")) return "publishing";
  if (statuses.some((status) => status === "scheduled")) return "scheduled";
  if (statuses.length > 0 && statuses.every((status) => status === "published")) return "completed";
  return "publish_queued";
}

function statusLabel(row: ManagementRow) {
  const labels: Record<ManagementStatus, string> = {
    needs_review: "검토 필요",
    queued: "대기",
    publish_queued: "게시 대기",
    scheduled: "예약",
    publishing: "게시 중",
    completed: "완료",
    failed: "실패",
    rejected: "거절됨"
  };
  return labels[row.status];
}

function statusVariant(row: ManagementRow): BadgeVariant {
  const variants: Record<ManagementStatus, BadgeVariant> = {
    needs_review: "warn",
    queued: "neutral",
    publish_queued: "neutral",
    scheduled: "info",
    publishing: "info",
    completed: "ok",
    failed: "bad",
    rejected: "neutral"
  };
  return variants[row.status];
}

function buildReviewRows(outputs: ContentOutput[]): ReviewManagementRow[] {
  const visibleStatuses = new Set<ReviewStatus>(["pending_review", "auto_approval_blocked", "regenerating", "rejected"]);
  const groups = new Map<string, ContentOutput[]>();

  for (const output of outputs) {
    if (!visibleStatuses.has(output.status)) continue;
    const key = output.contentId;
    groups.set(key, [...(groups.get(key) ?? []), output]);
  }

  return Array.from(groups.entries()).map(([contentId, groupedOutputs]) => {
    const firstOutput = groupedOutputs[0];
    const allRejected = groupedOutputs.every((output) => output.status === "rejected");
    return {
      kind: "review",
      id: `review-${contentId}`,
      contentId,
      title: firstOutput.title,
      generatedAt: firstOutput.generatedAt,
      status: allRejected ? "rejected" : "needs_review",
      outputs: groupedOutputs,
      sourceSummary: uniqueText(groupedOutputs.map((output) => output.sourceSummary)).join(" | "),
      blockReasons: uniqueText(groupedOutputs.flatMap((output) => output.blockReasons ?? []))
    };
  });
}

function buildPublishRows(results: PublishResult[]): PublishManagementRow[] {
  return results.map((result) => ({
    kind: "publish",
    id: `publish-${result.contentId}`,
    contentId: result.contentId,
    title: result.title,
    generatedAt: result.generatedAt,
    status: statusForPublishResult(result),
    result
  }));
}

function buildWaitingRows(queueRows: PublishSlot[]): WaitingManagementRow[] {
  return queueRows
    .filter((row) => row.approvalType === "empty")
    .map((row) => ({
      kind: "waiting",
      id: `waiting-${row.id}`,
      contentId: row.id,
      title: row.title,
      generatedAt: row.queuedAt,
      status: "queued",
      slot: row
    }));
}

function ResultStatusButton({
  channel,
  resultChannel,
  onSelect
}: {
  channel: ChannelType;
  resultChannel?: PublishResultChannel;
  onSelect: (channel: PublishResultChannel) => void;
}) {
  if (!resultChannel) {
    return <Badge variant="neutral">{channelLabels[channel]} 없음</Badge>;
  }

  const meta = resultStatusMeta[resultChannel.status];
  return (
    <button
      type="button"
      className={`button ${meta.clickable ? "" : "is-disabled"}`}
      disabled={!meta.clickable}
      onClick={() => onSelect(resultChannel)}
    >
      {channelLabels[channel]} {meta.label}
    </button>
  );
}

function WaitingChannelButtons() {
  return (
    <div className="actions">
      {(["instagram", "threads", "webflow"] as ChannelType[]).map((channel) => (
        <button key={channel} type="button" className="button is-disabled" disabled>
          {channelLabels[channel]} 생성 전
        </button>
      ))}
    </div>
  );
}

function ReviewChannelBadges({ outputs }: { outputs: ContentOutput[] }) {
  return (
    <div className="actions">
      {outputs.map((output) => {
        const meta = reviewStatusMeta[output.status];
        return (
          <Badge key={output.id} variant={meta.variant}>
            {channelLabels[output.channel]} {meta.label}
          </Badge>
        );
      })}
    </div>
  );
}

function PublishChannelButtons({
  result,
  onSelect
}: {
  result: PublishResult;
  onSelect: (result: PublishResult, channel: PublishResultChannel) => void;
}) {
  return (
    <div className="actions">
      {(["instagram", "threads", "webflow"] as ChannelType[]).map((channel) => {
        const resultChannel = channelForResult(result, channel);
        return (
          <ResultStatusButton
            key={`${result.contentId}-${channel}`}
            channel={channel}
            resultChannel={resultChannel}
            onSelect={(selectedChannel) => onSelect(result, selectedChannel)}
          />
        );
      })}
    </div>
  );
}

function ManagementTable({
  rows,
  activeFilter,
  onFilterChange,
  onSelectResult,
  onReviewGroup
}: {
  rows: ManagementRow[];
  activeFilter: ManagementFilterId;
  onFilterChange: (filter: ManagementFilterId) => void;
  onSelectResult: (result: PublishResult, channel: PublishResultChannel) => void;
  onReviewGroup: (outputs: ContentOutput[], action: "approve" | "reject" | "regenerate", message: string) => void;
}) {
  const filteredRows = activeFilter === "all" ? rows : rows.filter((row) => row.status === activeFilter);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>게시 목록</h2>
        <div className="actions">
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={activeFilter === filter.id ? "button primary" : "button"}
              onClick={() => onFilterChange(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-body">
        {filteredRows.length === 0 ? (
          <EmptyState
            title="게시 관리 목록이 비어 있습니다"
            description="생성, 승인, 예약, 게시 결과가 생기면 이 테이블에 표시됩니다."
          />
        ) : (
          <table className="table" aria-label="게시 관리 통합 목록">
            <thead>
              <tr>
                <th>상태</th>
                <th>콘텐츠</th>
                <th>채널 상태</th>
                <th>소스 구분</th>
                <th>원천 정보</th>
                <th>생성 근거</th>
                <th>작업</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.id}>
                  <td><Badge variant={statusVariant(row)}>{statusLabel(row)}</Badge></td>
                  <td>
                    <strong>{row.title}</strong>
                    <div className="row-meta">{formatDateTime(row.generatedAt)}</div>
                  </td>
                  <td>
                    {row.kind === "publish" ? (
                      <PublishChannelButtons result={row.result} onSelect={onSelectResult} />
                    ) : row.kind === "waiting" ? (
                      <WaitingChannelButtons />
                    ) : (
                      <ReviewChannelBadges outputs={row.outputs} />
                    )}
                  </td>
                  <td>
                    {row.kind === "publish" ? (
                      <Badge variant={row.result.sourceType === "unknown" ? "neutral" : "info"}>
                        {sourceTypeLabels[row.result.sourceType]}
                      </Badge>
                    ) : row.kind === "waiting" ? (
                      <Badge variant={row.slot.sourceType === "unknown" ? "neutral" : "info"}>
                        {sourceTypeLabels[row.slot.sourceType]}
                      </Badge>
                    ) : (
                      <Badge variant="warn">생성 검토</Badge>
                    )}
                  </td>
                  <td>
                    {row.kind === "publish" ? (
                      <>
                        <div className="row-title">{row.result.sourceLabel}</div>
                        {row.result.sourceUrls.map((sourceUrl) => (
                          <div className="row-meta" key={`${row.id}-${sourceUrl}`}>{sourceUrl}</div>
                        ))}
                      </>
                    ) : row.kind === "waiting" ? (
                      <>
                        <div className="row-title">{row.slot.sourceLabel}</div>
                        {row.slot.sourceUrls.map((sourceUrl) => (
                          <div className="row-meta" key={`${row.id}-${sourceUrl}`}>{sourceUrl}</div>
                        ))}
                      </>
                    ) : (
                      <span className="row-meta">검토 대기 콘텐츠</span>
                    )}
                  </td>
                  <td>
                    {row.kind === "publish" ? (
                      <>
                        {uniqueText([row.result.sourceDetail, ...row.result.channels.map((channel) => channel.sourceSummary)]).map((evidence) => (
                          <div className="row-meta" key={`${row.id}-${evidence}`}>{evidence}</div>
                        ))}
                      </>
                    ) : row.kind === "waiting" ? (
                      <div className="row-meta">{row.slot.sourceDetail ?? "LLM 생성 전"}</div>
                    ) : (
                      <>
                        {row.sourceSummary ? <div className="row-meta">{row.sourceSummary}</div> : null}
                        {row.blockReasons.map((reason) => (
                          <div className="row-meta" key={`${row.id}-${reason}`}>{reason}</div>
                        ))}
                      </>
                    )}
                  </td>
                  <td>
                    {row.kind === "review" && row.status === "needs_review" ? (
                      <div className="actions">
                        <button
                          className="button primary"
                          type="button"
                          onClick={() => onReviewGroup(row.outputs, "approve", "게시 관리 목록에 등록했습니다.")}
                        >
                          {row.outputs.some((output) => output.status === "auto_approval_blocked") ? "수동 승인" : "승인"}
                        </button>
                        <button
                          className="button"
                          type="button"
                          onClick={() => onReviewGroup(row.outputs, "regenerate", "재생성 요청을 접수했습니다.")}
                        >
                          재생성
                        </button>
                        <button
                          className="button danger"
                          type="button"
                          onClick={() => onReviewGroup(row.outputs, "reject", "콘텐츠를 거절했습니다.")}
                        >
                          거절
                        </button>
                      </div>
                    ) : (
                      <span className="row-meta">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function PublishResultDialog({
  result,
  channel,
  onClose
}: {
  result: PublishResult;
  channel: PublishResultChannel;
  onClose: () => void;
}) {
  const meta = resultStatusMeta[channel.status];
  return (
    <div className="modal-backdrop">
      <section className="modal-panel" role="dialog" aria-modal="true" aria-label="업로드 콘텐츠 상세">
        <div className="panel-head">
          <div>
            <h2>업로드 콘텐츠 상세</h2>
            <div className="row-meta">{result.title} · {channelLabels[channel.channel]}</div>
          </div>
          <div className="actions">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            <button className="button" type="button" onClick={onClose}>닫기</button>
          </div>
        </div>
        <div className="panel-body grid">
          <div className="grid two">
            <section className="preview">
              <strong>{channel.previewTitle ?? channel.title}</strong>
              {channel.previewBody ? <p>{channel.previewBody}</p> : <p className="muted">저장된 미리보기 본문이 없습니다.</p>}
              {channel.artifactPublicUrl ? (
                <div className="row-meta">{channel.artifactPublicUrl}</div>
              ) : null}
            </section>
            <section className="preview">
              <strong>업로드 정보</strong>
              <div className="row-meta">게시 시각: {channel.publishedAt ?? "-"}</div>
              <div className="row-meta">실패 시각: {channel.failedAt ?? "-"}</div>
              <div className="row-meta">외부 게시 ID: <span>{channel.externalPostId ?? "-"}</span></div>
              <div className="row-meta">오류: <span>{channel.lastError ?? "-"}</span></div>
              <div className="row-meta">생성 근거: {channel.sourceSummary ?? result.sourceDetail ?? "-"}</div>
            </section>
          </div>
          <section className="preview">
            <strong>저장된 채널 출력</strong>
            <pre className="json-preview">{JSON.stringify(channel.outputJson, null, 2)}</pre>
          </section>
        </div>
      </section>
    </div>
  );
}

export function PublishQueuePage() {
  const [queueRows, setQueueRows] = useState<PublishSlot[]>([]);
  const [contentOutputs, setContentOutputs] = useState<ContentOutput[]>([]);
  const [publishResults, setPublishResults] = useState<PublishResult[]>([]);
  const [activeFilter, setActiveFilter] = useState<ManagementFilterId>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedResult, setSelectedResult] = useState<{ result: PublishResult; channel: PublishResultChannel } | null>(null);

  const publishedRows = useMemo(() => queueRows.filter((row) => row.status === "published"), [queueRows]);
  const managementRows = useMemo(() => {
    return [...buildWaitingRows(queueRows), ...buildReviewRows(contentOutputs), ...buildPublishRows(publishResults)]
      .sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  }, [queueRows, contentOutputs, publishResults]);

  async function refreshQueue() {
    const apiRows = await api.listPublishQueue(DEMO_BRAND_ID);
    setQueueRows(apiRows);
  }

  async function refreshContentOutputs() {
    const apiOutputs = await api.listContentOutputs(DEMO_BRAND_ID);
    setContentOutputs(apiOutputs.map(normalizeOutput));
  }

  async function refreshPublishResults() {
    const apiResults = await api.listPublishResults(DEMO_BRAND_ID);
    setPublishResults(apiResults);
  }

  useEffect(() => {
    let ignore = false;
    api.listPublishQueue(DEMO_BRAND_ID)
      .then((apiRows) => {
        if (!ignore) {
          setQueueRows(apiRows);
          setNotice(null);
        }
      })
      .catch(() => {
        if (!ignore) {
          setQueueRows([]);
          setNotice("API 서버가 응답하지 않아 게시 관리 목록을 불러오지 못했습니다.");
        }
      });
    api.listContentOutputs(DEMO_BRAND_ID)
      .then((apiOutputs) => {
        if (!ignore) setContentOutputs(apiOutputs.map(normalizeOutput));
      })
      .catch(() => {
        if (!ignore) setContentOutputs([]);
      });
    api.listPublishResults(DEMO_BRAND_ID)
      .then((apiResults) => {
        if (!ignore) setPublishResults(apiResults);
      })
      .catch(() => {
        if (!ignore) setPublishResults([]);
      });

    return () => {
      ignore = true;
    };
  }, []);

  async function scheduleQueue() {
    try {
      const result = await api.schedulePublishQueue(DEMO_BRAND_ID);
      await Promise.all([refreshQueue(), refreshPublishResults()]);
      setNotice(`큐 배정 완료: 처리 ${result.processed}개, 배정 ${result.updated}개`);
    } catch {
      setNotice("큐 배정에 실패했습니다. API 서버와 게시 관리 상태를 확인하세요.");
    }
  }

  async function publishNext() {
    const target = queueRows.find((row) => row.status === "scheduled");
    if (!target) {
      setNotice("게시할 예약 콘텐츠가 없습니다.");
      return;
    }

    try {
      const result = await api.publishQueueItem(target.id);
      await Promise.all([refreshQueue(), refreshPublishResults()]);
      setNotice(`게시 완료: ${result.publishedUrl ?? result.status}`);
    } catch {
      setNotice("게시 실행에 실패했습니다. 큐 항목 상태를 확인하세요.");
    }
  }

  async function downloadPublishedResults() {
    if (publishedRows.length === 0) {
      setNotice("다운로드할 발송 완료 결과물이 없습니다.");
      return;
    }

    try {
      const result = await api.downloadPublishedResults(DEMO_BRAND_ID);
      const objectUrl = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = result.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      setNotice(`발송 완료 결과물 ${publishedRows.length}건 다운로드를 시작했습니다.`);
    } catch {
      setNotice("완료 결과물 다운로드에 실패했습니다. API 서버와 게시 상태를 확인하세요.");
    }
  }

  async function generateNextContent() {
    try {
      const result = await api.generateContent(DEMO_BRAND_ID);
      await Promise.all([refreshContentOutputs(), refreshQueue(), refreshPublishResults()]);
      setNotice(`콘텐츠 생성 완료: 처리 ${result.processed}개, 생성 ${result.created}개`);
    } catch {
      setNotice("콘텐츠 생성 실행에 실패했습니다. 사용 가능한 주제표 행과 API 상태를 확인하세요.");
    }
  }

  async function reviewOutputGroup(outputs: ContentOutput[], action: "approve" | "reject" | "regenerate", message: string) {
    try {
      const outputIds = outputs.map((output) => output.id);
      const nextStatus: ReviewStatus = action === "approve" ? "approved" : action === "reject" ? "rejected" : "regenerating";
      await Promise.all(outputIds.map((outputId) => api.reviewContentOutput(outputId, action)));
      setContentOutputs((currentOutputs) => currentOutputs.map((output) => (
        outputIds.includes(output.id) ? { ...output, status: nextStatus } : output
      )));
      await Promise.all([refreshQueue(), refreshPublishResults()]);
      setNotice(message);
    } catch {
      const actionLabels = {
        approve: "승인",
        reject: "거절",
        regenerate: "재생성 요청"
      };
      setNotice(`${actionLabels[action]} 처리에 실패했습니다. API 상태를 확인하세요.`);
    }
  }

  return (
    <section className="content">
      <PageHeader
        title="게시 관리"
        description="생성 검토, 예약, 발송 상태, 실패 사유, 완료 결과물을 하나의 운영 화면에서 관리합니다."
        actions={(
          <>
            <button className="button" type="button" onClick={generateNextContent}>콘텐츠 생성</button>
            <button className="button" type="button" onClick={downloadPublishedResults} disabled={publishedRows.length === 0}>
              완료 결과물 다운로드 ({publishedRows.length})
            </button>
            <button className="button" type="button" onClick={scheduleQueue}>정책 큐 배정</button>
            <button className="button primary" type="button" onClick={publishNext}>다음 게시 실행</button>
          </>
        )}
      />

      {notice ? (
        <Alert title="API 상태" variant={notice.includes("실패") || notice.includes("응답하지") ? "warn" : "ok"}>
          {notice}
        </Alert>
      ) : null}

      <ManagementTable
        rows={managementRows}
        activeFilter={activeFilter}
        onFilterChange={setActiveFilter}
        onSelectResult={(result, channel) => setSelectedResult({ result, channel })}
        onReviewGroup={(outputs, action, message) => void reviewOutputGroup(outputs, action, message)}
      />

      {selectedResult ? (
        <PublishResultDialog
          result={selectedResult.result}
          channel={selectedResult.channel}
          onClose={() => setSelectedResult(null)}
        />
      ) : null}
    </section>
  );
}
