# ⚡ Elemental Bowling

A first-person, touch-first 3D bowling game built for iPhone Safari. Swipe up to
bowl, curve your swipe to hook the ball, and pick the right elemental ball for
the rack you're facing.

## The elemental arsenal

Every ball has a strength and a weakness — the right pick depends on the shot:

| Ball | Power | Strength | Weakness |
|---|---|---|---|
| 🌋 **Lava** | Melts every pin it touches | Guaranteed carry through its path | Melted pins vanish — no scatter to neighbors |
| ⚡ **Bolt** | Chain lightning arcs to nearby pins | Fast, huge scatter, best strike potential | Light and chaotic — corners survive |
| ❄️ **Ice** | Freezes pins it hits in mid-air | Heaviest ball, dead straight, immune to hook error | Frozen pins stop dead — zero pin action |
| 🎯 **Laser** | Tap a pin to lock on; the ball homes in and snipes it | Guaranteed single-pin pickup (spares!) | Only disturbs that one pin |

Full regulation scoring: strikes, spares, 10th-frame bonus rolls, turkey
messages. Tap the score pill anytime to see the scorecard.

## Controls (iPhone)

- **Drag left/right** — aim the ball
- **Swipe up** — bowl (swipe speed = ball speed)
- **Curve your swipe** — hook the ball (the hook bites hardest on the back half of the lane)
- **Laser ball**: the camera scopes in — **tap a pin** to lock on, then swipe to fire

## Tech

No framework, no build step. Plain HTML/CSS/JS with two CDN libraries:

- [Three.js](https://threejs.org) — WebGL rendering (first-person lane, procedural textures, particles)
- [cannon-es](https://github.com/pmndrs/cannon-es) — rigid-body physics (regulation lane/pin/ball dimensions and masses)

Files:

- `index.html` — page shell + import map
- `js/main.js` — scene, physics, input, elemental powers, game state
- `js/scoring.js` — pure ten-pin scoring logic (unit-testable, no DOM)
- `js/audio.js` — WebAudio synth sound effects (no audio assets)
- `css/style.css` — HUD, element picker, scoreboard overlay

An internet connection is needed at load time (the two libraries come from
jsDelivr).

## Run it locally on your iPhone

1. From this folder on the Mac:
   ```sh
   python3 -m http.server 8931
   ```
2. Make sure the iPhone is on the same Wi-Fi as the Mac.
3. On the iPhone, open Safari and visit `http://<your-mac-ip>:8931`
   (find the IP with `ipconfig getifaddr en0`).
4. Optional: Share → **Add to Home Screen** for a fullscreen, standalone feel.

## Publish it for free

Since this is a pure static site, any free static host works. Easiest options:

- **GitHub Pages** (recommended — you already use GitHub):
  1. Create a repo and push this folder.
  2. Repo → Settings → Pages → deploy from the `main` branch, root folder.
  3. Game appears at `https://<username>.github.io/<repo>/`. Every `git push`
     redeploys it — perfect for periodic phone testing.
- **Netlify / Cloudflare Pages / Vercel** — free tiers, drag-and-drop or
  git-connected deploys.
- **S3** — works too (static website hosting), but you'll want CloudFront in
  front for HTTPS; more setup than the options above for the same result.

## Ideas for later

- More elements (wind ball that swerves on command, earth ball that quakes the deck)
- Limited elemental charges per game so ball choice becomes strategy
- Oil patterns that change lane friction per frame
- Two-player pass-and-play
- Haptics via the Vibration API where supported, fuller sound design
