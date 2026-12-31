# Working on this code

README.md says what this is and how it's used.

- `src/ui.gen.ts`, `dist/` and `types/worker.gen.d.ts` are made by scripts and not committed. Change `src/ui/`, then run `npm run build`.
- The page's side has no framework, and hosts need none. General pieces are in `src/ui/kit.ts` and nowhere else, so that a UI library can take their place. Colors and type are only used through the variables at the top of `chat.css`.
- `client.ts` knows nothing about drawing, and `src/server/` nothing about any model. A plugin is made with `src/agent.ts` and nothing else. If one needs more, make the contract better.
- Whatever a model, a file, the page's context or another chat says is hostile input. It is shown with `textContent`, never as HTML. `test/markdown.test.mjs` tries to get past that.
- Whatever starts a process starts it with `leashed`, so that nothing stays behind.
- Secrets stay in `.dev.vars`, which is never committed. The repository is public, so nothing from a private project goes in, not even its name.
- Before you push: `npm test` and `npm run typecheck`.
