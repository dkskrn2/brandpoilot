import { useEffect, useState } from "react";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Field } from "../components/ui/Field";
import { Switch } from "../components/ui/Switch";
import { api, DEMO_BRAND_ID } from "../lib/apiClient";
import type { BrandProfile } from "../types";

const emptyBrandProfile: BrandProfile = {
  name: "",
  industry: "",
  primaryCustomer: "",
  description: "",
  tone: "",
  defaultCta: "",
  mainLink: "",
  autoApprovalEnabled: false
};

function profilesMatch(left: BrandProfile, right: BrandProfile) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function BrandSettingsPage() {
  const [savedProfile, setSavedProfile] = useState<BrandProfile>(emptyBrandProfile);
  const [draftProfile, setDraftProfile] = useState<BrandProfile>(emptyBrandProfile);
  const [showSavedBadge, setShowSavedBadge] = useState(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const hasUnsavedChanges = !profilesMatch(savedProfile, draftProfile);
  const hasRequiredFields = Boolean(
    draftProfile.name.trim()
    && draftProfile.industry.trim()
    && draftProfile.primaryCustomer.trim()
    && draftProfile.description.trim()
    && draftProfile.tone.trim()
  );

  useEffect(() => {
    let ignore = false;
    api.getBrandProfile(DEMO_BRAND_ID)
      .then((profile) => {
        if (ignore) return;
        setSavedProfile(profile);
        setDraftProfile(profile);
        setApiNotice(null);
      })
      .catch(() => {
        if (ignore) return;
        setApiNotice("API 서버가 응답하지 않아 브랜드 설정을 불러오지 못했습니다.");
      });
    return () => {
      ignore = true;
    };
  }, []);

  function updateDraftProfile<K extends keyof BrandProfile>(key: K, value: BrandProfile[K]) {
    setDraftProfile((currentProfile) => ({ ...currentProfile, [key]: value }));
    setShowSavedBadge(false);
  }

  function cancelChanges() {
    setDraftProfile(savedProfile);
    setShowSavedBadge(false);
  }

  async function saveChanges() {
    try {
      const saved = await api.updateBrandProfile(DEMO_BRAND_ID, draftProfile);
      setSavedProfile(saved);
      setDraftProfile(saved);
      setApiNotice(null);
      setShowSavedBadge(true);
    } catch {
      setApiNotice("API 저장에 실패했습니다. 변경사항은 저장되지 않았습니다.");
      setShowSavedBadge(false);
    }
  }

  return (
    <section className="content">
      <PageHeader
        title="브랜드 설정"
        description="모든 콘텐츠 생성에 사용할 기준 정보와 브랜드 전체 자동 승인을 관리합니다."
        actions={
          <>
            <button className="button" type="button" onClick={cancelChanges}>변경 취소</button>
            <button className="button primary" type="button" onClick={saveChanges}>저장</button>
          </>
        }
      />

      <div className="grid two">
        {apiNotice ? (
          <section className="panel" style={{ gridColumn: "1 / -1" }}>
            <div className="panel-body">
              <Alert title="API 상태" variant="warn">{apiNotice}</Alert>
            </div>
          </section>
        ) : null}

        <section className="panel">
          <div className="panel-head">
            <h2>브랜드 프로필</h2>
            <Badge variant={hasRequiredFields ? "ok" : "warn"}>{hasRequiredFields ? "필수 입력 완료" : "필수 입력 필요"}</Badge>
          </div>
          <div className="panel-body form-grid">
            <Field label="브랜드명">
              <input value={draftProfile.name} onChange={(event) => updateDraftProfile("name", event.currentTarget.value)} />
            </Field>
            <Field label="업종">
              <input value={draftProfile.industry} onChange={(event) => updateDraftProfile("industry", event.currentTarget.value)} />
            </Field>
            <Field label="핵심 고객">
              <input value={draftProfile.primaryCustomer} onChange={(event) => updateDraftProfile("primaryCustomer", event.currentTarget.value)} />
            </Field>
            <Field label="제품/서비스 설명" full>
              <textarea value={draftProfile.description} onChange={(event) => updateDraftProfile("description", event.currentTarget.value)} />
            </Field>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>생성 기준</h2>
            <Badge variant="info">콘텐츠 공통</Badge>
          </div>
          <div className="panel-body form-grid">
            <Field label="톤앤매너" full>
              <textarea value={draftProfile.tone} onChange={(event) => updateDraftProfile("tone", event.currentTarget.value)} />
            </Field>
            <Field label="기본 CTA">
              <input value={draftProfile.defaultCta} onChange={(event) => updateDraftProfile("defaultCta", event.currentTarget.value)} />
            </Field>
            <Field label="주요 링크">
              <input value={draftProfile.mainLink} onChange={(event) => updateDraftProfile("mainLink", event.currentTarget.value)} />
            </Field>
          </div>
        </section>
      </div>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h2>자동 승인</h2>
          <div className="actions">
            {hasUnsavedChanges ? <Badge variant="warn">변경사항 있음</Badge> : null}
            {showSavedBadge && !hasUnsavedChanges ? <Badge variant="ok">저장됨</Badge> : null}
            <Badge variant={draftProfile.autoApprovalEnabled ? "auto" : "neutral"}>
              {draftProfile.autoApprovalEnabled ? "전체 켜짐" : "전체 꺼짐"}
            </Badge>
          </div>
        </div>
        <div className="panel-body grid">
          <div className="toggle-row">
            <div>
              <strong>브랜드 전체 자동 승인</strong>
              <p className="muted">
                켜면 자동 승인 조건을 통과한 콘텐츠가 검토 없이 게시 관리 목록으로 들어갑니다.
                끄면 모든 채널 결과물이 수동 검토 대상으로 생성됩니다.
              </p>
            </div>
            <Switch
              label="브랜드 전체 자동 승인"
              checked={draftProfile.autoApprovalEnabled}
              onChange={(checked) => updateDraftProfile("autoApprovalEnabled", checked)}
            />
          </div>
          <Alert title="적용 범위" variant="info">
            Instagram, Threads, Webflow에 동일하게 적용합니다. MVP에서는 채널마다 다른 예외 설정을 제공하지 않습니다.
          </Alert>
          <Alert title="자동 승인 차단 조건" variant="warn">
            Instagram 이미지 생성에 실패하면 자동 승인을 차단합니다. 금지 표현과 근거 품질은 수동 검토에서 확인합니다.
          </Alert>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h2>검증 메시지</h2>
          <Badge variant="info">저장 전 확인</Badge>
        </div>
        <div className="panel-body grid">
          {hasRequiredFields ? (
            <Alert title="필수값 충족" variant="ok">
              브랜드명, 업종, 핵심 고객, 서비스 설명, 톤앤매너가 입력되어 있습니다.
            </Alert>
          ) : (
            <Alert title="필수값 확인 필요" variant="warn">
              브랜드명, 업종, 핵심 고객, 서비스 설명, 톤앤매너를 모두 입력하세요.
            </Alert>
          )}
          <Alert title="권장 보강" variant="warn">
            고객 사례 URL을 추가하면 Webflow 장문 콘텐츠의 근거가 좋아집니다.
          </Alert>
        </div>
      </section>
    </section>
  );
}
