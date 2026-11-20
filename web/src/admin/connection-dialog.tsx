import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RiBookOpenLine as BookOpen, RiClipboardLine as Clipboard, RiRestartLine as RotateCw } from "@remixicon/react";
import { api, client, resource, type Strategy } from "../shared/api";
import { useLanguage } from "../shared/i18n";
import { Choices, ErrorView, Modal } from "../shared/ui";
import { agentPrompt, agentReferences } from "./agent-prompt";
import { SandboxPanel } from "./sandbox";
import { ConnectionField, useCopyText } from "./connection-field";
import "./connection.css";

type KeyMetadata = {
  id: string;
  label: string;
  expiresAt: number | null;
  revokedAt: number | null;
  revealable: boolean;
};
type Issued = KeyMetadata & { token: string };
export type CreatedStrategy = { endpoint: string; strategy: Strategy; credential: Issued };

export function ConnectionDialog({ strategy, created, onClose }: {
  strategy: Strategy; created?: CreatedStrategy; onClose: () => void;
}) {
  const { lang, t } = useLanguage();
  const copy = useCopyText();
  const [view, setView] = useState<"production" | "sandbox">("sandbox");
  const [confirm, setConfirm] = useState(false);
  const [issued, setIssued] = useState<KeyMetadata | undefined>(created?.credential);
  const [secret, setSecret] = useState(created ? { id: created.credential.id, value: created.credential.token } : undefined);
  const path = "/admin/strategies/" + strategy.id;
  const tokens = useQuery(resource<KeyMetadata[]>(path + "/tokens"));
  const endpoint = created?.endpoint ?? location.origin + "/api/agent";
  const active = tokens.data?.filter(item => !item.revokedAt && (!item.expiresAt || item.expiresAt * 1000 > Date.now()));
  const primary = active === undefined ? issued :
    active.find(item => item.id === issued?.id) ?? active.find(item => item.label === "Initial Agent") ?? active[0];
  const value = primary && primary.id === secret?.id ? secret?.value : undefined;
  const reveal = useMutation({
    mutationFn: async (id: string) => {
      const result = await api<{ token: string }>(path + "/tokens/" + id + "/reveal", "POST");
      setSecret({ id, value: result.token });
    },
  });
  const regenerate = useMutation({
    mutationFn: async () => {
      const { token, ...key } = primary
        ? await api<Issued>(path + "/tokens/" + primary.id + "/regenerate", "POST")
        : await api<Issued>(path + "/tokens", "POST", { label: "Initial Agent", scopes: ["heartbeat", "report", "control", "command"] });
      client.setQueryData<KeyMetadata[]>([path + "/tokens"], previous =>
        [key, ...(previous ?? []).filter(item => item.id !== primary?.id && item.id !== key.id)]);
      setIssued(key);
      setSecret({ id: key.id, value: token });
      reveal.reset();
      setConfirm(false);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: [path + "/tokens"] }),
  });
  const canGenerate = !tokens.isPending && !tokens.isError;
  return <Modal title={t(confirm ? "regenerateToken" : created ? "strategyCreated" : "strategyAPI")}
    className="connection-dialog" open onOpenChange={open => {
      if (open || regenerate.isPending) return;
      if (confirm) setConfirm(false); else onClose();
    }}>
    <div className="connection-caption">{strategy.name}</div>
    {confirm ? <>
      <p className="text-muted-foreground">{t("regenerateTokenWarning")}</p>
      {regenerate.error && <p className="error-text" role="alert">{regenerate.error.message}</p>}
      <div className="dialog-actions">
        <Button variant="outline" disabled={regenerate.isPending} onClick={() => setConfirm(false)}>{t("cancel")}</Button>
        <Button variant="destructive" disabled={!primary || regenerate.isPending} aria-busy={regenerate.isPending}
          onClick={() => regenerate.mutate()}>{t("regenerateToken")}</Button>
      </div>
    </> : <>
      <Choices label={t("connectionType")} value={view} fill size="lg" select={setView}
        options={[{ value: "sandbox", label: t("sandboxTest") }, { value: "production", label: t("productionConnection") }]} />
      {view === "production" ? <div className="connection-panel">
        <div className="connection-fields">
          <ConnectionField field="endpoint" label="Endpoint" value={endpoint} copyLabel={t("copyEndpoint")} />
          <ConnectionField field="key" label="Key" value={primary?.id} copyLabel={t("copyKey")} />
          <ConnectionField field="token" label="Token" value={value} copyLabel={t("copyAgentToken")}
            revealing={reveal.isPending || regenerate.isPending}
            onReveal={primary?.revealable ? () => value ? setSecret(undefined) : reveal.mutate(primary.id) : undefined} />
        </div>
        {tokens.error && <ErrorView error={tokens.error} retry={() => void tokens.refetch()} />}
        {reveal.error && <p className="error-text" role="alert">{reveal.error.message}</p>}
        {regenerate.error && <p className="error-text" role="alert">{regenerate.error.message}</p>}
        <div className="connection-options">
          {primary && !primary.revealable && <span className="text-muted-foreground">{t("legacyTokenHint")}</span>}
          <Button variant="ghost" size="sm" disabled={!canGenerate || reveal.isPending || regenerate.isPending}
            onClick={() => {
              regenerate.reset();
              if (primary) setConfirm(true); else regenerate.mutate();
            }}><RotateCw size={16} aria-hidden="true" />{t(primary ? "regenerateToken" : "createToken")}</Button>
        </div>
        <div className="connection-footer">
          <a href={agentReferences.integration} target="_blank" rel="noreferrer">
            <BookOpen size={15} />{t("integrationExamples")}
          </a>
          <Button onClick={() => void copy(agentPrompt(location.origin, endpoint, strategy, { key: primary?.id, lang }))}>
            <Clipboard size={16} aria-hidden="true" />
            {t("copyAgentPrompt")}
          </Button>
        </div>
      </div> : <SandboxPanel strategy={strategy} productionEndpoint={endpoint} />}
    </>}
  </Modal>;
}
