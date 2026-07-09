import { useState } from "react";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Field } from "../components/ui/Field";
import { Tabs } from "../components/ui/Tabs";
import { api, DEMO_BRAND_ID } from "../lib/apiClient";
import type { ChannelConnection } from "../types";

interface ChannelCredentialDraft {
  webflowApiToken: string;
  webflowSiteId: string;
  webflowCollectionId: string;
}

interface WebflowMappingDraft {
  title: string;
  slug: string;
  summary: string;
  body: string;
  coverImage: string;
}

const initialCredentials: ChannelCredentialDraft = {
  webflowApiToken: "",
  webflowSiteId: "",
  webflowCollectionId: ""
};

const initialWebflowMapping: WebflowMappingDraft = {
  title: "name",
  slug: "slug",
  summary: "post-summary",
  body: "post-body",
  coverImage: "main-image"
};

function sameValue<T>(left: T, right: T) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function hasValue(value: string) {
  return value.trim().length > 0;
}

export function AdminChannelsPage() {
  const [activeTab, setActiveTab] = useState("credentials");
  const [savedCredentials, setSavedCredentials] = useState(initialCredentials);
  const [draftCredentials, setDraftCredentials] = useState(initialCredentials);
  const [credentialsSaved, setCredentialsSaved] = useState(false);
  const [savedMapping, setSavedMapping] = useState(initialWebflowMapping);
  const [draftMapping, setDraftMapping] = useState(initialWebflowMapping);
  const [mappingSaved, setMappingSaved] = useState(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);

  const credentialsChanged = !sameValue(savedCredentials, draftCredentials);
  const mappingChanged = !sameValue(savedMapping, draftMapping);

  function updateCredential(key: keyof ChannelCredentialDraft, value: string) {
    setDraftCredentials((currentCredentials) => ({ ...currentCredentials, [key]: value }));
    setCredentialsSaved(false);
  }

  function updateMapping(key: keyof WebflowMappingDraft, value: string) {
    setDraftMapping((currentMapping) => ({ ...currentMapping, [key]: value }));
    setMappingSaved(false);
  }

  async function saveCredentials() {
    if (!hasValue(draftCredentials.webflowApiToken)) {
      setCredentialsSaved(false);
      setApiNotice("Webflow API Token을 입력하세요.");
      return;
    }
    try {
      const updates: Promise<ChannelConnection>[] = [];
      updates.push(api.saveChannelCredentials(DEMO_BRAND_ID, "webflow", {
        accountLabel: draftCredentials.webflowSiteId || "Webflow",
        externalAccountId: draftCredentials.webflowCollectionId || undefined,
        secretValue: draftCredentials.webflowApiToken,
        maskedDisplay: "wf_***",
        provider: "webflow",
        credentialType: "api_token"
      }));
      await Promise.all(updates);
      setSavedCredentials(draftCredentials);
      setCredentialsSaved(true);
      setApiNotice(null);
    } catch {
      setCredentialsSaved(false);
      setApiNotice("관리자 연결 정보 저장에 실패했습니다. 저장되지 않은 값은 다시 확인해 주세요.");
    }
  }

  function cancelCredentialChanges() {
    setDraftCredentials(savedCredentials);
    setCredentialsSaved(false);
  }

  async function saveMapping() {
    if (!hasValue(draftCredentials.webflowSiteId) || !hasValue(draftCredentials.webflowCollectionId)) {
      setMappingSaved(false);
      setApiNotice("Webflow Site ID와 Collection ID를 먼저 입력하세요.");
      return;
    }
    try {
      await api.saveWebflowMapping(DEMO_BRAND_ID, {
        siteId: draftCredentials.webflowSiteId,
        collectionId: draftCredentials.webflowCollectionId,
        fieldMap: {
          title: draftMapping.title,
          slug: draftMapping.slug,
          summary: draftMapping.summary,
          body: draftMapping.body,
          cover_image: draftMapping.coverImage
        }
      });
      setSavedMapping(draftMapping);
      setMappingSaved(true);
      setApiNotice(null);
    } catch {
      setMappingSaved(false);
      setApiNotice("Webflow 매핑 API 저장에 실패했습니다. 매핑 정보는 저장되지 않았습니다.");
    }
  }

  function cancelMappingChanges() {
    setDraftMapping(savedMapping);
    setMappingSaved(false);
  }

  async function runAllConnectionChecks() {
    try {
      await Promise.all([
        api.checkChannel(DEMO_BRAND_ID, "instagram"),
        api.checkChannel(DEMO_BRAND_ID, "threads"),
        api.checkChannel(DEMO_BRAND_ID, "webflow")
      ]);
      setApiNotice("관리자 연결 확인 요청이 완료됐습니다.");
    } catch {
      setApiNotice("관리자 연결 확인에 실패했습니다. 저장된 토큰과 계정 ID를 확인해 주세요.");
    }
  }

  return (
    <section className="content">
      <PageHeader
        title="관리자 채널"
        description="운영자가 Webflow CMS 연결값과 필드 매핑을 관리하는 화면입니다. Meta OAuth 연결은 사용자 채널 연결 화면에서 진행합니다."
        actions={
          <button className="button" type="button" onClick={runAllConnectionChecks}>
            저장값 연결 확인
          </button>
        }
      />

      {apiNotice ? (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-body">
            <Alert title="API 상태" variant={apiNotice.includes("완료") ? "ok" : "warn"}>{apiNotice}</Alert>
          </div>
        </section>
      ) : null}

      <Tabs
        defaultId="credentials"
        activeId={activeTab}
        onChange={setActiveTab}
        items={[
          {
            id: "credentials",
            label: "게시 자격 증명",
            content: (
              <section className="panel">
                <div className="panel-head">
                  <h2>게시 자격 증명</h2>
                  <div className="actions">
                    {credentialsChanged ? <Badge variant="warn">변경사항 있음</Badge> : null}
                    {credentialsSaved && !credentialsChanged ? <Badge variant="ok">저장됨</Badge> : null}
                    <Badge variant="warn">관리자 전용</Badge>
                  </div>
                </div>
                <div className="panel-body grid">
                  <Alert title="고객 화면과 분리" variant="info">
                    Meta와 Threads OAuth 연결은 고객이 직접 사용자 채널 연결 화면에서 진행합니다. 이 화면에는 OAuth 토큰을 입력하지 않습니다.
                  </Alert>
                  <div className="grid">
                    <section className="panel">
                      <div className="panel-head">
                        <h3>Webflow</h3>
                        <Badge variant="info">CMS</Badge>
                      </div>
                      <div className="panel-body form-grid">
                        <Field label="Webflow API Token" full>
                          <input
                            type="password"
                            value={draftCredentials.webflowApiToken}
                            onChange={(event) => updateCredential("webflowApiToken", event.currentTarget.value)}
                          />
                        </Field>
                        <Field label="Webflow Site ID" full>
                          <input
                            value={draftCredentials.webflowSiteId}
                            onChange={(event) => updateCredential("webflowSiteId", event.currentTarget.value)}
                          />
                        </Field>
                        <Field label="Webflow Collection ID" full>
                          <input
                            value={draftCredentials.webflowCollectionId}
                            onChange={(event) => updateCredential("webflowCollectionId", event.currentTarget.value)}
                          />
                        </Field>
                      </div>
                    </section>
                  </div>
                  <div className="actions">
                    <button className="button primary" type="button" onClick={saveCredentials}>연결 정보 저장</button>
                    <button className="button" type="button" onClick={cancelCredentialChanges}>변경 취소</button>
                  </div>
                </div>
              </section>
            )
          },
          {
            id: "webflow",
            label: "Webflow 매핑",
            content: (
              <section className="panel">
                <div className="panel-head">
                  <h2>Webflow 필드 매핑</h2>
                  <div className="actions">
                    {mappingChanged ? <Badge variant="warn">매핑 변경사항 있음</Badge> : null}
                    {mappingSaved && !mappingChanged ? <Badge variant="ok">매핑 저장됨</Badge> : null}
                    <Badge variant="info">CMS 필드</Badge>
                  </div>
                </div>
                <div className="panel-body grid">
                  <div className="form-grid">
                    <Field label="title 필드">
                      <input value={draftMapping.title} onChange={(event) => updateMapping("title", event.currentTarget.value)} />
                    </Field>
                    <Field label="slug 필드">
                      <input value={draftMapping.slug} onChange={(event) => updateMapping("slug", event.currentTarget.value)} />
                    </Field>
                    <Field label="summary 필드">
                      <input value={draftMapping.summary} onChange={(event) => updateMapping("summary", event.currentTarget.value)} />
                    </Field>
                    <Field label="body 필드">
                      <input value={draftMapping.body} onChange={(event) => updateMapping("body", event.currentTarget.value)} />
                    </Field>
                    <Field label="cover_image 필드" full>
                      <input value={draftMapping.coverImage} onChange={(event) => updateMapping("coverImage", event.currentTarget.value)} />
                    </Field>
                  </div>
                  <div className="actions">
                    <button className="button primary" type="button" onClick={saveMapping}>매핑 저장</button>
                    <button className="button" type="button" onClick={cancelMappingChanges}>매핑 변경 취소</button>
                  </div>
                </div>
              </section>
            )
          }
        ]}
      />
    </section>
  );
}
