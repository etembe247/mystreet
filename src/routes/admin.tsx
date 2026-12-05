import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

/**
 * /admin — the protected Super Admin Control Centre.
 *
 * Not part of the public navigation, and not protected by this file: the page
 * is a renderer. src/mesh/adminCentre.ts calls admin_me and every database
 * function re-checks the caller's role, so a visitor without a role sees the
 * gate and ordinary users cannot reach any administrative function.
 */
export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Control centre — MY STREET" },
      { name: "description", content: "My Street administration." },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#101b2b" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
    ],
    links: [
      { rel: "stylesheet", href: "/theme.css" },
      { rel: "stylesheet", href: "/app.css" },
      { rel: "stylesheet", href: "/features.css" },
      { rel: "stylesheet", href: "/admin.css" },
    ],
  }),
  component: AdminRoute,
});

function AdminRoute() {
  const root = useRef<HTMLDivElement>(null);
  const groupRoot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let cancelled = false;
    void import("../mesh/adminCentre").then((module) => {
      if (!cancelled) void module.mountAdminCentre(element);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /* The group approval queue. It renders nothing unless the signed-in account
     is listed in public.group_admins; the database is what enforces it. */
  useEffect(() => {
    const element = groupRoot.current;
    if (!element) return;
    let cancelled = false;
    void import("../mesh/groups").then((module) => {
      if (!cancelled) void module.mountGroupRequests(element);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <div id="groupRequestsRoot" ref={groupRoot} />
      <div id="adminRoot" ref={root} />
      <div className="modal-backdrop hidden" id="modalBackdrop">
        <div className="modal-card" id="modalCard" role="dialog" aria-modal="true" />
      </div>
      <div className="toast" id="toast" role="status" />
    </>
  );
}
