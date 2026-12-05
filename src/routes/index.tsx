import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import bodyHtml from "../mesh/body.html?raw";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "MY STREET — One street, one people" },
      { name: "description", content: "One street, one people. Your street has its own internet." },
      { property: "og:title", content: "MY STREET" },
      { property: "og:description", content: "One street, one people. Your street has its own internet." },
      { name: "theme-color", content: "#101b2b" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
    ],
    links: [
      { rel: "stylesheet", href: "/theme.css" },
      { rel: "stylesheet", href: "/app.css" },
      { rel: "stylesheet", href: "/features.css" },
    ],
  }),
  component: Index,
});

function Index() {
  useEffect(() => {
    void import("../mesh/street").then((m) => m.start());
  }, []);
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: bodyHtml }} />;
}
