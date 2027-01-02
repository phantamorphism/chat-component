# Working on this code

README.md says what this is and how it's used.

- `src/ui.gen.ts`, `dist/` and `types/worker.gen.d.ts` are made by scripts and not committed. Change `src/ui/`, then run `npm run build`.
- The page's side has no framework, and hosts need none. The look is Palette's. `src/ui/kit.ts` is the only file that imports it, and holds the few pieces that it lacks. Use a class or an element of Palette where there is one, and no color, size or font in `chat.css` that isn't a token. `test/look.test.mjs` checks that.
- Which version of Palette is only said in `package.json`. Small new ones come in by themselves. A bigger one is `npm install -D --allow-git=all "@phantamorphism/palette@github:phantamorphism/palette#v<version>"`, then read its `docs/changes.md` and look at the chat, floating and as a sidebar, in light and dark.
- A page may have a Palette of its own, in another version, and then its elements are the ones that count. So don't use `defineIcons()` or anything else that only changes one copy.
- What an agent's face looks like is only said in `face()` in `kit.ts`, and the sign for changing something in place in `mark()`.
- `src/ui/point.ts` knows nothing of any page: what it needs to know, a host says in `things`. It lies in an element of its own at the end of the page, because the chat can be closed while it's used.
- `client.ts` knows nothing about drawing, and `src/server/` nothing about any model. A plugin is made with `src/agent.ts` and nothing else. If one needs more, make the contract better.
- Whatever a model, a file, the page's context or another chat says is hostile input. It is shown with `textContent`, never as HTML. `test/markdown.test.mjs` tries to get past that.
- The microphone only goes on when somebody presses it, never where one can't see that it's on, and the chat always says where the sound goes. No sound is kept, and none goes to a service that the host hasn't set up.
- Whatever starts a process starts it with `leashed`, so that nothing stays behind.
- A program that the helper runs gets the host's tools and none of its own. `test/agents.test.mjs` and `test/codex.test.mjs` try that with the real ones, so have both installed when you change `helper/` or `acp.ts`. They need no sign-in for it.
- Secrets stay in `.dev.vars`, which is never committed. The repository is public, so nothing from a private project goes in, not even its name.
- Before you push: `npm test` and `npm run typecheck`.

## Versions

Every merge to main gets the next small version, as a tag such as `v0.3.1`, from `.github/workflows/versions.yml`. Once a day the same file brings in small new versions of the projects this one uses, if the tests pass. So nobody raises the last number. If a change may ask for changes in a project that uses this one, or looks different there, raise the middle number of `version` in `package.json` in the same pull request. [How it works](https://github.com/phantamorphism/workerd-desktop/tree/main/.github/actions/versions).
