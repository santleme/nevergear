<div align="center">

<img src="assets/nevergear-cover.jpg" alt="Nevergear cover — camera-powered interaction without dedicated gear" width="920" />

# Nevergear Web Sports Arena

**A Nevergear experiment: your body is the controller.**

Run, swing, punch, and dodge directly in the browser with a webcam. Nevergear Web Sports Arena turns real-time pose and hand tracking into arcade sports — no dedicated motion controller, no wearable, no backend, and no installation.

<img src="assets/caution-tape.svg" alt="Nevergear Web Sports Arena under active construction" width="680" />

**Actively being built. Ambitious in scope, honest about what is measured.**

</div>

## What it is

Nevergear Web Sports Arena is a body-controlled web arcade that explores how close a normal browser camera can get to the immediacy of motion-controlled console sports. The current build includes stadium athletics over 100, 200, and 400 meters, timing-based tennis, camera-driven boxing, a three-sport Iron Man challenge, and a Mii creator whose avatar is stored locally in the browser.

The project is part game, part computer-vision research platform, and part love letter to playful interaction. Video is processed locally in the browser, movement becomes game intent through calibrated pose and hand tracking, and the sports scenes are rendered in Three.js.

## Privacy and camera data

The deployed arena is a static site. Camera video and photos are processed in the browser and are not uploaded; player avatars stay in local browser storage. MediaPipe may send performance and utilization metrics to Google, as disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The developer-only `npm run auto-upgrade` is an explicit exception. When a player turns on **Auto improve**, completed play segments containing numeric body-pose landmarks, detected action events, and a browser/OS string are written to a local inbox and read by the terminal AI agent; depending on the agent and provider, that data can leave the machine. Video is never included. Use it only when every player agrees.

## Language

The website and game interface support Portuguese and English. On first launch, the app follows the browser's first supported language preference and falls back to English; a manual choice is saved in the browser. It uses browser language preferences, not a direct operating-system lookup. See [docs/language-support.md](docs/language-support.md) for the selection rules and implementation details. The documentation is written in English, while the website's research articles remain available in Portuguese and English.

Start with the [documentation index](docs/README.md) for gameplay, research, architecture, and historical reviews.

## The arena

<table>
  <tr>
    <td align="center" width="33%">
      <img src="public/images/games/athletics.jpg" alt="Athletics race in a resort stadium" width="100%" /><br />
      <strong>Athletics</strong><br />
      100, 200, and 400 m races
    </td>
    <td align="center" width="33%">
      <img src="public/images/games/tennis.jpg" alt="Tennis court with a body-controlled player" width="100%" /><br />
      <strong>Tennis</strong><br />
      Timing controls placement
    </td>
    <td align="center" width="33%">
      <img src="public/images/games/boxing.jpg" alt="Boxing ring seen behind the player's fighter" width="100%" /><br />
      <strong>Boxing</strong><br />
      Punch, guard, dodge, duck, and move
    </td>
  </tr>
</table>

## Local development

Requires Node 24 and npm 11 (see `.nvmrc` and `package.json`). Then:

```bash
npm ci          # install dependencies
npm run dev     # copy the pinned MediaPipe runtime, build spatial-core, and start Vite
npm test        # run the Node and Vitest suites
npm run lint    # lint with warnings treated as errors
npm run build   # type-check and create the static production build
```

Camera access works on `localhost` in development. In production, browsers require HTTPS before they will grant camera access.

The development and preview servers bind to `localhost` by default. To make one available on your local network, opt in with `npm run dev -- --host 0.0.0.0` or `npm run preview -- --host 0.0.0.0`. A LAN IP served over HTTP is not a secure context, so another device cannot use the camera from that address; use an HTTPS tunnel for remote camera testing. For a tunnel or reverse proxy with a custom hostname, add that exact hostname to `server.allowedHosts` in `vite.config.ts`; do not set `allowedHosts: true`.

## Deployment

The project deploys as a static Vite build on Vercel. Use the repository root as the Root Directory, `npm run build` as the build command, and `dist` as the output directory. With an authenticated Vercel CLI, run:

```bash
npx vercel --prod
```

The resulting HTTPS URL enables browser camera access without a native install. `vercel.json` preserves direct links to the site's routes and marks versioned MediaPipe and asset files as immutable cache content.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/credits-dark.png?v=2" />
  <img src="assets/credits-light.png?v=2" alt="Design: Gustavo Moreira and Lucas Coimbra" width="640" />
</picture>
</div>
