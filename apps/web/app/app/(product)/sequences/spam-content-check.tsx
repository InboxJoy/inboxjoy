"use client";

import { useEffect, useState } from "react";
import { StatusBadge } from "@inboxjoy/ui";
import { apiErrorMessage, apiFetch } from "@/lib/api";

type SpamCheckResult = {
  spamAssassin: { score: number; threshold: number; isSpam: boolean };
  readiness: { score: number; findings: string[] };
  disclaimer: string;
};

type CheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ready"; result: SpamCheckResult }
  | { kind: "error"; message: string };

export function SpamContentCheck({ subject, body, fromEmail }: { subject: string; body: string; fromEmail?: string }) {
  const [state, setState] = useState<CheckState>({ kind: "idle" });

  useEffect(() => {
    let active = true;
    if (!subject.trim() || !body.trim()) {
      setState({ kind: "idle" });
      return () => { active = false; };
    }

    setState({ kind: "checking" });
    const timeout = setTimeout(() => {
      void apiFetch<SpamCheckResult>("/v1/deliverability/spam-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject, body, ...(fromEmail ? { fromEmail } : {}) }),
      }, "Could not check this message.")
        .then((result) => { if (active) setState({ kind: "ready", result }); })
        .catch((error) => { if (active) setState({ kind: "error", message: apiErrorMessage(error, "Could not check this message.") }); });
    }, 700);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [body, fromEmail, subject]);

  return <section className="campaign-spam-check" aria-label="Message spam and inbox readiness check" aria-live="polite">
    <div className="campaign-spam-check-heading">
      <strong>Content check</strong>
      <span>{state.kind === "checking" ? "Checking…" : state.kind === "idle" ? "Add a subject and body to check." : "Updates as you edit."}</span>
    </div>
    {state.kind === "ready" ? <>
      <div className="campaign-spam-check-metrics">
        <div><small>SpamAssassin score</small><strong>{state.result.spamAssassin.score.toFixed(1)} / {state.result.spamAssassin.threshold.toFixed(1)}</strong><StatusBadge tone={state.result.spamAssassin.isSpam ? "danger" : "good"}>{state.result.spamAssassin.isSpam ? "Flagged" : "Below threshold"}</StatusBadge></div>
        <div><small>Inbox readiness · heuristic</small><strong>{state.result.readiness.score}%</strong><span>Not a delivery probability</span></div>
      </div>
      {state.result.readiness.findings.length ? <ul className="campaign-spam-check-findings">{state.result.readiness.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul> : <p className="campaign-spam-check-clear">No copy-pattern warnings found.</p>}
      <p className="campaign-spam-check-disclaimer">{state.result.disclaimer} The scan uses subject/body text and synthetic message headers; sender reputation, authentication, final MIME rendering, and recipient behavior are not included.</p>
    </> : null}
    {state.kind === "error" ? <p className="campaign-spam-check-error" role="alert">{state.message}</p> : null}
  </section>;
}
