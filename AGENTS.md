<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## MY STREET (built on the MESH look)
- UI keeps the original MESH design: markup in src/mesh/body.html, styles in public/{theme,app}.css (new styles appended reusing MESH tokens). Edit those, not Tailwind, so the look stays identical.
- App logic is vanilla TS in src/mesh/street.ts, loaded client-side from src/routes/index.tsx; pure rules (feed filtering, categories) live in src/mesh/feed.ts with tests in src/test.
- The Map tab is the isolated React component src/components/EtembeMap.tsx because its MapLibre lifecycle is stateful; it communicates with the vanilla shell through namespaced DOM events, not shared mutable state.
- Data lives in Lovable Cloud tables; access is enforced by RLS (membership via is_member(), moderators via user_roles/has_role). Never rely on client checks.
- __root.tsx does not load src/styles.css so Tailwind's reset doesn't alter the original design.
