# Working on akouo

Electron and TypeScript. The Mac and Windows helpers are in `native/`, the website in `site/`.
Before a pull request: `npm run typecheck` and `npm test`.

## Versions and releases

[release-please](https://github.com/googleapis/release-please) chooses versions from pull request titles.
**Never edit the version in `package.json`, `CHANGELOG.md` or `.release-please-manifest.json`, and never push a tag by hand.**

| Title starts with | For | Next version |
| --- | --- | --- |
| `feat:` | something new people can do | minor, 0.3.0 → 0.4.0 |
| `fix:` `perf:` | something that now works, or works faster | patch, 0.3.0 → 0.3.1 |
| `feat!:` `fix!:` | people must change or redo something, such as training again | minor until 1.0, then major |
| `docs:` `test:` `refactor:` `build:` `ci:` `chore:` | nothing a person using the app would notice | none |

- One feature or fix per pull request. Squash it, so its title becomes the one commit on `main`.
- The title is a line in the release notes. Write it for the people who use the app: `fix: Clicking a window brings it to the front`, not `fix: set event source state`.
- Changes only inside `site/` go live when merged and are never part of an app release.
- 1.0.0 is a decision, not a calculation. Put `Release-As: 1.0.0` at the end of a commit message.
- After squashing the bottom of a stack, move the next one up: `git rebase --onto origin/main <old bottom branch>`.

**To release:** merge the open `chore: release X.Y.Z` pull request. Only do this when a maintainer asks.
First write two or three plain sentences on what this version brings, in its description, right under the version heading.
They open the release notes. Do it last: the next merge to `main` rewrites the description.
GitHub then tags the version, builds, signs and publishes it. Installed apps update themselves.
If a build fails, nothing is published: fix the cause, then run **Build apps** again on that tag.
