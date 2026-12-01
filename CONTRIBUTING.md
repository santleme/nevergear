# Contributing

Thanks for helping improve Nevergear. Start with [AGENTS.md](AGENTS.md) for the project layout and coding rules.

## Local checks

Use Node 24 and npm 11, then run:

```bash
npm ci
npm test
npm run lint
npm run format:check
npm run build
npm run check:articles
```

Run `npm run check:articles` after the build because it checks the generated bundle.

## Changes and pull requests

- Keep each pull request focused and based on `main`.
- Add deterministic regression tests for detector and gameplay changes.
- Keep `tests/recordings/` local: it contains personal or locally derived data and must never be committed. Put synthetic fixtures under `tests/fixtures/`.
- Describe the reason for the change and list the checks you ran.
