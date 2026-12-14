import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckIcon, CopyIcon, RefreshIcon, SearchIcon } from "../components/Icons";
import { supabase, type ActivationRequest } from "../supabase";
import { copyText, formatFullDateTime, formatRelativeTime } from "../utils";

type StatusFilter = "all" | "pending" | "activated" | "closed";

export function ActivationRequestsPage({
  onPendingCountChange,
}: {
  onPendingCountChange?: (count: number) => void;
}) {
  const [rows, setRows] = useState<ActivationRequest[]>([]);
  const [busy, setBusy] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    const { data, error: queryError } = await supabase
      .from("macha_ai_activation_requests")
      .select("id,user_id,email,avatar_url,status,created_at,resolved_at")
      .order("created_at", { ascending: false });

    if (queryError) {
      setError("Could not load activation requests. Check your admin access and connection.");
    } else {
      const list = (data ?? []) as ActivationRequest[];
      setRows(list);
      onPendingCountChange?.(list.filter((row) => row.status === "pending").length);
    }
    setBusy(false);
  }, [onPendingCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  async function resolve(row: ActivationRequest, status: "activated" | "closed") {
    setUpdating(row.id);
    setError("");
    setNotice("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        throw new Error("Your admin session expired. Sign in again.");
      }
      const { error: updateError } = await supabase
        .from("macha_ai_activation_requests")
        .update({
          status,
          resolved_at: new Date().toISOString(),
          resolved_by: sessionData.session.user.id,
        })
        .eq("id", row.id)
        .eq("status", "pending");

      if (updateError) throw updateError;
      setNotice(
        status === "activated"
          ? `Marked ${row.email} as activated.`
          : `Closed the request from ${row.email}.`,
      );
      await load();
    } catch {
      setError("Could not update this request. Refresh and try again.");
    } finally {
      setUpdating(null);
    }
  }

  async function handleCopyEmail(row: ActivationRequest) {
    if (await copyText(row.email)) {
      setCopiedId(row.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  }

  const counts = useMemo(() => {
    let pending = 0;
    let activated = 0;
    let closed = 0;
    for (const row of rows) {
      if (row.status === "pending") pending++;
      else if (row.status === "activated") activated++;
      else closed++;
    }
    return { all: rows.length, pending, activated, closed };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter !== "all" && row.status !== filter) return false;
      if (q && !row.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [filter, query, rows]);

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <p className="kicker">SERVER SUPPORT / 03</p>
          <h1>Macha AI activation</h1>
          <p className="intro">
            Review signed-in Google user requests asking an admin to wake or restart Macha AI.
          </p>
        </div>
        <button className="quiet-button" type="button" onClick={() => void load()} disabled={busy}>
          <RefreshIcon className={`icon-xs${busy ? " spin" : ""}`} />
          <span>{busy ? "Refreshing…" : "Refresh"}</span>
        </button>
      </div>

      <div className="kpi-grid" aria-label="Queue breakdown">
        <div className="kpi-card">
          <span>Total requests</span>
          <strong>{counts.all}</strong>
        </div>
        <div className="kpi-card">
          <span>Pending action</span>
          <strong className={counts.pending > 0 ? "accent-text" : ""}>{counts.pending}</strong>
        </div>
        <div className="kpi-card">
          <span>Activated</span>
          <strong>{counts.activated}</strong>
        </div>
        <div className="kpi-card">
          <span>Closed</span>
          <strong>{counts.closed}</strong>
        </div>
      </div>

      <section className="history-card activation-card-list">
        <div className="history-head">
          <div>
            <p className="section-index">REQUEST QUEUE</p>
            <h2>Activation requests</h2>
          </div>
          <div className="toolbar-controls">
            <label className="search-field">
              <SearchIcon className="icon-xs" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by email…"
                aria-label="Filter activation requests"
              />
            </label>
            <div className="filter-pills" role="group" aria-label="Status filter">
              {(["all", "pending", "activated", "closed"] as StatusFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={filter === key ? "filter-pill active" : "filter-pill"}
                  onClick={() => setFilter(key)}
                >
                  {key.charAt(0).toUpperCase() + key.slice(1)} ({counts[key]})
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <p className="notice error spaced" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice success spaced" role="status">
            {notice}
          </p>
        )}

        {busy && rows.length === 0 ? (
          <div className="empty-state">
            <span className="spinner" />
            <span>Loading requests…</span>
          </div>
        ) : filteredRows.length === 0 && !error ? (
          <div className="empty-state">
            <strong>
              {rows.length === 0 ? "No activation requests yet" : "No matching requests"}
            </strong>
            <span>
              {rows.length === 0
                ? "Requests submitted from Macha chat will appear here."
                : "Try changing the status filter or clearing the email search."}
            </span>
          </div>
        ) : (
          <div className="activation-list">
            {filteredRows.map((row) => (
              <article className="activation-row" key={row.id}>
                <div className="request-avatar" aria-hidden="true">
                  <span>{row.email.charAt(0).toUpperCase()}</span>
                  {row.avatar_url && (
                    <img
                      src={row.avatar_url}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={(event) => {
                        event.currentTarget.hidden = true;
                      }}
                    />
                  )}
                </div>

                <div className="activation-details">
                  <div className="activation-title">
                    <strong>{row.email}</strong>
                    <button
                      type="button"
                      className="copy-inline-btn"
                      onClick={() => void handleCopyEmail(row)}
                      aria-label={`Copy ${row.email}`}
                      title="Copy email"
                    >
                      {copiedId === row.id ? (
                        <CheckIcon className="icon-xs" />
                      ) : (
                        <CopyIcon className="icon-xs" />
                      )}
                    </button>
                    <span className={`status-pill ${row.status}`}>
                      {row.status === "pending" && <span className="pill-dot" />}
                      {row.status}
                    </span>
                  </div>
                  <p title={formatFullDateTime(row.created_at)}>
                    Requested {formatRelativeTime(row.created_at)} · {formatFullDateTime(row.created_at)}
                  </p>
                  {row.resolved_at && (
                    <p>Resolved {formatFullDateTime(row.resolved_at)}</p>
                  )}
                </div>

                {row.status === "pending" && (
                  <div className="activation-actions">
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={updating === row.id}
                      onClick={() => void resolve(row, "closed")}
                    >
                      Close
                    </button>
                    <button
                      className="primary-button"
                      type="button"
                      disabled={updating === row.id}
                      onClick={() => void resolve(row, "activated")}
                    >
                      {updating === row.id ? "Saving…" : "Mark activated"}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
